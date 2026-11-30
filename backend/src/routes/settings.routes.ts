import { Router, Request, Response } from 'express';
import { sqlite } from '../db/sqlite';
import { settingsRepo, validateAppSettings } from '../db/repositories/settingsRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import { canViewScreens } from '../services/permissions';
import {
  authorize,
  getActiveSuperAdminEmail,
  invalidateOtherAdminSessions,
  requireSuperAdmin,
  verifyCurrentPasswordAndPin,
} from '../services/authService';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';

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
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
  }
  return screens.length;
}

// GET current application settings
router.get(
  '/',
  authorize(
    (p) =>
      p.permissions.tabs.settings ||
      p.permissions.tabs.emergency ||
      p.permissions.tabs.media ||
      p.permissions.tabs.campaigns ||
      p.permissions.tabs.liveFeeds,
    'You do not have permission to view settings.'
  ),
  (req: Request, res: Response) => {
    const settings = settingsRepo.getSettings();
    const user = req.authUser!;
    if (!user.isSuperAdmin) {
      return res.json({
        success: true,
        settings,
      });
    }
    const stored = settingsRepo.getStoredCredentialHashes();
    return res.json({
      success: true,
      settings,
      security: {
        credentialSource: stored.passwordHash && stored.pinHash ? 'database' : 'environment',
        adminEmail: getActiveSuperAdminEmail(),
      },
    });
  }
);

const ALLOWED_SETTINGS_KEYS = new Set([
  'hospitalName',
  'hospitalBranch',
  'supportPhone',
  'timezone',
  'defaultAdDuration',
  'heartbeatIntervalSeconds',
  'staleThresholdSeconds',
  'nightlyRestartEnabled',
  'nightlyRestartTime',
  'kioskLock',
  'emergencySoundEnabled',
]);

// PUT update application settings (each section strictly gated)
router.put(
  '/',
  authorize((p) => p.permissions.tabs.settings, 'You do not have permission to update settings.'),
  (req: Request, res: Response) => {
    const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownKeys = Object.keys(rawBody).filter((k) => !ALLOWED_SETTINGS_KEYS.has(k));
    if (unknownKeys.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed settings field(s): ${unknownKeys.join(', ')}`,
      });
    }

    const check = validateAppSettings(rawBody);
    if (!check.valid || !check.sanitized) {
      return res.status(400).json({ success: false, message: check.error || 'Invalid settings payload.' });
    }

    const user = req.authUser!;
    if (!user.isSuperAdmin) {
      const s = check.sanitized;
      const current = settingsRepo.getSettings();
      const sActions = user.permissions.actions.settings;
      const st = user.permissions.innerTabs.settings;

      if (s.defaultAdDuration !== undefined && s.defaultAdDuration !== current.defaultAdDuration) {
        if (!st.general || !sActions.editGeneral) {
          return res.status(403).json({ success: false, message: 'No permission to change general ad duration.' });
        }
      }
      if (
        (s.hospitalName !== undefined && s.hospitalName !== current.hospitalName) ||
        (s.hospitalBranch !== undefined && s.hospitalBranch !== current.hospitalBranch) ||
        (s.supportPhone !== undefined && s.supportPhone !== current.supportPhone)
      ) {
        if (!st.hospital || !sActions.editHospitalInfo) {
          return res.status(403).json({
            success: false,
            message: 'Hospital-wide branding permission required to change hospital information.',
          });
        }
      }
      if (
        (s.heartbeatIntervalSeconds !== undefined && s.heartbeatIntervalSeconds !== current.heartbeatIntervalSeconds) ||
        (s.nightlyRestartEnabled !== undefined && s.nightlyRestartEnabled !== current.nightlyRestartEnabled) ||
        (s.nightlyRestartTime !== undefined && s.nightlyRestartTime !== current.nightlyRestartTime) ||
        (s.kioskLock !== undefined && s.kioskLock !== current.kioskLock)
      ) {
        if (!st.tv || !sActions.editTvPolicy) {
          return res.status(403).json({
            success: false,
            message: 'Hospital-wide TV policy permission required to change player policies.',
          });
        }
      }
      if (s.staleThresholdSeconds !== undefined && s.staleThresholdSeconds !== current.staleThresholdSeconds) {
        if (!st.queue || !sActions.editQueueThreshold) {
          return res.status(403).json({
            success: false,
            message: 'No permission to update default stale queue threshold.',
          });
        }
      }
      if (s.emergencySoundEnabled !== undefined && s.emergencySoundEnabled !== current.emergencySoundEnabled) {
        if (!st.notifications || !sActions.editNotifications) {
          return res.status(403).json({
            success: false,
            message: 'Hospital-wide notification permission required to change alert sound settings.',
          });
        }
      }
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
  }
);

// POST apply stale queue threshold to all existing screens (hospital-wide action)
router.post(
  '/apply-stale-threshold',
  authorize(
    (p) =>
      p.permissions.tabs.settings &&
      p.permissions.innerTabs.settings.queue &&
      p.permissions.actions.settings.applyStaleThresholdToAll,
    'Hospital-wide permission required to apply stale threshold across all TVs.'
  ),
  (req: Request, res: Response) => {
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
  }
);

// POST change Super Admin password and PIN (strictly Super-Admin-only)
router.post('/change-credentials', requireSuperAdmin, (req: Request, res: Response) => {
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
  const invalidatedCount = invalidateOtherAdminSessions(currentToken, 'SUPER_ADMIN');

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
