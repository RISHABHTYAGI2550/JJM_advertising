import { Router, Request, Response } from 'express';
import { sqlite } from '../db/sqlite';
import { settingsRepo, validateAppSettings } from '../db/repositories/settingsRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import {
  getActiveAdminEmail,
  invalidateOtherAdminSessions,
  io,
  verifyCurrentPasswordAndPin,
} from '../server';

const router = Router();

function pushConfigToAllScreens(): number {
  const screens = screenRepo.getAll();
  screenRepo.incrementAllTargetConfigVersions();
  if (io) {
    for (const s of screens) {
      try {
        const config = resolverService.resolveScreenConfig(s.id);
        io.to(`screen:${s.id}`).emit('config:update', {
          config,
          targetConfigVersion: config.configVersion,
        });
      } catch (_) {}
    }
    io.emit('screens:changed');
  }
  return screens.length;
}

// GET current application settings (admin only)
router.get('/', (req: Request, res: Response) => {
  const settings = settingsRepo.getSettings();
  const stored = settingsRepo.getStoredCredentialHashes();
  return res.json({
    success: true,
    settings,
    security: {
      credentialSource: stored.passwordHash && stored.pinHash ? 'database' : 'environment',
      adminEmail: getActiveAdminEmail(),
    },
  });
});

// PUT update application settings (admin only)
router.put('/', (req: Request, res: Response) => {
  const check = validateAppSettings(req.body || {});
  if (!check.valid || !check.sanitized) {
    return res.status(400).json({ success: false, message: check.error || 'Invalid settings payload.' });
  }

  const updated = settingsRepo.updateSettings(check.sanitized);
  const pushedCount = pushConfigToAllScreens();

  const changedKeys = Object.keys(check.sanitized).filter((k) => k !== 'timezone');
  auditRepo.log(
    'UPDATE_SETTINGS',
    'Settings',
    'APP_SETTINGS',
    `Updated settings (${changedKeys.join(', ')}) and pushed config to ${pushedCount} screen(s)`
  );

  return res.json({
    success: true,
    settings: updated,
    pushedScreens: pushedCount,
  });
});

// POST apply stale queue threshold to all existing screens (explicit admin confirmation action)
router.post('/apply-stale-threshold', (req: Request, res: Response) => {
  const rawThreshold = req.body?.staleThresholdSeconds ?? settingsRepo.getSettings().staleThresholdSeconds;
  const check = validateAppSettings({ staleThresholdSeconds: rawThreshold });
  if (!check.valid || check.sanitized?.staleThresholdSeconds === undefined) {
    return res.status(400).json({ success: false, message: check.error || 'Invalid stale threshold.' });
  }

  const threshold = check.sanitized.staleThresholdSeconds;
  settingsRepo.updateSettings({ staleThresholdSeconds: threshold });
  sqlite.prepare('UPDATE screens SET stale_threshold_seconds = ?').run(threshold);
  const pushedCount = pushConfigToAllScreens();

  auditRepo.log(
    'APPLY_STALE_THRESHOLD_ALL',
    'Settings',
    'APP_SETTINGS',
    `Applied stale queue threshold (${threshold}s) to ${pushedCount} screen(s)`
  );

  return res.json({
    success: true,
    staleThresholdSeconds: threshold,
    updatedScreens: pushedCount,
  });
});

// POST change admin password and PIN (requires current password & PIN, invalidates other sessions)
router.post('/change-credentials', (req: Request, res: Response) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
  const currentPin = req.body?.currentPin !== undefined && req.body?.currentPin !== null ? String(req.body.currentPin).trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
  const newPin = req.body?.newPin !== undefined && req.body?.newPin !== null ? String(req.body.newPin).trim() : '';

  if (!currentPassword || !currentPin || !newPassword || !newPin) {
    return res.status(400).json({
      success: false,
      message: 'Current password, current PIN, new password, and new PIN are all required.',
    });
  }

  if (newPassword.length < 8) {
    return res.status(400).json({
      success: false,
      message: 'New password must be at least 8 characters long.',
    });
  }

  if (!/^\d{6}$/.test(newPin)) {
    return res.status(400).json({
      success: false,
      message: 'New security PIN must be exactly 6 digits.',
    });
  }

  const verification = verifyCurrentPasswordAndPin(currentPassword, currentPin);
  if (!verification.configured) {
    return res.status(503).json({
      success: false,
      message: 'Admin authentication is not configured on the server.',
    });
  }
  if (!verification.valid || !verification.email) {
    return res.status(401).json({
      success: false,
      message: 'Current password or current PIN is incorrect.',
    });
  }

  settingsRepo.saveCredentialHashes(verification.email, newPassword, newPin);

  const authHeader = req.headers.authorization;
  const currentToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : (req.headers['x-admin-token'] as string);
  const invalidatedCount = invalidateOtherAdminSessions(currentToken);

  auditRepo.log(
    'CHANGE_ADMIN_CREDENTIALS',
    'Security',
    'ADMIN_AUTH',
    `Admin password and PIN updated (invalidated ${invalidatedCount} other active session(s))`
  );

  return res.json({
    success: true,
    message: 'Password and PIN updated. All other sessions have been signed out.',
    invalidatedSessions: invalidatedCount,
  });
});

export default router;
