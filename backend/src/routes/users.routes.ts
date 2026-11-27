import { Router, Request, Response } from 'express';
import {
  UserConflictError,
  UserNotFoundError,
  UserValidationError,
  getAttemptKeyForEmail,
  normalizeEmail,
  userRepo,
} from '../db/repositories/userRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import {
  getActiveSuperAdminEmail,
  invalidateUserSessions,
  requireSuperAdmin,
} from '../services/authService';
import { summarizePermissionsDiff } from '../services/permissions';
import {
  disconnectUserSockets,
  emitAdminEvent,
  notifyUserPermissionsUpdated,
} from '../services/socketPermissions';

const router = Router();

// Strictly Super-Admin-only — never grantable to sub-users
router.use(requireSuperAdmin);

const handleUserError = (res: Response, err: any, fallback: string) => {
  if (err instanceof UserValidationError) {
    return res.status(400).json({ success: false, message: err.message });
  }
  if (err instanceof UserConflictError) {
    return res.status(409).json({ success: false, message: err.message });
  }
  if (err instanceof UserNotFoundError) {
    return res.status(404).json({ success: false, message: err.message });
  }
  if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.message?.includes('UNIQUE constraint failed')) {
    return res.status(409).json({ success: false, message: 'A user with that email already exists.' });
  }
  return res.status(500).json({ success: false, message: err?.message || fallback });
};

router.get('/', (_req: Request, res: Response) => {
  const users = userRepo.getAll();
  return res.json({
    success: true,
    users,
    superAdminEmail: getActiveSuperAdminEmail(),
  });
});

router.post('/', (req: Request, res: Response) => {
  const { name, email, password, isActive, canChangeOwnPassword, permissions } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  const saEmail = getActiveSuperAdminEmail();

  if (saEmail && cleanEmail && normalizeEmail(cleanEmail) === normalizeEmail(saEmail)) {
    return res.status(409).json({
      success: false,
      message: 'Cannot create a sub-user with the Super Admin email.',
    });
  }

  try {
    const user = userRepo.create({
      name: typeof name === 'string' ? name : '',
      email: cleanEmail,
      password: typeof password === 'string' ? password : '',
      isActive: isActive !== false,
      canChangeOwnPassword: Boolean(canChangeOwnPassword),
      permissions,
    });

    auditRepo.log('CREATE_SUB_USER', 'User', user.id, `Created sub-user ${user.name} (${user.email})`);
    emitAdminEvent('users:changed', undefined, (p) => p.isSuperAdmin);
    return res.status(201).json({ success: true, user });
  } catch (err: any) {
    return handleUserError(res, err, 'Failed to create user.');
  }
});

router.patch('/:id', (req: Request, res: Response) => {
  const { name, email, isActive, canChangeOwnPassword, permissions } = req.body || {};
  const existingUser = userRepo.getById(req.params.id);
  if (!existingUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  try {
    const user = userRepo.update(
      req.params.id,
      {
        name: typeof name === 'string' ? name : undefined,
        email: typeof email === 'string' ? email : undefined,
        isActive: isActive !== undefined ? Boolean(isActive) : undefined,
        canChangeOwnPassword:
          canChangeOwnPassword !== undefined ? Boolean(canChangeOwnPassword) : undefined,
        permissions,
      },
      getActiveSuperAdminEmail()
    );

    if (!user.isActive) {
      invalidateUserSessions(user.id);
      disconnectUserSockets(user.id);
    } else {
      notifyUserPermissionsUpdated(user.id);
    }

    if (permissions !== undefined) {
      const diff = summarizePermissionsDiff(existingUser.permissions, user.permissions);
      auditRepo.log(
        'UPDATE_SUB_USER_PERMISSIONS',
        'User',
        user.id,
        `Updated permissions for ${user.name} (${user.email}): ${diff}`
      );
    }

    if (
      name !== undefined ||
      email !== undefined ||
      isActive !== undefined ||
      canChangeOwnPassword !== undefined
    ) {
      auditRepo.log(
        'UPDATE_SUB_USER',
        'User',
        user.id,
        `Updated sub-user ${user.name} (${user.email}) — active=${user.isActive}, selfPwd=${user.canChangeOwnPassword}`
      );
    }

    emitAdminEvent('users:changed', undefined, (p) => p.isSuperAdmin);
    return res.json({ success: true, user });
  } catch (err: any) {
    return handleUserError(res, err, 'Failed to update user.');
  }
});

router.post('/:id/reset-password', (req: Request, res: Response) => {
  const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  try {
    const user = userRepo.updatePassword(req.params.id, newPassword);
    const invalidatedCount = invalidateUserSessions(user.id);
    disconnectUserSockets(user.id);

    auditRepo.log(
      'RESET_SUB_USER_PASSWORD',
      'User',
      user.id,
      `Super Admin reset password for ${user.email} (revoked ${invalidatedCount} active session(s))`
    );
    emitAdminEvent('users:changed', undefined, (p) => p.isSuperAdmin);
    return res.json({
      success: true,
      user,
      message: `Password reset for ${user.email}. Active sessions were signed out.`,
    });
  } catch (err: any) {
    return handleUserError(res, err, 'Failed to reset user password.');
  }
});

router.post('/:id/unlock', (req: Request, res: Response) => {
  const existing = userRepo.getById(req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }
  userRepo.clearLoginFailures(getAttemptKeyForEmail(existing.email));
  const updated = userRepo.getById(req.params.id)!;

  auditRepo.log('UNLOCK_SUB_USER', 'User', existing.id, `Cleared login lockout for ${existing.email}`);
  emitAdminEvent('users:changed', undefined, (p) => p.isSuperAdmin);
  return res.json({ success: true, user: updated });
});

router.delete('/:id', (req: Request, res: Response) => {
  const existing = userRepo.getById(req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  invalidateUserSessions(existing.id);
  disconnectUserSockets(existing.id);
  userRepo.delete(existing.id);

  auditRepo.log('DELETE_SUB_USER', 'User', existing.id, `Deleted sub-user ${existing.name} (${existing.email})`);
  emitAdminEvent('users:changed', undefined, (p) => p.isSuperAdmin);
  return res.json({ success: true, message: 'User deleted successfully.' });
});

export default router;
