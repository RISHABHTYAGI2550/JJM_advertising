import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEffectivePlaylist,
  evaluateDoctorSchedule,
  getDepartmentLeaveState,
  resolvePlaylistIndexOnReset,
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

// ─── Next Visit Skips Leave & Effective Playlist Tests ─────────────────────────
test('next visit skips dates covered by active or scheduled leave', () => {
  const scheduledLeaveDept = {
    ...baseDept,
    leaveEnabled: true,
    leaveFrom: '2026-11-28', // Saturday
    leaveTill: '2026-11-30', // Monday
  };

  // Friday 2026-11-27 21:00 IST (scheduled leave starts tomorrow Saturday; Sunday excluded; Monday on leave -> Tuesday 9:00 AM)
  const fridayNight = ist('2026-11-27T21:00:00');
  const fridayRes = evaluateDoctorSchedule(scheduledLeaveDept, fridayNight);
  assert.equal(fridayRes.status, 'OFF_HOURS');
  assert.equal(fridayRes.next, 'Tuesday, 9:00 AM');

  // Inside active leave even before evening slot on Monday -> skips today's 5 PM slot, points to Tomorrow (Tuesday)
  const mondayAfternoon = ist('2026-11-30T14:00:00');
  const mondayRes = evaluateDoctorSchedule(scheduledLeaveDept, mondayAfternoon);
  assert.equal(mondayRes.status, 'ON_LEAVE');
  assert.equal(mondayRes.next, 'Tomorrow, 9:00 AM');

  // Multi-week leave skips all leave dates beyond 7 days and formats exact date
  const longLeaveDept = {
    ...baseDept,
    leaveEnabled: true,
    leaveFrom: '2026-11-26',
    leaveTill: '2026-12-07',
  };
  const longRes = evaluateDoctorSchedule(longLeaveDept, ist('2026-11-26T10:00:00'));
  assert.equal(longRes.status, 'ON_LEAVE');
  assert.equal(longRes.next, 'Tue, 08 Dec, 9:00 AM');
});

test('effective playlist: alternating campaign replaces queue with notice preserving duration', () => {
  const alternating = [
    { id: 'ad-1', type: 'image' as const, mediaUrl: '/uploads/a.png', title: 'Ad A', duration: 15, order: 1 },
    { id: 'q-1', type: 'queue' as const, title: 'Queue', duration: 12, order: 2 },
  ];
  const offHours = buildEffectivePlaylist(alternating, 'OFF_HOURS');
  assert.deepEqual(offHours.map((i) => [i.type, i.duration]), [
    ['image', 15],
    ['notice', 12],
  ]);

  const available = buildEffectivePlaylist(alternating, 'AVAILABLE');
  assert.deepEqual(available.map((i) => [i.type, i.duration]), [
    ['image', 15],
    ['queue', 12],
  ]);
});

test('effective playlist: fullscreen-only image adds 20s notice item when unavailable', () => {
  const fullscreenImage = [
    { id: 'ad-1', type: 'image' as const, mediaUrl: '/uploads/a.png', title: 'Full Img', duration: 18, order: 1 },
  ];
  const effective = buildEffectivePlaylist(fullscreenImage, 'ON_LEAVE');
  assert.deepEqual(effective.map((i) => [i.type, i.duration]), [
    ['image', 18],
    ['notice', 20],
  ]);
});

test('effective playlist: single fullscreen video adds 20s notice item so timer switches cleanly', () => {
  const singleVideo = [
    { id: 'vid-1', type: 'video' as const, mediaUrl: '/uploads/v.mp4', title: 'Full Vid', duration: 25, order: 1, muted: false },
  ];
  const whenAvailable = buildEffectivePlaylist(singleVideo, 'AVAILABLE');
  assert.equal(whenAvailable.length, 1);

  const whenUnavailable = buildEffectivePlaylist(singleVideo, 'OFF_HOURS');
  assert.deepEqual(whenUnavailable.map((i) => [i.type, i.duration]), [
    ['video', 25],
    ['notice', 20],
  ]);
});

test('effective playlist: multiple mixed campaigns insert missing notices with no adjacent notices across wrap', () => {
  const mixed = [
    { id: 'ad-1', type: 'image' as const, title: 'Campaign 1 Full', duration: 10, order: 1 },
    { id: 'ad-2', type: 'video' as const, title: 'Campaign 2 Alt', duration: 15, order: 2 },
    { id: 'q-2', type: 'queue' as const, title: 'Queue 2', duration: 14, order: 3 },
    { id: 'ad-3', type: 'image' as const, title: 'Campaign 3 Full', duration: 12, order: 4 },
  ];
  const effective = buildEffectivePlaylist(mixed, 'OFF_HOURS');
  assert.deepEqual(effective.map((i) => [i.type, i.duration]), [
    ['image', 10],
    ['notice', 20],
    ['video', 15],
    ['notice', 14],
    ['image', 12],
    ['notice', 20],
  ]);

  // Leading and trailing queues never produce consecutive notices across the loop boundary
  const wrapped = [
    { id: 'q-0', type: 'queue' as const, title: 'Queue Start', duration: 16, order: 1 },
    { id: 'ad-1', type: 'image' as const, title: 'Ad', duration: 10, order: 2 },
    { id: 'q-2', type: 'queue' as const, title: 'Queue End', duration: 18, order: 3 },
  ];
  const wrappedEff = buildEffectivePlaylist(wrapped, 'ON_LEAVE');
  assert.deepEqual(wrappedEff.map((i) => [i.type, i.duration]), [
    ['notice', 16],
    ['image', 10],
  ]);
});

test('effective playlist: no ads and paused states produce single continuous notice item when unavailable', () => {
  const queueOnly = [{ id: 'q-1', type: 'queue' as const, title: 'Queue', duration: 30, order: 1 }];
  assert.deepEqual(
    buildEffectivePlaylist(queueOnly, 'OFF_HOURS').map((i) => [i.type, i.duration]),
    [['notice', 30]]
  );
  assert.deepEqual(
    buildEffectivePlaylist([], 'ON_LEAVE').map((i) => [i.type, i.duration]),
    [['notice', 20]]
  );

  const mixed = [
    { id: 'ad-1', type: 'image' as const, title: 'Ad', duration: 15, order: 1 },
    { id: 'q-1', type: 'queue' as const, title: 'Queue', duration: 12, order: 2 },
  ];
  assert.deepEqual(
    buildEffectivePlaylist(mixed, 'OFF_HOURS', true).map((i) => [i.type, i.duration]),
    [['notice', 20]]
  );
});

test('effective playlist: status changing mid-playback rebuilds and clamps index safely', () => {
  const mixed = [
    { id: 'ad-1', type: 'image' as const, title: 'Ad 1', duration: 10, order: 1 },
    { id: 'ad-2', type: 'video' as const, title: 'Ad 2', duration: 20, order: 2 },
  ];

  // Mid-playback at index 3 of 4-item unavailable playlist ([ad1, notice, ad2, notice])
  const offHoursList = buildEffectivePlaylist(mixed, 'OFF_HOURS');
  assert.equal(offHoursList.length, 4);
  const currentIdxBeforeChange = 3;

  // Status changes back to AVAILABLE (original 2-item playlist) -> index clamps safely to 0 without out-of-bounds
  const availableList = buildEffectivePlaylist(mixed, 'AVAILABLE');
  assert.equal(availableList.length, 2);
  assert.equal(resolvePlaylistIndexOnReset(currentIdxBeforeChange, availableList.length), 0);
  assert.deepEqual(availableList.map((i) => i.type), ['image', 'video']);
});
