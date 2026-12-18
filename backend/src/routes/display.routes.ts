import { Router, Request, Response } from 'express';
import { screenRepo } from '../db/repositories/screenRepository';
import { commandRepo } from '../db/repositories/commandRepository';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { tvLogRepo, CreateTvLogInput } from '../db/repositories/tvLogRepository';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { resolverService } from '../services/resolverService';
import { healthMonitor } from '../services/healthMonitor';
import { settingsRepo } from '../db/repositories/settingsRepository';
import { canAccessScreenSocketTelemetry } from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { ReconciliationResponse } from '../types';

const router = Router();

// Public non-secret settings for TV pairing and display players
router.get('/settings', (req: Request, res: Response) => {
  const settings = settingsRepo.getSettings();
  return res.json({ success: true, settings });
});

// Resolved display configuration for a screen
router.get('/:screenId/config', (req: Request, res: Response) => {
  try {
    const config = resolverService.resolveScreenConfig(req.params.screenId);
    return res.json({ success: true, config });
  } catch (err: any) {
    return res.status(404).json({ success: false, message: err.message });
  }
});

/**
 * Authoritative REST State Reconciliation Endpoint
 * Called by TV on:
 * - Boot
 * - Socket Reconnection
 * - Network Recovery
 * - Backend Restart
 */
router.post('/:screenId/reconcile', (req: Request, res: Response) => {
  const { screenId } = req.params;
  const { appliedConfigVersion, mediaManifestVersion, playerVersion } = req.body;

  const screen = screenRepo.getById(screenId);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not registered' });
  }

  // Update screen last sync and applied versions
  const now = new Date().toISOString();
  screenRepo.update(screen.id, {
    connectionStatus: 'online',
    lastSyncAt: now,
    lastHeartbeat: now,
    lastHeartbeatAt: now,
    appliedConfigVersion: appliedConfigVersion !== undefined ? Number(appliedConfigVersion) : screen.appliedConfigVersion,
    mediaManifestVersion: mediaManifestVersion !== undefined ? Number(mediaManifestVersion) : screen.mediaManifestVersion,
    playerVersion: playerVersion || screen.playerVersion,
  });

  const config = resolverService.resolveScreenConfig(screen.id);
  const activeEmergency = emergencyRepo.getActive(screen.id, screen.departmentId);
  const pendingCommands = commandRepo.getPendingForScreen(screen.id);

  const response: ReconciliationResponse = {
    success: true,
    screenId: screen.id,
    configVersion: screen.targetConfigVersion,
    mediaManifestVersion: mediaRepo.getManifestVersion(),
    config,
    activeEmergency,
    pendingCommands,
    timestamp: now,
  };

  return res.json(response);
});

// TV Heartbeat endpoint with rich multi-dimensional diagnostics
router.post('/:screenId/heartbeat', (req: Request, res: Response) => {
  const { screenId } = req.params;
  const {
    currentContent,
    doctorStatus,
    playerVersion,
    appliedConfigVersion,
    mediaManifestVersion,
    queueConnected,
    queueLastUpdateAt,
    hasMediaError,
    deviceMetadata,
    actualVolume,
    actualMuted,
    isVolumeFixed,
    ttsHindiAvailable,
    ttsEnglishAvailable,
  } = req.body;

  const screen = screenRepo.getById(screenId);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not registered' });
  }

  // Evaluate multi-dimensional health
  const healthStatus = healthMonitor.evaluateScreenHealth(screen, {
    queueConnected,
    queueLastUpdateAt,
    mediaManifestVersion,
    hasMediaError,
  });

  const mergedMetadata = {
    ...(typeof screen.deviceMetadata === 'string'
      ? JSON.parse(screen.deviceMetadata || '{}')
      : screen.deviceMetadata || {}),
    ...(deviceMetadata || {}),
    ...(doctorStatus ? { doctorStatus } : {}),
  };

  const updatedScreen = screenRepo.recordHeartbeat(screenId, {
    appliedConfigVersion: appliedConfigVersion !== undefined ? Number(appliedConfigVersion) : undefined,
    mediaManifestVersion: mediaManifestVersion !== undefined ? Number(mediaManifestVersion) : undefined,
    currentContent: currentContent || 'queue',
    playerVersion: playerVersion || '1.0.0',
    healthStatus,
    deviceMetadata: mergedMetadata,
    actualVolume: actualVolume !== undefined && actualVolume !== null ? Number(actualVolume) : undefined,
    actualMuted: actualMuted !== undefined && actualMuted !== null ? Boolean(actualMuted) : undefined,
    isVolumeFixed: isVolumeFixed !== undefined ? Boolean(isVolumeFixed) : undefined,
    ttsHindiAvailable: ttsHindiAvailable !== undefined ? Boolean(ttsHindiAvailable) : undefined,
    ttsEnglishAvailable: ttsEnglishAvailable !== undefined ? Boolean(ttsEnglishAvailable) : undefined,
  });

  emitAdminEvent(
    'screen:heartbeat_received',
    {
      screenId: screen.id,
      status: 'online',
      healthStatus,
      appliedConfigVersion: updatedScreen?.appliedConfigVersion,
      targetConfigVersion: updatedScreen?.targetConfigVersion,
      currentContent,
      doctorStatus,
      actualVolume: updatedScreen?.actualVolume,
      actualMuted: updatedScreen?.actualMuted,
      isVolumeFixed: updatedScreen?.isVolumeFixed,
      ttsHindiAvailable: updatedScreen?.ttsHindiAvailable,
      ttsEnglishAvailable: updatedScreen?.ttsEnglishAvailable,
    },
    (p) => canAccessScreenSocketTelemetry(p, screen.id, screen.departmentId)
  );

  return res.json({
    success: true,
    targetConfigVersion: screen.targetConfigVersion,
    appliedConfigVersion: updatedScreen?.appliedConfigVersion,
    healthStatus,
    timestamp: new Date().toISOString(),
  });
});

// Device TV Audit Logs ingestion (crash, sleep/wake, boot, close, campaign playback, media/webview errors)
router.post('/:screenId/logs', (req: Request, res: Response) => {
  const { screenId } = req.params;
  const screen = screenRepo.getById(screenId);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not registered' });
  }

  const providedToken =
    typeof req.body?.deviceToken === 'string'
      ? req.body.deviceToken.trim()
      : typeof req.headers['x-device-token'] === 'string'
        ? req.headers['x-device-token'].trim()
        : '';

  if (providedToken && screen.deviceToken && providedToken !== screen.deviceToken) {
    return res.status(401).json({ success: false, message: 'Invalid device token for screen log submission' });
  }

  const rawEntries: any[] = Array.isArray(req.body?.logs)
    ? req.body.logs.slice(0, 50)
    : req.body && typeof req.body === 'object'
      ? [req.body]
      : [];

  const validInputs: CreateTvLogInput[] = rawEntries
    .filter((item) => item && typeof item === 'object' && (item.eventType || item.details))
    .map((item) => ({
      screenId: screen.id,
      screenName: screen.name,
      departmentId: screen.departmentId,
      eventType: String(item.eventType || 'TV_EVENT'),
      severity: item.severity,
      category: item.category,
      details: String(item.details || item.eventType || 'TV event recorded'),
      campaignId: item.campaignId ? String(item.campaignId) : null,
      campaignName: item.campaignName ? String(item.campaignName) : null,
      metadata: item.metadata && typeof item.metadata === 'object' ? item.metadata : null,
      timestamp: typeof item.timestamp === 'string' ? item.timestamp : undefined,
    }));

  if (validInputs.length === 0) {
    return res.status(400).json({ success: false, message: 'At least one valid TV log entry is required' });
  }

  const created = tvLogRepo.logBatch(validInputs);

  emitAdminEvent(
    'tv-logs:changed',
    { screenId: screen.id, count: created.length },
    (p) => Boolean(p.permissions.tabs.audit && canAccessScreenSocketTelemetry(p, screen, screen.id))
  );

  return res.status(201).json({ success: true, count: created.length, logs: created });
});

export default router;
