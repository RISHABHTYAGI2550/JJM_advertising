import crypto from 'crypto';
import { sqlite } from '../sqlite';
import { AppSettings } from '../../types';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  hospitalName: 'JJM Hospital',
  hospitalBranch: 'Kashipur, Uttarakhand',
  supportPhone: '+91 5947 274000',
  timezone: 'Asia/Kolkata',
  defaultAdDuration: 15,
  heartbeatIntervalSeconds: 15,
  staleThresholdSeconds: 180,
  nightlyRestartEnabled: false,
  nightlyRestartTime: '04:00',
  kioskLock: true,
  emergencySoundEnabled: true,
};

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const CREDENTIAL_KEYS = {
  email: 'auth_admin_email',
  passwordHash: 'auth_admin_password_hash',
  pinHash: 'auth_admin_pin_hash',
} as const;

export function hashSecretScrypt(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecretScrypt(secret: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(secret, salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function validateAppSettings(input: Partial<AppSettings>): {
  valid: boolean;
  error?: string;
  sanitized?: Partial<AppSettings>;
} {
  const sanitized: Partial<AppSettings> = {};

  if (input.hospitalName !== undefined) {
    if (typeof input.hospitalName !== 'string' || !input.hospitalName.trim()) {
      return { valid: false, error: 'Hospital Name cannot be empty.' };
    }
    if (input.hospitalName.trim().length > 120) {
      return { valid: false, error: 'Hospital Name must be 120 characters or fewer.' };
    }
    sanitized.hospitalName = input.hospitalName.trim();
  }

  if (input.hospitalBranch !== undefined) {
    if (typeof input.hospitalBranch !== 'string' || !input.hospitalBranch.trim()) {
      return { valid: false, error: 'Hospital Branch / Location cannot be empty.' };
    }
    if (input.hospitalBranch.trim().length > 160) {
      return { valid: false, error: 'Hospital Branch must be 160 characters or fewer.' };
    }
    sanitized.hospitalBranch = input.hospitalBranch.trim();
  }

  if (input.supportPhone !== undefined) {
    if (typeof input.supportPhone !== 'string' || !input.supportPhone.trim()) {
      return { valid: false, error: 'Hospital Emergency Helpline cannot be empty.' };
    }
    if (input.supportPhone.trim().length > 40) {
      return { valid: false, error: 'Emergency Helpline must be 40 characters or fewer.' };
    }
    sanitized.supportPhone = input.supportPhone.trim();
  }

  if (input.defaultAdDuration !== undefined) {
    const n = Number(input.defaultAdDuration);
    if (!Number.isInteger(n) || n < 5 || n > 120) {
      return { valid: false, error: 'Default Ad Duration must be an integer between 5 and 120 seconds.' };
    }
    sanitized.defaultAdDuration = n;
  }

  if (input.heartbeatIntervalSeconds !== undefined) {
    const n = Number(input.heartbeatIntervalSeconds);
    if (!Number.isInteger(n) || n < 5 || n > 60) {
      return { valid: false, error: 'Heartbeat Ping Interval must be an integer between 5 and 60 seconds.' };
    }
    sanitized.heartbeatIntervalSeconds = n;
  }

  if (input.staleThresholdSeconds !== undefined) {
    const n = Number(input.staleThresholdSeconds);
    if (!Number.isInteger(n) || n < 30 || n > 1200) {
      return { valid: false, error: 'Stale Queue Threshold must be an integer between 30 and 1200 seconds.' };
    }
    sanitized.staleThresholdSeconds = n;
  }

  if (input.nightlyRestartEnabled !== undefined) {
    sanitized.nightlyRestartEnabled = Boolean(input.nightlyRestartEnabled);
  }

  if (input.nightlyRestartTime !== undefined) {
    if (typeof input.nightlyRestartTime !== 'string' || !HHMM_REGEX.test(input.nightlyRestartTime.trim())) {
      return { valid: false, error: 'Nightly Player Restart Time must be in valid 24-hour HH:mm format.' };
    }
    sanitized.nightlyRestartTime = input.nightlyRestartTime.trim();
  }

  if (input.kioskLock !== undefined) {
    sanitized.kioskLock = Boolean(input.kioskLock);
  }

  if (input.emergencySoundEnabled !== undefined) {
    sanitized.emergencySoundEnabled = Boolean(input.emergencySoundEnabled);
  }

  // Timezone is always fixed to Asia/Kolkata
  sanitized.timezone = 'Asia/Kolkata';

  return { valid: true, sanitized };
}

export class SettingsRepository {
  private getRawMap(): Map<string, string> {
    const rows = sqlite.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>;
    return new Map(rows.map((r) => [r.key, r.value]));
  }

  private setKey(key: string, value: string, now: string): void {
    sqlite
      .prepare('INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run(key, value, now);
  }

  public getSettings(): AppSettings {
    const raw = this.getRawMap();
    const parseIntOr = (key: string, fallback: number): number => {
      const val = raw.get(key);
      if (val === undefined) return fallback;
      const n = Number(val);
      return Number.isFinite(n) ? n : fallback;
    };
    const parseBoolOr = (key: string, fallback: boolean): boolean => {
      const val = raw.get(key);
      if (val === undefined) return fallback;
      return val === 'true' || val === '1';
    };

    return {
      hospitalName: raw.get('hospitalName') || DEFAULT_APP_SETTINGS.hospitalName,
      hospitalBranch: raw.get('hospitalBranch') || DEFAULT_APP_SETTINGS.hospitalBranch,
      supportPhone: raw.get('supportPhone') || DEFAULT_APP_SETTINGS.supportPhone,
      timezone: 'Asia/Kolkata',
      defaultAdDuration: parseIntOr('defaultAdDuration', DEFAULT_APP_SETTINGS.defaultAdDuration),
      heartbeatIntervalSeconds: parseIntOr(
        'heartbeatIntervalSeconds',
        DEFAULT_APP_SETTINGS.heartbeatIntervalSeconds
      ),
      staleThresholdSeconds: parseIntOr('staleThresholdSeconds', DEFAULT_APP_SETTINGS.staleThresholdSeconds),
      nightlyRestartEnabled: parseBoolOr('nightlyRestartEnabled', DEFAULT_APP_SETTINGS.nightlyRestartEnabled),
      nightlyRestartTime: raw.get('nightlyRestartTime') || DEFAULT_APP_SETTINGS.nightlyRestartTime,
      kioskLock: parseBoolOr('kioskLock', DEFAULT_APP_SETTINGS.kioskLock),
      emergencySoundEnabled: parseBoolOr('emergencySoundEnabled', DEFAULT_APP_SETTINGS.emergencySoundEnabled),
    };
  }

  public updateSettings(updates: Partial<AppSettings>): AppSettings {
    const now = new Date().toISOString();
    const tx = sqlite.transaction(() => {
      if (updates.hospitalName !== undefined) this.setKey('hospitalName', updates.hospitalName, now);
      if (updates.hospitalBranch !== undefined) this.setKey('hospitalBranch', updates.hospitalBranch, now);
      if (updates.supportPhone !== undefined) this.setKey('supportPhone', updates.supportPhone, now);
      if (updates.defaultAdDuration !== undefined) {
        this.setKey('defaultAdDuration', String(updates.defaultAdDuration), now);
      }
      if (updates.heartbeatIntervalSeconds !== undefined) {
        this.setKey('heartbeatIntervalSeconds', String(updates.heartbeatIntervalSeconds), now);
      }
      if (updates.staleThresholdSeconds !== undefined) {
        this.setKey('staleThresholdSeconds', String(updates.staleThresholdSeconds), now);
      }
      if (updates.nightlyRestartEnabled !== undefined) {
        this.setKey('nightlyRestartEnabled', String(updates.nightlyRestartEnabled), now);
      }
      if (updates.nightlyRestartTime !== undefined) {
        this.setKey('nightlyRestartTime', updates.nightlyRestartTime, now);
      }
      if (updates.kioskLock !== undefined) {
        this.setKey('kioskLock', String(updates.kioskLock), now);
      }
      if (updates.emergencySoundEnabled !== undefined) {
        this.setKey('emergencySoundEnabled', String(updates.emergencySoundEnabled), now);
      }
    });
    tx();
    return this.getSettings();
  }

  public getStoredCredentialHashes(): {
    email: string | null;
    passwordHash: string | null;
    pinHash: string | null;
  } {
    const raw = this.getRawMap();
    return {
      email: raw.get(CREDENTIAL_KEYS.email) || null,
      passwordHash: raw.get(CREDENTIAL_KEYS.passwordHash) || null,
      pinHash: raw.get(CREDENTIAL_KEYS.pinHash) || null,
    };
  }

  public saveCredentialHashes(email: string, newPassword: string, newPin: string): void {
    const cleanEmail = email.trim();
    const collidingUser = sqlite
      .prepare('SELECT id FROM users WHERE LOWER(TRIM(email)) = LOWER(?)')
      .get(cleanEmail) as { id: string } | undefined;
    if (collidingUser) {
      throw new Error('Super Admin email cannot match an existing user email.');
    }

    const now = new Date().toISOString();
    const passwordHash = hashSecretScrypt(newPassword);
    const pinHash = hashSecretScrypt(newPin);
    const tx = sqlite.transaction(() => {
      this.setKey(CREDENTIAL_KEYS.email, cleanEmail, now);
      this.setKey(CREDENTIAL_KEYS.passwordHash, passwordHash, now);
      this.setKey(CREDENTIAL_KEYS.pinHash, pinHash, now);
    });
    tx();
  }
}

export const settingsRepo = new SettingsRepository();
