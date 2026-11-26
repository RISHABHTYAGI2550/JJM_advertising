let testOffsetMs: number | null = null;

/**
 * Test-only injectable clock guard.
 * Strictly disabled in production OR whenever ENABLE_TEST_CLOCK !== 'true'.
 */
export function isTestClockAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ENABLE_TEST_CLOCK === 'true';
}

export function getSystemNow(): Date {
  if (!isTestClockAllowed() || testOffsetMs === null) {
    return new Date();
  }
  return new Date(Date.now() + testOffsetMs);
}

export function setTestClockIso(isoTime: string | null): Date {
  if (!isTestClockAllowed()) {
    throw new Error('Test clock is disabled in production.');
  }
  if (!isoTime) {
    testOffsetMs = null;
    return new Date();
  }
  const targetMs = Date.parse(isoTime);
  if (Number.isNaN(targetMs)) {
    throw new Error('Invalid ISO timestamp for test clock.');
  }
  testOffsetMs = targetMs - Date.now();
  return getSystemNow();
}
