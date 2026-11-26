import { DoctorScheduleEvaluation, VisitingSlot } from '../types';

export const DEFAULT_VISITING_DAYS: number[] = [1, 2, 3, 4, 5, 6];
export const DEFAULT_VISITING_SLOTS: VisitingSlot[] = [{ start: '09:00', end: '14:00' }];
export const DEFAULT_OFF_HOURS_TITLE = 'Doctor Not Available';
export const DEFAULT_OFF_HOURS_MESSAGE = '{doctor} is not available right now. Next visit: {next}';

export const DEFAULT_LEAVE_TITLE = 'Doctor On Leave';
export const DEFAULT_LEAVE_MESSAGE = '{doctor} is on leave from {from} to {till}.';

export const DAY_OPTIONS: Array<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 0, short: 'Sun', label: 'Sunday' },
];

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_YYYYMMDD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORTS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseTimeToMinutes(hhmm: string): number | null {
  if (typeof hhmm !== 'string') return null;
  const match = HHMM_REGEX.exec(hhmm.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatTime12Hour(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return hhmm;
  const hours24 = Math.floor(mins / 60);
  const minutes = mins % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${period}`;
}

function sortSlots(slots: VisitingSlot[]): VisitingSlot[] {
  return [...slots]
    .filter((s) => s && parseTimeToMinutes(s.start) !== null && parseTimeToMinutes(s.end) !== null)
    .sort((a, b) => (parseTimeToMinutes(a.start) ?? 0) - (parseTimeToMinutes(b.start) ?? 0));
}

export function formatTimingList(slots?: VisitingSlot[]): string {
  const sorted = sortSlots(slots || []);
  if (sorted.length === 0) return 'Not configured';
  return sorted.map((s) => `${formatTime12Hour(s.start)} – ${formatTime12Hour(s.end)}`).join(', ');
}

export function formatVisitingSummary(days?: number[], slots?: VisitingSlot[]): string {
  const timing = formatTimingList(slots);
  if (timing === 'Not configured') return '';
  const uniqueDays = Array.from(new Set(days || DEFAULT_VISITING_DAYS));
  if (uniqueDays.length === 0) return timing;
  if (
    uniqueDays.length === 6 &&
    [1, 2, 3, 4, 5, 6].every((d) => uniqueDays.includes(d))
  ) {
    return `Mon-Sat, ${timing}`;
  }
  if (uniqueDays.length === 7) {
    return `Daily, ${timing}`;
  }
  const ordered = DAY_OPTIONS.filter((d) => uniqueDays.includes(d.value)).map((d) => DAY_SHORTS[d.value]);
  return `${ordered.join(', ')}, ${timing}`;
}

export function isValidYyyyMmDd(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!DATE_YYYYMMDD_REGEX.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function formatLeaveDateLabel(yyyyMmDd: string | null | undefined, includeYear = true): string {
  if (!yyyyMmDd || !isValidYyyyMmDd(yyyyMmDd)) return '';
  const [y, m, d] = yyyyMmDd.trim().split('-').map(Number);
  const month = MONTH_NAMES[m - 1] || '';
  return includeYear ? `${String(d).padStart(2, '0')} ${month} ${y}` : `${String(d).padStart(2, '0')} ${month}`;
}

export function getKolkataTimeParts(now: Date = new Date()): {
  dateStr: string;
  weekday: number;
  minutes: number;
  timeLabel: string;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  let year = '1970';
  let month = '01';
  let day = '01';
  let weekdayStr = 'Mon';
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    if (part.type === 'month') month = part.value;
    if (part.type === 'day') day = part.value;
    if (part.type === 'weekday') weekdayStr = part.value;
    if (part.type === 'hour') hour = Number(part.value);
    if (part.type === 'minute') minute = Number(part.value);
  }

  const normalizedHour = hour % 24;
  const period = normalizedHour >= 12 ? 'PM' : 'AM';
  const hour12 = normalizedHour % 12 === 0 ? 12 : normalizedHour % 12;

  return {
    dateStr: `${year}-${month}-${day}`,
    weekday: WEEKDAY_MAP[weekdayStr] ?? 1,
    minutes: normalizedHour * 60 + minute,
    timeLabel: `${hour12}:${String(minute).padStart(2, '0')} ${period} IST`,
  };
}

export function validateDepartmentSchedule(input: {
  scheduleEnabled: boolean;
  visitingDays: number[];
  visitingSlots: VisitingSlot[];
  offHoursMessage: string;
}): { valid: boolean; error?: string } {
  if (input.visitingSlots.length > 3) {
    return { valid: false, error: 'A maximum of 3 visiting time slots is allowed.' };
  }

  const parsed: Array<{ startMin: number; endMin: number }> = [];
  for (let i = 0; i < input.visitingSlots.length; i++) {
    const slot = input.visitingSlots[i];
    const startMin = parseTimeToMinutes(slot.start);
    const endMin = parseTimeToMinutes(slot.end);
    if (startMin === null || endMin === null) {
      return { valid: false, error: `Slot ${i + 1} must be in valid 24-hour HH:mm format.` };
    }
    if (endMin <= startMin) {
      return { valid: false, error: `Slot ${i + 1} end time must be after start time.` };
    }
    parsed.push({ startMin, endMin });
  }

  parsed.sort((a, b) => a.startMin - b.startMin);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].startMin < parsed[i - 1].endMin) {
      return { valid: false, error: 'Visiting time slots must not overlap.' };
    }
  }

  if (input.scheduleEnabled) {
    if (input.visitingDays.length === 0) {
      return { valid: false, error: 'Select at least one visiting day when Visiting Time is enabled.' };
    }
    if (input.visitingSlots.length === 0) {
      return { valid: false, error: 'Add at least one visiting time slot when Visiting Time is enabled.' };
    }
    if (!input.offHoursMessage.trim()) {
      return { valid: false, error: 'Off-hours message is required when Visiting Time is enabled.' };
    }
  }

  return { valid: true };
}

export function validateDepartmentLeave(
  input: {
    leaveFrom: string;
    leaveTill: string;
    leaveMessage: string;
  },
  now: Date = new Date()
): { valid: boolean; error?: string } {
  if (!isValidYyyyMmDd(input.leaveFrom) || !isValidYyyyMmDd(input.leaveTill)) {
    return { valid: false, error: 'Both From and Till leave dates are required.' };
  }

  const fromStr = input.leaveFrom.trim();
  const tillStr = input.leaveTill.trim();
  const todayIst = getKolkataTimeParts(now).dateStr;

  if (tillStr < fromStr) {
    return { valid: false, error: 'Leave Till date cannot be before the From date.' };
  }

  if (tillStr < todayIst) {
    return { valid: false, error: 'Leave Till date cannot be in the past.' };
  }

  if (!input.leaveMessage.trim()) {
    return { valid: false, error: 'Leave message is required.' };
  }

  return { valid: true };
}

export function getDepartmentLeaveState(
  dept: {
    leaveEnabled?: boolean;
    leaveFrom?: string | null;
    leaveTill?: string | null;
  } | null | undefined,
  now: Date = new Date()
): 'NONE' | 'SCHEDULED' | 'ACTIVE' {
  if (!dept?.leaveEnabled || !isValidYyyyMmDd(dept.leaveFrom) || !isValidYyyyMmDd(dept.leaveTill)) {
    return 'NONE';
  }
  const todayIst = getKolkataTimeParts(now).dateStr;
  const from = dept.leaveFrom.trim();
  const till = dept.leaveTill.trim();
  if (till < from || todayIst > till) {
    return 'NONE';
  }
  if (todayIst < from) {
    return 'SCHEDULED';
  }
  return 'ACTIVE';
}

function applyPlaceholders(
  template: string,
  values: { doctor: string; department: string; timing: string; next: string; from: string; till: string }
): string {
  return template
    .replace(/\{doctor\}/g, values.doctor)
    .replace(/\{department\}/g, values.department)
    .replace(/\{timing\}/g, values.timing)
    .replace(/\{next\}/g, values.next)
    .replace(/\{from\}/g, values.from)
    .replace(/\{till\}/g, values.till);
}

function computeNextVisit(
  visitingDays: number[],
  sortedSlots: VisitingSlot[],
  kolkataNow: { weekday: number; minutes: number }
): string {
  if (visitingDays.length === 0 || sortedSlots.length === 0) {
    return 'Not scheduled';
  }

  if (visitingDays.includes(kolkataNow.weekday)) {
    const upcomingToday = sortedSlots.find((s) => (parseTimeToMinutes(s.start) ?? 0) > kolkataNow.minutes);
    if (upcomingToday) {
      return `Today, ${formatTime12Hour(upcomingToday.start)}`;
    }
  }

  const firstSlot = sortedSlots[0];
  for (let offset = 1; offset <= 7; offset++) {
    const candidateDay = (kolkataNow.weekday + offset) % 7;
    if (visitingDays.includes(candidateDay)) {
      const dayLabel = offset === 1 ? 'Tomorrow' : DAY_NAMES[candidateDay];
      return `${dayLabel}, ${formatTime12Hour(firstSlot.start)}`;
    }
  }

  return 'Not scheduled';
}

export function evaluateDoctorSchedule(
  dept: {
    name?: string;
    doctorName?: string;
    scheduleEnabled?: boolean;
    visitingDays?: number[];
    visitingSlots?: VisitingSlot[];
    offHoursTitle?: string;
    offHoursMessage?: string;
    leaveEnabled?: boolean;
    leaveFrom?: string | null;
    leaveTill?: string | null;
    leaveTitle?: string;
    leaveMessage?: string;
    leaveShowTiming?: boolean;
    leaveTimingText?: string;
  } | null | undefined,
  now: Date = new Date()
): DoctorScheduleEvaluation {
  const doctorLabel = dept?.doctorName?.trim() || dept?.name?.trim() || 'Doctor';
  const departmentLabel = dept?.name?.trim() || 'Department';
  const visitingDays = Array.isArray(dept?.visitingDays) ? dept!.visitingDays : DEFAULT_VISITING_DAYS;
  const sortedSlots = sortSlots(Array.isArray(dept?.visitingSlots) ? dept!.visitingSlots : DEFAULT_VISITING_SLOTS);
  const regularTiming = formatTimingList(sortedSlots);

  const kolkataNow = getKolkataTimeParts(now);
  const next = computeNextVisit(visitingDays, sortedSlots, kolkataNow);
  const fromLabel = formatLeaveDateLabel(dept?.leaveFrom, true);
  const tillLabel = formatLeaveDateLabel(dept?.leaveTill, true);

  if (getDepartmentLeaveState(dept, now) === 'ACTIVE') {
    const leaveTiming = (dept?.leaveTimingText || '').trim() || (sortedSlots.length > 0 ? regularTiming : '');
    const rawLeaveTitle = dept?.leaveTitle?.trim() || DEFAULT_LEAVE_TITLE;
    const rawLeaveMessage = dept?.leaveMessage?.trim() || DEFAULT_LEAVE_MESSAGE;
    const values = {
      doctor: doctorLabel,
      department: departmentLabel,
      timing: leaveTiming || 'Not configured',
      next,
      from: fromLabel,
      till: tillLabel,
    };
    const showTiming = dept?.leaveShowTiming !== false && leaveTiming.length > 0;
    return {
      status: 'ON_LEAVE',
      title: applyPlaceholders(rawLeaveTitle, values),
      message: applyPlaceholders(rawLeaveMessage, values),
      timing: leaveTiming,
      next,
      showTiming,
    };
  }

  const rawTitle = dept?.offHoursTitle?.trim() || DEFAULT_OFF_HOURS_TITLE;
  const rawMessage = dept?.offHoursMessage?.trim() || DEFAULT_OFF_HOURS_MESSAGE;
  const values = {
    doctor: doctorLabel,
    department: departmentLabel,
    timing: regularTiming,
    next,
    from: fromLabel,
    till: tillLabel,
  };

  if (!dept?.scheduleEnabled || visitingDays.length === 0 || sortedSlots.length === 0) {
    return {
      status: 'AVAILABLE',
      title: applyPlaceholders(rawTitle, values),
      message: applyPlaceholders(rawMessage, values),
      timing: regularTiming,
      next,
      showTiming: false,
    };
  }

  const isInActiveSlot =
    visitingDays.includes(kolkataNow.weekday) &&
    sortedSlots.some((slot) => {
      const startMin = parseTimeToMinutes(slot.start)!;
      const endMin = parseTimeToMinutes(slot.end)!;
      return startMin <= kolkataNow.minutes && kolkataNow.minutes < endMin;
    });

  return {
    status: isInActiveSlot ? 'AVAILABLE' : 'OFF_HOURS',
    title: applyPlaceholders(rawTitle, values),
    message: applyPlaceholders(rawMessage, values),
    timing: regularTiming,
    next,
    showTiming: false,
  };
}

export function hasQueueUrlMismatch(screenQueueUrl?: string, deptDefaultQueueUrl?: string): boolean {
  const a = (screenQueueUrl || '').trim().replace(/\/+$/, '');
  const b = (deptDefaultQueueUrl || '').trim().replace(/\/+$/, '');
  return Boolean(a && b && a !== b);
}

export function formatScreenContentLabel(content?: string): string {
  switch ((content || 'queue').toLowerCase()) {
    case 'on_leave':
      return 'On Leave Notice';
    case 'off_hours':
      return 'Off-Hours Notice';
    case 'ad':
      return 'Advertisement';
    case 'emergency':
      return 'Emergency Alert';
    case 'queue':
      return 'Queue Display';
    default:
      return content || 'Queue Display';
  }
}
