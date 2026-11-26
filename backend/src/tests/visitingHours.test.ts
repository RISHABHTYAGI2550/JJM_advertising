import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDoctorSchedule,
  getDepartmentLeaveState,
  validateDepartmentLeave,
  validateDepartmentSchedule,
} from '../services/visitingHours';

const baseDept = {
  name: 'Pediatrics',
  doctorName: 'Dr. Arun Pachauri',
  scheduleEnabled: true,
  visitingDays: [1, 2, 3, 4, 5, 6], // Mon - Sat
  visitingSlots: [
    { start: '09:00', end: '13:00' },
    { start: '17:00', end: '20:00' },
  ],
  offHoursTitle: 'Doctor Not Available',
  offHoursMessage: '{doctor} ({department}) is not available right now. Timings: {timing}. Next visit: {next}',
};

// Helper: create a UTC Date from an IST timestamp string (+05:30)
const ist = (isoWithoutOffset: string): Date => new Date(`${isoWithoutOffset}+05:30`);

test('before start of first slot -> OFF_HOURS and next points to Today', () => {
  // Monday 2026-11-23 08:59 IST
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-23T08:59:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Today, 9:00 AM');
  assert.equal(result.timing, '9:00 AM – 1:00 PM, 5:00 PM – 8:00 PM');
  assert.ok(result.message.includes('Dr. Arun Pachauri (Pediatrics)'));
  assert.ok(result.message.includes('Today, 9:00 AM'));
});

test('exactly at start of slot -> AVAILABLE (inclusive)', () => {
  // Monday 2026-11-23 09:00 IST
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-23T09:00:00'));
  assert.equal(result.status, 'AVAILABLE');
});

test('exactly at end of slot -> OFF_HOURS (exclusive)', () => {
  // Monday 2026-11-23 13:00 IST
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-23T13:00:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Today, 5:00 PM');
});

test('between two slots -> OFF_HOURS and next points to evening slot Today', () => {
  // Monday 2026-11-23 15:30 IST
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-23T15:30:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Today, 5:00 PM');
});

test('non-visiting day (Sunday) -> OFF_HOURS and next points to Tomorrow', () => {
  // Sunday 2026-11-29 10:30 IST
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-29T10:30:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Tomorrow, 9:00 AM');
});

test('next visit across a week boundary (Saturday night -> Monday)', () => {
  // Saturday 2026-11-28 20:00 IST (exactly at evening end, Sunday excluded)
  const result = evaluateDoctorSchedule(baseDept, ist('2026-11-28T20:00:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Monday, 9:00 AM');
});

test('next visit wrapping full 7-day cycle when only one day per week is active', () => {
  const wednesdayOnly = {
    ...baseDept,
    visitingDays: [3], // Wednesday only
    visitingSlots: [{ start: '10:00', end: '12:00' }],
  };
  // Wednesday 2026-11-25 12:00 IST -> next is next Wednesday
  const result = evaluateDoctorSchedule(wednesdayOnly, ist('2026-11-25T12:00:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.next, 'Wednesday, 10:00 AM');
});

test('server running in UTC still evaluates strictly in Asia/Kolkata', () => {
  const originalTz = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    // 2026-11-23 03:30:00Z === 2026-11-23 09:00:00+05:30 (IST)
    const atStartUtc = new Date('2026-11-23T03:30:00.000Z');
    assert.equal(evaluateDoctorSchedule(baseDept, atStartUtc).status, 'AVAILABLE');

    // 2026-11-23 07:30:00Z === 2026-11-23 13:00:00+05:30 (IST)
    const atEndUtc = new Date('2026-11-23T07:30:00.000Z');
    assert.equal(evaluateDoctorSchedule(baseDept, atEndUtc).status, 'OFF_HOURS');
  } finally {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  }
});

test('schedule disabled always returns AVAILABLE', () => {
  const disabled = { ...baseDept, scheduleEnabled: false };
  const sundayMidnight = ist('2026-11-29T02:00:00');
  assert.equal(evaluateDoctorSchedule(disabled, sundayMidnight).status, 'AVAILABLE');
});

test('multi-line Hindi & English template placeholder substitution', () => {
  const hindiDept = {
    ...baseDept,
    offHoursTitle: 'डॉक्टर उपलब्ध नहीं हैं',
    offHoursMessage: '{doctor} अभी उपलब्ध नहीं हैं।\nनियमित समय: {timing}\nअगला समय: {next}',
  };
  const result = evaluateDoctorSchedule(hindiDept, ist('2026-11-23T08:00:00'));
  assert.equal(result.status, 'OFF_HOURS');
  assert.equal(result.title, 'डॉक्टर उपलब्ध नहीं हैं');
  assert.equal(
    result.message,
    'Dr. Arun Pachauri अभी उपलब्ध नहीं हैं।\nनियमित समय: 9:00 AM – 1:00 PM, 5:00 PM – 8:00 PM\nअगला समय: Today, 9:00 AM'
  );
});

test('validation rejects invalid HH:mm, end <= start, overlaps, and missing fields when enabled', () => {
  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [1],
      visitingSlots: [{ start: '9:00', end: '12:00' }],
      offHoursMessage: 'Msg',
    }).valid,
    false
  );

  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [1],
      visitingSlots: [{ start: '14:00', end: '14:00' }],
      offHoursMessage: 'Msg',
    }).valid,
    false
  );

  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [1],
      visitingSlots: [
        { start: '09:00', end: '13:00' },
        { start: '12:30', end: '15:00' },
      ],
      offHoursMessage: 'Msg',
    }).valid,
    false
  );

  // Touching boundary (13:00 end and 13:00 start) is valid since end is exclusive
  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [1],
      visitingSlots: [
        { start: '09:00', end: '13:00' },
        { start: '13:00', end: '17:00' },
      ],
      offHoursMessage: 'Msg',
    }).valid,
    true
  );

  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [],
      visitingSlots: [{ start: '09:00', end: '13:00' }],
      offHoursMessage: 'Msg',
    }).valid,
    false
  );

  assert.equal(
    validateDepartmentSchedule({
      scheduleEnabled: true,
      visitingDays: [1],
      visitingSlots: [{ start: '09:00', end: '13:00' }],
      offHoursMessage: '   ',
    }).valid,
    false
  );
});

// ─── Doctor Leave Tests ──────────────────────────────────────────────────────
test('future leave stays inactive before 00:00 IST on From date', () => {
  const dept = {
    ...baseDept,
    scheduleEnabled: true,
    leaveEnabled: true,
    leaveFrom: '2026-11-28',
    leaveTill: '2026-11-30',
    leaveTitle: 'Doctor On Leave',
    leaveMessage: '{doctor} is on leave from {from} to {till}.',
    leaveShowTiming: true,
    leaveTimingText: 'Mon-Sat, 9:00 AM - 1:00 PM',
  };

  // 2026-11-27 23:59:00 IST -> still future leave
  const beforeMidnight = ist('2026-11-27T23:59:00');
  assert.equal(getDepartmentLeaveState(dept, beforeMidnight), 'SCHEDULED');
  assert.equal(evaluateDoctorSchedule(dept, beforeMidnight).status, 'OFF_HOURS');
});

test('first day of leave activates at 00:00 IST and overrides OFF_HOURS', () => {
  const dept = {
    ...baseDept,
    scheduleEnabled: true,
    leaveEnabled: true,
    leaveFrom: '2026-11-28',
    leaveTill: '2026-11-30',
    leaveTitle: 'Doctor On Leave',
    leaveMessage: '{doctor} ({department}) is on leave from {from} to {till}.',
    leaveShowTiming: true,
    leaveTimingText: 'Mon-Sat, 9:00 AM - 1:00 PM',
  };

  // 2026-11-28 00:00:00 IST (normally OFF_HOURS at midnight!) -> ON_LEAVE overrides OFF_HOURS
  const firstMoment = ist('2026-11-28T00:00:00');
  assert.equal(getDepartmentLeaveState(dept, firstMoment), 'ACTIVE');
  const res = evaluateDoctorSchedule(dept, firstMoment);
  assert.equal(res.status, 'ON_LEAVE');
  assert.equal(res.showTiming, true);
  assert.equal(res.timing, 'Mon-Sat, 9:00 AM - 1:00 PM');
  assert.ok(res.message.includes('28 Nov 2026'));
  assert.ok(res.message.includes('30 Nov 2026'));
});

test('last day of leave remains active at 23:59 IST', () => {
  const dept = {
    ...baseDept,
    scheduleEnabled: false, // Leave must work even if scheduleEnabled is false
    leaveEnabled: true,
    leaveFrom: '2026-11-28',
    leaveTill: '2026-11-30',
    leaveTitle: 'Doctor On Leave',
    leaveMessage: '{doctor} is on leave till {till}.',
    leaveShowTiming: false,
    leaveTimingText: '10:00 AM - 2:00 PM',
  };

  const lastMinute = ist('2026-11-30T23:59:00');
  assert.equal(getDepartmentLeaveState(dept, lastMinute), 'ACTIVE');
  const res = evaluateDoctorSchedule(dept, lastMinute);
  assert.equal(res.status, 'ON_LEAVE');
  assert.equal(res.showTiming, false);
});

test('day after Till date automatically ends leave at 00:00 IST', () => {
  const dept = {
    ...baseDept,
    scheduleEnabled: false,
    leaveEnabled: true,
    leaveFrom: '2026-11-28',
    leaveTill: '2026-11-30',
    leaveTitle: 'Doctor On Leave',
    leaveMessage: '{doctor} is on leave.',
    leaveShowTiming: true,
    leaveTimingText: '10:00 AM - 2:00 PM',
  };

  const dayAfter = ist('2026-12-01T00:00:00');
  assert.equal(getDepartmentLeaveState(dept, dayAfter), 'NONE');
  assert.equal(evaluateDoctorSchedule(dept, dayAfter).status, 'AVAILABLE');
});

test('leave validation rejects missing dates, till before from, till in the past, and empty message', () => {
  const now = ist('2026-11-26T10:00:00');

  assert.equal(
    validateDepartmentLeave({ leaveEnabled: true, leaveFrom: '', leaveTill: '2026-11-26', leaveMessage: 'On leave' }, now).valid,
    false
  );
  assert.equal(
    validateDepartmentLeave({ leaveEnabled: true, leaveFrom: '2026-11-28', leaveTill: '2026-11-27', leaveMessage: 'On leave' }, now).valid,
    false
  );
  assert.equal(
    validateDepartmentLeave({ leaveEnabled: true, leaveFrom: '2026-11-24', leaveTill: '2026-11-25', leaveMessage: 'On leave' }, now).valid,
    false
  );
  assert.equal(
    validateDepartmentLeave({ leaveEnabled: true, leaveFrom: '2026-11-26', leaveTill: '2026-11-26', leaveMessage: '   ' }, now).valid,
    false
  );
  assert.equal(
    validateDepartmentLeave({ leaveEnabled: true, leaveFrom: '2026-11-26', leaveTill: '2026-11-28', leaveMessage: 'Leave notice' }, now).valid,
    true
  );
});
