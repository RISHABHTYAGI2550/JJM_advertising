import crypto from 'crypto';
import { sqlite } from '../sqlite';
import { SubUser, UserPermissions } from '../../types';
import { hashSecretScrypt, verifySecretScrypt } from './settingsRepository';
import { createDefaultDenyPermissions, enforcePermissionDependencies, normalizePermissions } from '../../services/permissions';

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

export class UserConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'UserConflictError';
  }
}

export class UserValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'UserValidationError';
  }
}

export class UserNotFoundError extends Error {
  status = 404;
  constructor(message: string) {
    super(message);
    this.name = 'UserNotFoundError';
  }
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function getAttemptKeyForEmail(email: string): string {
  return `email:${normalizeEmail(email)}`;
}

export function getAttemptKeyForSuperAdmin(email: string, ip: string): string {
  return `sa:${normalizeEmail(email)}|ip:${(ip || 'unknown').trim()}`;
}

export class UserRepository {
  private mapRow(r: any): SubUser {
    let parsedPerms: UserPermissions = createDefaultDenyPermissions();
    if (typeof r.permissions_json === 'string' && r.permissions_json.trim()) {
      try {
        parsedPerms = normalizePermissions(JSON.parse(r.permissions_json));
      } catch {}
    }

    const attemptKey = getAttemptKeyForEmail(r.email);
    const attemptRow = sqlite
      .prepare('SELECT failed_count, locked_until FROM login_attempts WHERE attempt_key = ?')
      .get(attemptKey) as { failed_count: number; locked_until: number | null } | undefined;

    const now = Date.now();
    const rawLockedUntil = attemptRow?.locked_until ?? r.locked_until ?? null;
    const lockedUntil = rawLockedUntil && rawLockedUntil > now ? rawLockedUntil : null;
    const isActive = r.is_active === 1 && r.status !== 'disabled';

    return {
      id: r.id,
      name: r.name,
      email: r.email,
      status: isActive ? 'active' : 'disabled',
      isActive,
      canChangeOwnPassword: r.can_change_own_password === 1,
      permissionsVersion: Number(r.permissions_version || 1),
      permissions: parsedPerms,
      lockedUntil,
      failedAttempts: attemptRow?.failed_count ?? Number(r.failed_attempts || 0),
      lastLoginAt: r.last_login_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public getAll(): SubUser[] {
    const rows = sqlite
      .prepare(
        'SELECT id, name, email, status, is_active, can_change_own_password, permissions_version, permissions_json, failed_attempts, locked_until, last_login_at, created_at, updated_at FROM users ORDER BY created_at DESC'
      )
      .all() as any[];
    return rows.map((r) => this.mapRow(r));
  }

  public getById(id: string): SubUser | undefined {
    const r = sqlite
      .prepare(
        'SELECT id, name, email, status, is_active, can_change_own_password, permissions_version, permissions_json, failed_attempts, locked_until, last_login_at, created_at, updated_at FROM users WHERE id = ?'
      )
      .get(id) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public getByEmailIgnoreCase(email: string): SubUser | undefined {
    const clean = email.trim();
    if (!clean) return undefined;
    const r = sqlite
      .prepare(
        'SELECT id, name, email, status, is_active, can_change_own_password, permissions_version, permissions_json, failed_attempts, locked_until, last_login_at, created_at, updated_at FROM users WHERE LOWER(TRIM(email)) = LOWER(?)'
      )
      .get(clean) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public create(input: {
    name: string;
    email: string;
    password: string;
    isActive?: boolean;
    canChangeOwnPassword?: boolean;
    permissions?: any;
  }): SubUser {
    const cleanName = input.name.trim();
    const cleanEmail = input.email.trim();
    const cleanPassword = input.password.trim();

    if (!cleanName) throw new UserValidationError('Full name is required.');
    if (!cleanEmail || !cleanEmail.includes('@')) throw new UserValidationError('A valid email is required.');
    if (cleanPassword.length < 8) {
      throw new UserValidationError('Password must be at least 8 characters long.');
    }

    const existing = this.getByEmailIgnoreCase(cleanEmail);
    if (existing) {
      throw new UserConflictError(`A user with email "${existing.email}" already exists.`);
    }

    const id = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    const passwordHash = hashSecretScrypt(cleanPassword);
    const normalizedPerms = enforcePermissionDependencies(normalizePermissions(input.permissions));

    const isActive = input.isActive !== false;
    sqlite
      .prepare(`
        INSERT INTO users (id, name, email, password_hash, status, is_active, can_change_own_password, permissions_version, permissions_json, failed_attempts, locked_until, last_login_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, NULL, NULL, ?, ?)
      `)
      .run(
        id,
        cleanName,
        cleanEmail,
        passwordHash,
        isActive ? 'active' : 'disabled',
        isActive ? 1 : 0,
        input.canChangeOwnPassword === true ? 1 : 0,
        JSON.stringify(normalizedPerms),
        now,
        now
      );

    return this.getById(id)!;
  }

  public update(
    id: string,
    updates: {
      name?: string;
      email?: string;
      status?: 'active' | 'disabled';
      isActive?: boolean;
      canChangeOwnPassword?: boolean;
      permissions?: any;
    },
    superAdminEmail?: string | null
  ): SubUser {
    const current = this.getById(id);
    if (!current) throw new UserNotFoundError('User not found.');

    const nextName = updates.name !== undefined ? updates.name.trim() : current.name;
    const nextEmail = updates.email !== undefined ? updates.email.trim() : current.email;
    if (!nextName) throw new UserValidationError('Full name cannot be empty.');
    if (!nextEmail || !nextEmail.includes('@')) throw new UserValidationError('A valid email is required.');

    if (superAdminEmail && normalizeEmail(nextEmail) === normalizeEmail(superAdminEmail)) {
      throw new UserConflictError('Email conflicts with the Super Admin account.');
    }

    const dup = sqlite
      .prepare('SELECT id FROM users WHERE LOWER(TRIM(email)) = LOWER(?) AND id != ?')
      .get(nextEmail, id) as { id: string } | undefined;
    if (dup) {
      throw new UserConflictError(`Another user already uses "${nextEmail}".`);
    }

    const nextActive =
      updates.status !== undefined
        ? updates.status === 'active'
        : updates.isActive !== undefined
        ? Boolean(updates.isActive)
        : current.isActive;
    const nextStatus = nextActive ? 'active' : 'disabled';
    const nextSelfPwd =
      updates.canChangeOwnPassword !== undefined
        ? Boolean(updates.canChangeOwnPassword)
        : current.canChangeOwnPassword;
    const nextPerms =
      updates.permissions !== undefined
        ? enforcePermissionDependencies(normalizePermissions(updates.permissions))
        : current.permissions;
    const nextPermsVersion =
      updates.permissions !== undefined ? current.permissionsVersion + 1 : current.permissionsVersion;
    const now = new Date().toISOString();

    sqlite
      .prepare(`
        UPDATE users
        SET name = ?, email = ?, status = ?, is_active = ?, can_change_own_password = ?, permissions_version = ?, permissions_json = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        nextName,
        nextEmail,
        nextStatus,
        nextActive ? 1 : 0,
        nextSelfPwd ? 1 : 0,
        nextPermsVersion,
        JSON.stringify(nextPerms),
        now,
        id
      );

    return this.getById(id)!;
  }

  public updatePassword(id: string, newPassword: string): SubUser {
    const current = this.getById(id);
    if (!current) throw new UserNotFoundError('User not found.');
    const clean = newPassword.trim();
    if (clean.length < 8) {
      throw new UserValidationError('Password must be at least 8 characters long.');
    }

    const passwordHash = hashSecretScrypt(clean);
    const now = new Date().toISOString();
    sqlite.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, now, id);
    this.clearLoginFailures(getAttemptKeyForEmail(current.email));
    return this.getById(id)!;
  }

  public verifyPassword(id: string, candidatePassword: string): boolean {
    const r = sqlite.prepare('SELECT password_hash FROM users WHERE id = ?').get(id) as
      | { password_hash: string }
      | undefined;
    if (!r?.password_hash) return false;
    return verifySecretScrypt(candidatePassword.trim(), r.password_hash);
  }

  public verifyLogin(email: string, password: string): SubUser | null {
    const r = sqlite
      .prepare(
        'SELECT id, name, email, password_hash, status, is_active, can_change_own_password, permissions_version, permissions_json, failed_attempts, locked_until, last_login_at, created_at, updated_at FROM users WHERE LOWER(TRIM(email)) = LOWER(?)'
      )
      .get(email.trim()) as any;
    if (!r || r.is_active !== 1 || r.status === 'disabled') return null;
    if (!verifySecretScrypt(password.trim(), r.password_hash)) return null;
    return this.mapRow(r);
  }

  public recordLastLogin(id: string): void {
    const now = new Date().toISOString();
    sqlite
      .prepare('UPDATE users SET last_login_at = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .run(now, now, id);
  }

  public delete(id: string): boolean {
    const user = this.getById(id);
    const res = sqlite.prepare('DELETE FROM users WHERE id = ?').run(id);
    if (res.changes > 0 && user) {
      this.clearLoginFailures(getAttemptKeyForEmail(user.email));
      return true;
    }
    return false;
  }

  // ─── Persistent 5-Attempt 15-Minute Lockout Tracking ────────────────────────
  public checkLockout(attemptKey: string): { locked: boolean; retryAfterSeconds: number } {
    const row = sqlite
      .prepare('SELECT failed_count, locked_until FROM login_attempts WHERE attempt_key = ?')
      .get(attemptKey) as { failed_count: number; locked_until: number | null } | undefined;
    if (!row || !row.locked_until) return { locked: false, retryAfterSeconds: 0 };

    const now = Date.now();
    if (row.locked_until > now) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((row.locked_until - now) / 1000)),
      };
    }

    // Lock expired -> reset counter
    this.clearLoginFailures(attemptKey);
    return { locked: false, retryAfterSeconds: 0 };
  }

  public recordLoginFailure(attemptKey: string): {
    failedCount: number;
    locked: boolean;
    retryAfterSeconds: number;
  } {
    const now = Date.now();
    const row = sqlite
      .prepare('SELECT failed_count, locked_until FROM login_attempts WHERE attempt_key = ?')
      .get(attemptKey) as { failed_count: number; locked_until: number | null } | undefined;

    let currentCount = row?.failed_count || 0;
    if (row?.locked_until && row.locked_until <= now) {
      currentCount = 0;
    }

    const nextCount = currentCount + 1;
    const lockedUntil = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? now + LOGIN_LOCKOUT_MS : null;

    sqlite
      .prepare(`
        INSERT INTO login_attempts (attempt_key, failed_count, locked_until, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(attempt_key) DO UPDATE SET
          failed_count = excluded.failed_count,
          locked_until = excluded.locked_until,
          updated_at = excluded.updated_at
      `)
      .run(attemptKey, nextCount, lockedUntil, now);

    if (attemptKey.startsWith('email:')) {
      const emailPart = attemptKey.slice('email:'.length);
      sqlite
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE LOWER(TRIM(email)) = LOWER(?)')
        .run(nextCount, lockedUntil, emailPart);
    }

    return {
      failedCount: nextCount,
      locked: lockedUntil !== null,
      retryAfterSeconds: lockedUntil ? Math.ceil(LOGIN_LOCKOUT_MS / 1000) : 0,
    };
  }

  public clearLoginFailures(attemptKey: string): void {
    sqlite.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(attemptKey);
    if (attemptKey.startsWith('email:')) {
      const emailPart = attemptKey.slice('email:'.length);
      sqlite
        .prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE LOWER(TRIM(email)) = LOWER(?)')
        .run(emailPart);
    }
  }
}

export const userRepo = new UserRepository();
