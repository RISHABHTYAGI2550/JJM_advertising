import {
  BulkDispatchResult,
  DepartmentNoticeSpeechResponse,
  DispatchSummary,
  DoctorScheduleStatus,
  PerTvDispatchItem,
  PerTvDispatchStatus,
} from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFiniteCount(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return undefined;
}

function normalizeStatus(value: unknown): PerTvDispatchStatus {
  if (value === 'applied' || value === 'pending-offline' || value === 'failed') {
    return value;
  }
  return 'failed';
}

function normalizeDispatchItem(raw: unknown, index: number): PerTvDispatchItem | null {
  if (!isRecord(raw)) return null;
  const screenId =
    typeof raw.screenId === 'string' && raw.screenId.trim().length > 0
      ? raw.screenId
      : `unknown-${index}`;
  const screenName =
    typeof raw.screenName === 'string' && raw.screenName.trim().length > 0
      ? raw.screenName
      : screenId;
  const status = normalizeStatus(raw.status);
  const message = typeof raw.message === 'string' && raw.message.length > 0 ? raw.message : undefined;
  const voiceWarning =
    typeof raw.voiceWarning === 'string' && raw.voiceWarning.length > 0
      ? raw.voiceWarning
      : undefined;

  return {
    screenId,
    screenName,
    status,
    ...(message ? { message } : {}),
    ...(voiceWarning ? { voiceWarning } : {}),
  };
}

/**
 * Parses bulk sound / speech / auto-speak / announcement responses returned by the backend:
 * `{ success, summary: { total, applied, pendingOffline, failed, mutedCount? }, warning?, results: [...] }`
 * Tolerates missing or partial `summary` or `results` fields without casting to `any`.
 */
export function parseBulkDispatchResult(payload: unknown): BulkDispatchResult {
  const root = isRecord(payload) ? payload : {};

  let rawItems: unknown[] = [];
  let rawSummary: Record<string, unknown> | undefined = isRecord(root.summary) ? root.summary : undefined;

  if (Array.isArray(root.results)) {
    rawItems = root.results;
  } else if (isRecord(root.results)) {
    if (!rawSummary && isRecord(root.results.summary)) {
      rawSummary = root.results.summary;
    }
    if (Array.isArray(root.results.items)) {
      rawItems = root.results.items;
    } else if (Array.isArray(root.results.results)) {
      rawItems = root.results.results;
    }
  }

  const results: PerTvDispatchItem[] = rawItems
    .map((entry, idx) => normalizeDispatchItem(entry, idx))
    .filter((entry): entry is PerTvDispatchItem => entry !== null);

  const derivedApplied = results.filter((item) => item.status === 'applied').length;
  const derivedPendingOffline = results.filter((item) => item.status === 'pending-offline').length;
  const derivedFailed = results.filter((item) => item.status === 'failed').length;
  const derivedTotal = results.length;

  const mutedCount = toFiniteCount(rawSummary?.mutedCount);
  const summary: DispatchSummary = {
    total: toFiniteCount(rawSummary?.total) ?? derivedTotal,
    applied: toFiniteCount(rawSummary?.applied) ?? derivedApplied,
    pendingOffline: toFiniteCount(rawSummary?.pendingOffline) ?? derivedPendingOffline,
    failed: toFiniteCount(rawSummary?.failed) ?? derivedFailed,
    ...(mutedCount !== undefined ? { mutedCount } : {}),
  };

  const warning = typeof root.warning === 'string' && root.warning.trim().length > 0 ? root.warning : undefined;

  return {
    summary,
    results,
    ...(warning ? { warning } : {}),
  };
}

function normalizeScheduleStatus(value: unknown): DoctorScheduleStatus {
  if (value === 'ON_LEAVE' || value === 'OFF_HOURS' || value === 'AVAILABLE') {
    return value;
  }
  return 'AVAILABLE';
}

/**
 * Parses `GET /departments/:id/notice-speech` (flat fields on response root, or optional nested `.data`).
 */
export function parseNoticeSpeechResponse(payload: unknown): DepartmentNoticeSpeechResponse {
  const root = isRecord(payload) ? payload : {};
  const source = isRecord(root.data) ? root.data : root;

  return {
    success: typeof root.success === 'boolean' ? root.success : true,
    message: typeof root.message === 'string' ? root.message : undefined,
    departmentId: typeof source.departmentId === 'string' ? source.departmentId : undefined,
    status: normalizeScheduleStatus(source.status),
    speechTextHindi: typeof source.speechTextHindi === 'string' ? source.speechTextHindi : '',
    speechTextEnglish: typeof source.speechTextEnglish === 'string' ? source.speechTextEnglish : '',
    autoSpeechTextHindi: typeof source.autoSpeechTextHindi === 'string' ? source.autoSpeechTextHindi : '',
    autoSpeechTextEnglish: typeof source.autoSpeechTextEnglish === 'string' ? source.autoSpeechTextEnglish : '',
    isCustom: Boolean(source.isCustom),
  };
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (isRecord(err)) {
    const response = err.response;
    if (isRecord(response) && isRecord(response.data) && typeof response.data.message === 'string' && response.data.message.trim().length > 0) {
      return response.data.message;
    }
    if (typeof err.message === 'string' && err.message.trim().length > 0) {
      return err.message;
    }
  }
  return fallback;
}
