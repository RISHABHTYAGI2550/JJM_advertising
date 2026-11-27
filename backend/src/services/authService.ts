import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { sqlite } from '../db/sqlite';
import { settingsRepo, verifySecretScrypt } from '../db/repositories/settingsRepository';
import { userRepo } from '../db/repositories/userRepository';
import { AuthPrincipal, UserRole } from '../types';
import { createSuperAdminPrincipal } from './permissions';
import { requestContext } from '../utils/requestContext';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthPrincipal;
      authToken?: string;
    }
  }
}

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedSession {
  userId: string;
  role: UserRole;
  createdAt: number;
}

const activeSessions = new Map<string, CachedSession>();

const safeEqual = (a: string, b: string): boolean => {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

export function getActiveSuperAdminEmail(): string | null {
  const stored = settingsRepo.getStoredCredentialHashes();
  return stored.email || process.env.ADMIN_EMAIL?.trim() || null;
}

export function isSuperAdminEmail(email: string): boolean {
  const saEmail = getActiveSuperAdminEmail();
  if (!saEmail || !email.trim()) return false;
  return saEmail.trim().toLowerCase() === email.trim().toLowerCase();
}

export function verifySuperAdminPasswordOnly(password: string): {
  configured: boolean;
  valid: boolean;
  email: string | null;
} {
  const stored = settingsRepo.getStoredCredentialHashes();
  if (stored.passwordHash && stored.pinHash) {
    const email = stored.email || process.env.ADMIN_EMAIL?.trim() || null;
    return {
      configured: Boolean(email),
      valid: verifySecretScrypt(password, stored.passwordHash),
      email,
    };
  }
  const envEmail = process.env.ADMIN_EMAIL?.trim() || null;
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envPin = process.env.ADMIN_PIN?.trim();
  if (!envEmail || !envPass || !envPin) {
    return { configured: false, valid: false, email: null };
  }
  return {
    configured: true,
    valid: safeEqual(password, envPass),
    email: envEmail,
  };
}

export function verifyCurrentPasswordAndPin(
  password: string,
  pin: string
): { configured: boolean; valid: boolean; email: string | null } {
  const stored = settingsRepo.getStoredCredentialHashes();
  if (stored.passwordHash && stored.pinHash) {
    const email = stored.email || process.env.ADMIN_EMAIL?.trim() || null;
    const ok = verifySecretScrypt(password, stored.passwordHash) && verifySecretScrypt(pin, stored.pinHash);
    return { configured: Boolean(email), valid: ok, email };
  }

  const envEmail = process.env.ADMIN_EMAIL?.trim() || null;
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envPin = process.env.ADMIN_PIN?.trim();
  if (!envEmail || !envPass || !envPin) {
    return { configured: false, valid: false, email: null };
  }
  const ok = safeEqual(password, envPass) && safeEqual(pin, envPin);
  return { configured: true, valid: ok, email: envEmail };
}

export function createSession(userId: string, role: UserRole): string {
  const token = `ADM-${crypto.randomBytes(32).toString('hex')}`;
  const now = Date.now();
  activeSessions.set(token, { userId, role, createdAt: now });
  try {
    sqlite
      .prepare('INSERT OR REPLACE INTO admin_sessions (token, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(token, userId, role, now);
  } catch (err: any) {
    console.warn(`[Auth] Failed to persist session to SQLite: ${err.message}`);
  }
  return token;
}

export function createAdminSession(): string {
  return createSession('SUPER_ADMIN', 'super_admin');
}

export function deleteSession(token: string): void {
  if (!token) return;
  activeSessions.delete(token);
  try {
    sqlite.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
  } catch {}
}

export function invalidateUserSessions(userId: string): number {
  let removed = 0;
  for (const [token, sess] of activeSessions.entries()) {
    if (sess.userId === userId) {
      activeSessions.delete(token);
      removed++;
    }
  }
  try {
    const res = sqlite.prepare('DELETE FROM admin_sessions WHERE user_id = ?').run(userId);
    removed = Math.max(removed, res.changes);
  } catch {}
  return removed;
}

export function invalidateOtherAdminSessions(keepToken: string, userId = 'SUPER_ADMIN'): number {
  let removed = 0;
  for (const [token, sess] of activeSessions.entries()) {
    if (token !== keepToken && sess.userId === userId) {
      activeSessions.delete(token);
      removed++;
    }
  }
  try {
    const res = sqlite
      .prepare('DELETE FROM admin_sessions WHERE token != ? AND user_id = ?')
      .run(keepToken || '', userId);
    removed = Math.max(removed, res.changes);
  } catch {}
  return removed;
}

export function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const customHeader = req.headers['x-admin-token'];
  return typeof customHeader === 'string' ? customHeader.trim() : '';
}

export function resolvePrincipalForToken(token: string): AuthPrincipal | null {
  if (!token) return null;
  const now = Date.now();
  let sess = activeSessions.get(token);

  if (sess) {
    if (now - sess.createdAt >= SESSION_TTL_MS) {
      deleteSession(token);
      return null;
    }
  } else {
    try {
      const row = sqlite
        .prepare('SELECT token, user_id, role, created_at FROM admin_sessions WHERE token = ?')
        .get(token) as { token: string; user_id?: string; role?: string; created_at: number } | undefined;
      if (!row) return null;
      if (now - row.created_at >= SESSION_TTL_MS) {
        deleteSession(token);
        return null;
      }
      sess = {
        userId: row.user_id || 'SUPER_ADMIN',
        role: row.role === 'sub_user' ? 'sub_user' : 'super_admin',
        createdAt: row.created_at,
      };
      activeSessions.set(token, sess);
    } catch {
      return null;
    }
  }

  if (sess.role === 'super_admin' || sess.userId === 'SUPER_ADMIN') {
    return createSuperAdminPrincipal(getActiveSuperAdminEmail() || 'Super Admin');
  }

  const subUser = userRepo.getById(sess.userId);
  if (!subUser || !subUser.isActive) {
    deleteSession(token);
    return null;
  }

  return {
    userId: subUser.id,
    email: subUser.email,
    name: subUser.name,
    role: 'sub_user',
    isSuperAdmin: false,
    canChangeOwnPassword: subUser.canChangeOwnPassword,
    permissions: subUser.permissions,
  };
}

export const requireAdminAuth = (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'OPTIONS') {
    return next();
  }
  const token = extractBearerToken(req);
  const principal = resolvePrincipalForToken(token);
  if (!principal) {
    return res.status(401).json({ success: false, message: 'Unauthorized. Admin session required.' });
  }
  req.authUser = principal;
  req.authToken = token;
  return requestContext.run({ user: principal }, () => next());
};

export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (!req.authUser?.isSuperAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. Super Admin access required.',
    });
  }
  return next();
};

export function authorize(
  check: (principal: AuthPrincipal, req: Request) => boolean,
  message = 'You do not have permission to perform this action.'
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Unauthorized.' });
    }
    if (user.isSuperAdmin || check(user, req)) {
      return next();
    }
    return res.status(403).json({ success: false, message });
  };
}

export function clearInMemorySessionsForTests(): void {
  activeSessions.clear();
}
