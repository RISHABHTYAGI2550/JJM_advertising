import { Router, Request, Response } from 'express';
import { screenRepo } from '../db/repositories/screenRepository';
import { commandRepo } from '../db/repositories/commandRepository';
import { auditRepo, playlistRepo } from '../db/repositories/miscRepositories';
import { tvLogRepo } from '../db/repositories/tvLogRepository';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { pairingService } from '../services/pairingService';
import { resolverService } from '../services/resolverService';
import { commandService } from '../services/commandService';
import { healthMonitor } from '../services/healthMonitor';
import { settingsRepo } from '../db/repositories/settingsRepository';
import { floorRepo } from '../db/repositories/floorRepository';
import { cleanSpeechText, generateNoticeSpeechTexts } from '../services/noticeSpeech';
import { authorize } from '../services/authService';
import {
  canAccessScreenSocketTelemetry,
  canViewScreens,
  filterScreensForUser,
  hasCampaignAccess,
  hasDepartmentAccess,
  hasPlaylistAccess,
  hasScreenAccess,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';
import { AuthPrincipal, CommandType } from '../types';

const router = Router();
export const screenDeviceAckRouter = Router();

const ALLOWED_SCREEN_PATCH_FIELDS = new Set([
  'name',
  'code',
  'departmentId',
  'location',
  'queueUrl',
  'rotation',
  'staleThresholdSeconds',
  'playlistId',
  'currentCampaignId',
  'currentContent',
  'playbackModeOverride',
  'activeCampaignId',
  'status',
  'isPaused',
  'powerState',
  'desiredVolume',
  'desiredMuted',
]);

function checkScreenScopeById(p: AuthPrincipal, screenId: string): boolean {
  if (p.isSuperAdmin) return true;
  const scr = screenRepo.getById(screenId) || null;
  if (!scr) return false;
  return hasScreenAccess(p, scr, screenId);
}

function canPairOrCreateScreen(p: NonNullable<Request['authUser']>): boolean {
  return Boolean(
    (p.permissions.tabs.screens && p.permissions.actions.screens.pairNew) ||
      p.permissions.actions.header.pairNewTvBtn ||
      (p.permissions.tabs.dashboard && p.permissions.actions.dashboard.pairNewTvBtn)
  );
}

type CommandPermResult = { known: boolean; allowed: boolean };

function checkCommandPermission(
  p: NonNullable<Request['authUser']>,
  commandType: string
): CommandPermResult {
  const upper = String(commandType || '').trim().toUpperCase();
  const sAct = p.permissions.actions.screens;
  const inScreens = p.permissions.tabs.screens;

  switch (upper) {
    case 'SYNC_CONFIG':
    case 'SYNC_MEDIA':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && sAct.cmdSync) ||
            (p.permissions.tabs.reconciliation &&
              (p.permissions.actions.reconciliation.syncSingleScreen ||
                p.permissions.actions.reconciliation.syncAllOutdated))
        ),
      };
    case 'RELOAD_QUEUE':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && sAct.cmdReloadQueue) ||
            (p.permissions.tabs.liveFeeds && p.permissions.actions.liveFeeds.controlScreen && sAct.cmdReloadQueue)
        ),
      };
    case 'PLAY_QUEUE':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdPlayQueue)) };
    case 'PLAY_AD':
    case 'PLAY_CAMPAIGN':
    case 'STOP_CAMPAIGN':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdPlayAd)) };
    case 'RESTART_PLAYER':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdRestartPlayer)) };
    case 'CLEAR_CACHE':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdClearCache)) };
    case 'SNAPSHOT':
    case 'TAKE_SNAPSHOT':
    case 'CAPTURE_SNAPSHOT':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && sAct.cmdSnapshot) ||
            (p.permissions.tabs.liveFeeds && p.permissions.actions.liveFeeds.captureSnapshot)
        ),
      };
    case 'TEST_PACKET':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdTestPacket)) };
    case 'MINIMIZE_APP':
    case 'CLOSE_APP':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdMinimizeApp)) };
    case 'BRING_TO_FRONT':
    case 'OPEN_APP':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.cmdBringToFront)) };
    case 'TRIGGER_EMERGENCY':
    case 'EMERGENCY_OVERRIDE':
      return { known: true, allowed: Boolean(p.isSuperAdmin || (inScreens && sAct.perScreenEmergency)) };
    case 'SET_VOLUME':
    case 'SET_SOUND':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && sAct.controlSound) ||
            sAct.controlSoundAllTvs
        ),
      };
    case 'SPEAK_TEXT':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && (sAct.speakTemplate || sAct.makeAnnouncement)) ||
            sAct.announceAllTvs
        ),
      };
    case 'STOP_SPEECH':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && (sAct.speakTemplate || sAct.makeAnnouncement)) ||
            sAct.announceAllTvs
        ),
      };
    case 'SET_AUTO_SPEAK':
      return {
        known: true,
        allowed: Boolean(
          p.isSuperAdmin ||
            (inScreens && sAct.manageAutoSpeak) ||
            sAct.announceAllTvs
        ),
      };
    default:
      return { known: false, allowed: false };
  }
}

// ─── TV Device ACK Endpoints (mounted publicly BEFORE requireAdminAuth in server.ts) ─
screenDeviceAckRouter.post(['/:id/commands/:commandId/received', '/:id/command/:commandId/received'], (req: Request, res: Response) => {
  const screen = screenRepo.getById(req.params.id);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not found' });
  }
  const cmd = commandService.handleReceived(req.params.commandId, req.params.id);
  return res.json({ success: true, command: cmd });
});

screenDeviceAckRouter.post(['/:id/commands/:commandId/applied', '/:id/command/:commandId/applied'], (req: Request, res: Response) => {
  const screen = screenRepo.getById(req.params.id);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not found' });
  }
  const cmd = commandService.handleApplied(req.params.commandId, req.params.id);
  return res.json({ success: true, command: cmd });
});

screenDeviceAckRouter.post(['/:id/commands/:commandId/ack', '/:id/command/:commandId/ack'], (req: Request, res: Response) => {
  const screen = screenRepo.getById(req.params.id);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not found' });
  }
  const { resultPayload } = req.body || {};
  const cmd = commandService.handleAcknowledged(req.params.commandId, req.params.id, resultPayload);
  return res.json({ success: true, command: cmd });
});

screenDeviceAckRouter.post(['/:id/commands/:commandId/fail', '/:id/command/:commandId/fail'], (req: Request, res: Response) => {
  const screen = screenRepo.getById(req.params.id);
  if (!screen) {
    return res.status(404).json({ success: false, message: 'Screen not found' });
  }
  const { errorMessage } = req.body || {};
  const cmd = commandService.handleFailed(req.params.commandId, req.params.id, errorMessage || 'Unknown execution error');
  return res.json({ success: true, command: cmd });
});

// GET all screens with accurate health states
router.get(
  '/',
  authorize((p) => canViewScreens(p), 'You do not have permission to view screens.'),
  (req: Request, res: Response) => {
    const allowed = filterScreensForUser(req.authUser!, screenRepo.getAll());
    const screens = allowed.map((s) => {
      const health = healthMonitor.evaluateScreenHealth(s);
      return {
        ...s,
        healthStatus: health,
        connectionStatus: health === 'OFFLINE' ? 'offline' : 'online',
      };
    });
    res.json({ success: true, screens });
  }
);

// GET screen by ID with resolved config
router.get(
  '/:id',
  authorize(
    (p, req) =>
      canViewScreens(p) &&
      (p.isSuperAdmin ||
        ((p.permissions.actions.screens.viewDetail || p.permissions.actions.liveFeeds.openScreenDetail || p.permissions.actions.dashboard.screenManageLink) &&
          checkScreenScopeById(p, req.params.id))),
    'You do not have permission to view this screen.'
  ),
  (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }
    try {
      const resolvedConfig = resolverService.resolveScreenConfig(screen.id);
      const health = healthMonitor.evaluateScreenHealth(screen);
      return res.json({
        success: true,
        screen: { ...screen, healthStatus: health },
        resolvedConfig,
      });
    } catch (err: any) {
      return res.json({ success: true, screen, resolvedConfig: null, error: err.message });
    }
  }
);

// POST Create screen manually
router.post(
  '/',
  authorize((p) => canPairOrCreateScreen(p), 'You do not have permission to create or pair screens.'),
  (req: Request, res: Response) => {
    const { name, code, departmentId, location, queueUrl, playlistId, staleThresholdSeconds } = req.body;
    if (!name || !departmentId || !queueUrl) {
      return res.status(400).json({ success: false, message: 'Missing required fields (name, departmentId, queueUrl)' });
    }

    const actor = req.authUser!;
    if (!actor.isSuperAdmin) {
      if (!hasDepartmentAccess(actor, departmentId)) {
        return res.status(403).json({ success: false, message: 'You do not have access to the selected department.' });
      }
      if (playlistId && !hasPlaylistAccess(actor, playlistRepo.getById(playlistId) || null)) {
        return res.status(403).json({ success: false, message: 'You do not have access to the selected playlist.' });
      }
    }

    const screenCode = code || `DOC${Math.floor(100 + Math.random() * 900)}`;
    const screenId = `SCR-${screenCode}`;

    const defaultStaleThreshold = settingsRepo.getSettings().staleThresholdSeconds;
    const screen = screenRepo.create({
      id: screenId,
      name,
      code: screenCode,
      departmentId,
      location: location || 'Hospital OPD Area',
      queueUrl,
      staleThresholdSeconds: staleThresholdSeconds || defaultStaleThreshold,
      targetConfigVersion: 1,
      appliedConfigVersion: 0,
      mediaManifestVersion: 1,
      status: 'active',
      connectionStatus: 'offline',
      healthStatus: 'OFFLINE',
      currentContent: 'queue',
      currentCampaignId: null,
      playlistId: playlistId || null,
      deviceToken: null,
      playerVersion: '1.0.0',
      lastHeartbeat: null,
    });

    emitAdminEvent('screens:changed', undefined, (p) => canAccessScreenSocketTelemetry(p, screen, screen.id));
    auditRepo.log('CREATE_SCREEN', 'Screen', screen.id, `Created screen ${screen.name}`);
    return res.status(201).json({ success: true, screen });
  }
);

// PATCH Update screen (increments targetConfigVersion)
router.patch(
  '/:id',
  authorize(
    (p, req) => p.permissions.tabs.screens && checkScreenScopeById(p, req.params.id),
    'You do not have permission to update this screen.'
  ),
  (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(body).filter((k) => !ALLOWED_SCREEN_PATCH_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed screen field(s): ${unknownFields.join(', ')}`,
      });
    }

    const existing = screenRepo.getById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    const actor = req.authUser!;
    if (!actor.isSuperAdmin) {
      const sAct = actor.permissions.actions.screens;
      const changedNameLoc =
        (body.name !== undefined && body.name !== existing.name) ||
        (body.location !== undefined && body.location !== existing.location) ||
        (body.code !== undefined && body.code !== existing.code);
      const changedDept = body.departmentId !== undefined && body.departmentId !== existing.departmentId;
      const changedQueue = body.queueUrl !== undefined && body.queueUrl !== existing.queueUrl;
      const changedRotation = body.rotation !== undefined && Number(body.rotation) !== Number(existing.rotation || 0);
      const changedThreshold =
        body.staleThresholdSeconds !== undefined &&
        Number(body.staleThresholdSeconds) !== Number(existing.staleThresholdSeconds);
      const changedPlayback =
        (body.playlistId !== undefined && body.playlistId !== existing.playlistId) ||
        (body.currentCampaignId !== undefined && body.currentCampaignId !== existing.currentCampaignId) ||
        (body.currentContent !== undefined && body.currentContent !== existing.currentContent) ||
        body.playbackModeOverride !== undefined ||
        body.activeCampaignId !== undefined;

      const hasAnyEditPerm =
        sAct.editNameLocation ||
        sAct.editDepartment ||
        sAct.editQueueUrl ||
        sAct.editRotation ||
        sAct.editStaleThreshold ||
        sAct.editPlaybackOverride;

      if (!hasAnyEditPerm) {
        return res.status(403).json({
          success: false,
          message: 'You do not have permission to edit screen settings.',
        });
      }
      if (changedNameLoc && !sAct.editNameLocation) {
        return res.status(403).json({ success: false, message: 'No permission to edit screen display name or location.' });
      }
      if (changedDept) {
        if (!sAct.editDepartment) {
          return res.status(403).json({ success: false, message: 'No permission to change screen department.' });
        }
        if (!hasDepartmentAccess(actor, body.departmentId)) {
          return res.status(403).json({ success: false, message: 'You do not have access to the target department.' });
        }
      }
      if (changedQueue && !sAct.editQueueUrl) {
        return res.status(403).json({ success: false, message: 'No permission to edit screen Queue URL.' });
      }
      if (changedRotation && !sAct.editRotation) {
        return res.status(403).json({ success: false, message: 'No permission to change screen rotation.' });
      }
      if (changedThreshold && !sAct.editStaleThreshold) {
        return res.status(403).json({ success: false, message: 'No permission to change screen stale threshold.' });
      }
      if (changedPlayback && !sAct.editPlaybackOverride) {
        return res.status(403).json({ success: false, message: 'No permission to change playlist/campaign override.' });
      }
      if (body.playlistId && body.playlistId !== existing.playlistId && !hasPlaylistAccess(actor, playlistRepo.getById(body.playlistId) || null)) {
        return res.status(403).json({ success: false, message: 'You do not have access to the selected playlist.' });
      }
      const targetCampId = body.currentCampaignId ?? body.activeCampaignId;
      if (
        targetCampId &&
        targetCampId !== existing.currentCampaignId &&
        targetCampId !== 'NONE' &&
        !hasCampaignAccess(actor, campaignRepo.getById(targetCampId) || null)
      ) {
        return res.status(403).json({ success: false, message: 'You do not have access to the selected campaign.' });
      }
    }

    // Validate departmentId if provided
    if (body.departmentId) {
      const dept = departmentRepo.getById(body.departmentId);
      if (!dept) {
        return res.status(400).json({ success: false, message: `Department '${body.departmentId}' not found` });
      }
    }

    // Increment authoritative target config version so version divergence is tracked
    const newTargetVersion = existing.targetConfigVersion + 1;

    const updated = screenRepo.update(req.params.id, {
      ...body,
      targetConfigVersion: newTargetVersion,
    });

    if (io) {
      const config = resolverService.resolveScreenConfig(existing.id);
      io.to(`screen:${existing.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
    }
    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, updated || existing, existing.id)
    );

    auditRepo.log('UPDATE_SCREEN', 'Screen', existing.id, `Updated screen params (targetConfigVersion: ${newTargetVersion})`);
    return res.json({ success: true, screen: updated });
  }
);

// POST Admin claims pairing code
router.post(
  '/pair-claim',
  authorize((p) => canPairOrCreateScreen(p), 'You do not have permission to pair a new TV.'),
  (req: Request, res: Response) => {
    const { pairingCode, name, code, departmentId, location, queueUrl, staleThresholdSeconds } = req.body;
    if (!pairingCode || !name || !departmentId || !queueUrl) {
      return res.status(400).json({ success: false, message: 'Missing required pairing fields' });
    }

    const actor = req.authUser!;
    if (!actor.isSuperAdmin && !hasDepartmentAccess(actor, departmentId)) {
      return res.status(403).json({ success: false, message: 'You do not have access to the selected department.' });
    }

    try {
      const defaultStaleThreshold = settingsRepo.getSettings().staleThresholdSeconds;
      const { screen, session } = pairingService.pairScreen(pairingCode, {
        name,
        code,
        departmentId,
        location: location || 'Hospital OPD Area',
        queueUrl,
        staleThresholdSeconds: staleThresholdSeconds || defaultStaleThreshold,
      });

      if (io) {
        io.emit(`pair:${pairingCode}`, {
          success: true,
          screenId: screen.id,
          deviceToken: session.deviceToken,
          screen,
        });
        io.to(`pairing:${pairingCode}`).emit('paired', {
          screenId: screen.id,
          deviceToken: session.deviceToken,
          screen,
        });
      }
      emitAdminEvent('screens:changed', undefined, (p) =>
        canAccessScreenSocketTelemetry(p, screen, screen.id)
      );

      return res.json({ success: true, screen, session });
    } catch (err: any) {
      return res.status(400).json({ success: false, message: err.message });
    }
  }
);

// POST Unpair screen
router.post(
  '/:id/unpair',
  authorize(
    (p, req) => p.permissions.tabs.screens && p.permissions.actions.screens.unpair && checkScreenScopeById(p, req.params.id),
    'You do not have permission to unpair this screen.'
  ),
  (req: Request, res: Response) => {
    const screen = pairingService.unpairScreen(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    if (io) {
      io.to(`screen:${screen.id}`).emit('screen:unpaired', { screenId: screen.id });
      io.emit('screen:unpaired', { screenId: screen.id });
    }
    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, screen, screen.id)
    );

    return res.json({ success: true, message: 'Screen unpaired successfully' });
  }
);

// DELETE Screen
router.delete(
  '/:id',
  authorize(
    (p, req) => p.permissions.tabs.screens && p.permissions.actions.screens.delete && checkScreenScopeById(p, req.params.id),
    'You do not have permission to delete this screen.'
  ),
  (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    if (io) {
      io.to(`screen:${screen.id}`).emit('screen:unpaired', { screenId: screen.id });
      io.emit('screen:unpaired', { screenId: screen.id });
    }

    screenRepo.delete(screen.id);
    auditRepo.log('DELETE_SCREEN', 'Screen', screen.id, `Permanently deleted screen ${screen.name}`);

    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, screen, screen.id)
    );

    return res.json({ success: true, message: 'Screen deleted successfully' });
  }
);

// ==========================================
// TV SOUND CONTROL ENDPOINTS (SINGLE & BULK ALL)
// ==========================================

// POST Bulk Sound Control for ALL Hospital TVs (Hospital-wide permission)
router.post(
  '/bulk/sound',
  authorize(
    (p) => Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.controlSoundAllTvs)),
    'You do not have permission to control sound on all hospital TVs.'
  ),
  async (req: Request, res: Response) => {
    const { volume, muted } = req.body || {};
    if (
      (volume !== undefined && volume !== null && (typeof volume !== 'number' || volume < 0 || volume > 100)) ||
      (muted !== undefined && typeof muted !== 'boolean')
    ) {
      return res.status(400).json({ success: false, message: 'Invalid sound parameters. Volume must be 0-100 or null, muted must be boolean.' });
    }

    const allScreens = screenRepo.getAll();
    const results: Array<{ screenId: string; screenName: string; status: 'applied' | 'pending-offline' | 'failed'; message?: string }> = [];
    let appliedCount = 0;
    let pendingOfflineCount = 0;
    let failedCount = 0;

    for (const screen of allScreens) {
      try {
        const isOnline = screen.connectionStatus === 'online';
        const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
        screenRepo.update(screen.id, {
          desiredVolume: volume !== undefined ? (volume === null ? null : Math.round(volume)) : screen.desiredVolume,
          desiredMuted: muted !== undefined ? Boolean(muted) : screen.desiredMuted,
          soundErrorMessage: null,
        });

        if (isOnline) {
          await commandService.dispatchCommand(screen.id, 'SET_VOLUME', {
            volume: volume !== undefined ? volume : screen.desiredVolume,
            muted: muted !== undefined ? muted : screen.desiredMuted,
          });
          appliedCount++;
          results.push({ screenId: screen.id, screenName: screen.name, status: 'applied' });
        } else {
          pendingOfflineCount++;
          results.push({ screenId: screen.id, screenName: screen.name, status: 'pending-offline', message: 'TV is offline; sound will apply on reconnection.' });
        }

        if (io) {
          const config = resolverService.resolveScreenConfig(screen.id);
          io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
        }
      } catch (err: any) {
        failedCount++;
        results.push({ screenId: screen.id, screenName: screen.name, status: 'failed', message: err.message || 'Failed to dispatch sound command' });
      }
    }

    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
    auditRepo.log('SET_ALL_TV_SOUND', 'Hospital', 'ALL', `Set remote sound across ${allScreens.length} permitted TVs: volume=${volume ?? 'unchanged'}, muted=${muted ?? 'unchanged'}`);

    return res.json({
      success: true,
      summary: {
        total: allScreens.length,
        applied: appliedCount,
        pendingOffline: pendingOfflineCount,
        failed: failedCount,
      },
      results,
    });
  }
);

// Helper to resolve target screens based on targetType and user scope
function resolveTargetScreens(
  actor: AuthPrincipal,
  targetType: string,
  targetIds: string[] | string | undefined
): { allowedScreens: Array<any>; deniedCount: number } {
  const allScreens = screenRepo.getAll();
  const rawTargetIds = Array.isArray(targetIds)
    ? targetIds
    : targetIds
    ? [targetIds]
    : [];

  const normalizedType = String(targetType || 'screens').toLowerCase();
  let candidateScreens: Array<any> = [];

  if (normalizedType === 'all') {
    candidateScreens = allScreens;
  } else if (normalizedType === 'department' || normalizedType === 'departments') {
    candidateScreens = allScreens.filter((s) => rawTargetIds.includes(s.departmentId));
  } else if (normalizedType === 'floor' || normalizedType === 'floors') {
    const depts = departmentRepo.getAll();
    const wantsUnassigned = rawTargetIds.some((id) => String(id).toUpperCase() === 'UNASSIGNED');
    const floorDeptIds = new Set(
      depts
        .filter(
          (d) =>
            (wantsUnassigned && (!d.floorId || String(d.floorId).toUpperCase() === 'UNASSIGNED')) ||
            (d.floorId && rawTargetIds.includes(d.floorId)) ||
            rawTargetIds.includes(d.floor)
        )
        .map((d) => d.id)
    );
    candidateScreens = allScreens.filter((s) => floorDeptIds.has(s.departmentId));
  } else {
    // 'single', 'screen', or 'screens'
    candidateScreens = allScreens.filter((s) => rawTargetIds.includes(s.id));
  }

  const allowedScreens: Array<any> = [];
  let deniedCount = 0;

  for (const s of candidateScreens) {
    if (actor.isSuperAdmin || hasScreenAccess(actor, s, s.id)) {
      allowedScreens.push(s);
    } else {
      deniedCount++;
    }
  }

  return { allowedScreens, deniedCount };
}

// ==========================================
// TV VOICE & ANNOUNCEMENT ENDPOINTS (BULK & LIVE)
// ==========================================

// POST Custom Voice Announcement (live delivery)
router.post(
  '/announcements',
  authorize(
    (p, req) => {
      const isAll = req.body?.targetType === 'all';
      if (isAll) {
        return Boolean(
          p.isSuperAdmin ||
            (p.permissions.tabs.screens &&
              p.permissions.actions.screens.announceAllTvs &&
              p.permissions.actions.screens.makeAnnouncement)
        );
      }
      return Boolean(
        p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.makeAnnouncement)
      );
    },
    'You do not have permission to make custom voice announcements.'
  ),
  async (req: Request, res: Response) => {
    const actor = req.authUser!;
    const { targetType, targetIds, targetId, textHindi, textEnglish, text, language, repeatCount } = req.body || {};

    const lang: 'hi' | 'en' | 'both' = ['hi', 'en', 'both'].includes(language) ? language : 'hi';
    const rep = Math.min(5, Math.max(1, Number(repeatCount) || 1));

    const cleanedHi = cleanSpeechText(textHindi || (lang === 'hi' ? text : ''), 500);
    const cleanedEn = cleanSpeechText(textEnglish || (lang === 'en' ? text : ''), 500);

    if (lang === 'hi' && !cleanedHi) {
      return res.status(400).json({ success: false, message: 'Hindi announcement text is required.' });
    }
    if (lang === 'en' && !cleanedEn) {
      return res.status(400).json({ success: false, message: 'English announcement text is required.' });
    }
    if (lang === 'both' && !cleanedHi && !cleanedEn) {
      return res.status(400).json({ success: false, message: 'At least one announcement text (Hindi or English) is required.' });
    }

    const { allowedScreens } = resolveTargetScreens(actor, targetType || 'screens', targetIds !== undefined ? targetIds : targetId);
    if (allowedScreens.length === 0) {
      return res.status(400).json({ success: false, message: 'No accessible screens match the requested announcement targets.' });
    }

    let mutedCount = 0;
    let appliedCount = 0;
    let pendingOfflineCount = 0;
    let failedCount = 0;
    const results: Array<{
      screenId: string;
      screenName: string;
      status: 'applied' | 'pending-offline' | 'failed';
      message?: string;
      voiceWarning?: string;
    }> = [];

    const expiresAt = Date.now() + 60000; // 60s live expiration

    for (const screen of allowedScreens) {
      const isMuted = Boolean(screen.desiredMuted || screen.actualMuted);
      if (isMuted) mutedCount++;

      let voiceWarning: string | undefined;
      if ((lang === 'hi' || lang === 'both') && screen.ttsHindiAvailable === false) {
        voiceWarning = 'Hindi voice not installed on TV';
      } else if ((lang === 'en' || lang === 'both') && screen.ttsEnglishAvailable === false) {
        voiceWarning = 'English voice not installed on TV';
      }

      const isOnline = screen.connectionStatus === 'online';
      if (!isOnline) {
        pendingOfflineCount++;
        results.push({
          screenId: screen.id,
          screenName: screen.name,
          status: 'pending-offline',
          message: 'TV is offline (announcement expires in 60s).',
          voiceWarning,
        });
        continue;
      }

      try {
        await commandService.dispatchCommand(screen.id, 'SPEAK_TEXT', {
          textHindi: cleanedHi || cleanedEn,
          textEnglish: cleanedEn || cleanedHi,
          language: lang,
          repeatCount: rep,
          isTemplate: false,
          expiresAt,
          priority: 'live',
        });
        appliedCount++;
        results.push({
          screenId: screen.id,
          screenName: screen.name,
          status: 'applied',
          voiceWarning,
        });
      } catch (err: any) {
        failedCount++;
        results.push({
          screenId: screen.id,
          screenName: screen.name,
          status: 'failed',
          message: err.message || 'Dispatch failed',
          voiceWarning,
        });
      }
    }

    const previewSnippet = (cleanedHi || cleanedEn).substring(0, 80);
    auditRepo.log(
      'CUSTOM_ANNOUNCEMENT',
      'Screen',
      targetType || 'screens',
      `Announcement broadcast to ${allowedScreens.length} TVs: "${previewSnippet}" [lang=${lang}, repeat=${rep}]`
    );

    return res.json({
      success: true,
      summary: {
        total: allowedScreens.length,
        applied: appliedCount,
        pendingOffline: pendingOfflineCount,
        failed: failedCount,
        mutedCount,
      },
      warning:
        mutedCount > 0
          ? `${mutedCount} target TV(s) are currently muted. Speech will not be audible on them until unmuted.`
          : undefined,
      results,
    });
  }
);

// POST Bulk Auto-Speak Settings
router.post(
  '/bulk/auto-speak',
  authorize(
    (p, req) => {
      const isAll = req.body?.targetType === 'all';
      if (isAll) {
        return Boolean(
          p.isSuperAdmin ||
            (p.permissions.tabs.screens &&
              p.permissions.actions.screens.announceAllTvs &&
              p.permissions.actions.screens.manageAutoSpeak)
        );
      }
      return Boolean(
        p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.manageAutoSpeak)
      );
    },
    'You do not have permission to manage auto-speak settings.'
  ),
  async (req: Request, res: Response) => {
    const actor = req.authUser!;
    const { targetType, targetIds, targetId, enabled, intervalMinutes, language } = req.body || {};

    const autoEnabled = enabled !== false;
    const interval = Math.max(1, Number(intervalMinutes) || 5);
    const lang: 'hi' | 'en' | 'both' = ['hi', 'en', 'both'].includes(language) ? language : 'both';

    const { allowedScreens } = resolveTargetScreens(actor, targetType || 'screens', targetIds !== undefined ? targetIds : targetId);
    if (allowedScreens.length === 0) {
      return res.status(400).json({ success: false, message: 'No accessible screens match target.' });
    }

    let appliedCount = 0;
    let pendingOfflineCount = 0;
    let failedCount = 0;
    const results: Array<{ screenId: string; screenName: string; status: 'applied' | 'pending-offline' | 'failed'; message?: string }> = [];

    for (const screen of allowedScreens) {
      try {
        const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
        screenRepo.update(screen.id, {
          autoSpeakEnabled: autoEnabled,
          autoSpeakIntervalMinutes: interval,
          autoSpeakLanguage: lang,
        });

        const isOnline = screen.connectionStatus === 'online';
        if (isOnline) {
          await commandService.dispatchCommand(screen.id, 'SET_AUTO_SPEAK', {
            enabled: autoEnabled,
            intervalMinutes: interval,
            language: lang,
          });
          appliedCount++;
          results.push({ screenId: screen.id, screenName: screen.name, status: 'applied' });
        } else {
          pendingOfflineCount++;
          results.push({ screenId: screen.id, screenName: screen.name, status: 'pending-offline', message: 'TV offline; settings saved in DB and will apply on connect.' });
        }

        if (io) {
          const config = resolverService.resolveScreenConfig(screen.id);
          io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
        }
      } catch (err: any) {
        failedCount++;
        results.push({ screenId: screen.id, screenName: screen.name, status: 'failed', message: err.message });
      }
    }

    emitAdminEvent('screens:changed');
    auditRepo.log(
      'UPDATE_AUTO_SPEAK',
      'Screen',
      targetType || 'screens',
      `Auto-speak settings applied to ${allowedScreens.length} TVs: enabled=${autoEnabled}, interval=${interval}m, lang=${lang}`
    );

    return res.json({
      success: true,
      summary: {
        total: allowedScreens.length,
        applied: appliedCount,
        pendingOffline: pendingOfflineCount,
        failed: failedCount,
      },
      results,
    });
  }
);

// POST Bulk Stop Speech
router.post(
  '/bulk/stop-speech',
  authorize(
    (p) =>
      Boolean(
        p.isSuperAdmin ||
          (p.permissions.tabs.screens &&
            (p.permissions.actions.screens.speakTemplate || p.permissions.actions.screens.makeAnnouncement))
      ),
    'You do not have permission to stop speech on TVs.'
  ),
  async (req: Request, res: Response) => {
    const actor = req.authUser!;
    const { targetType, targetIds, targetId } = req.body || {};
    const { allowedScreens } = resolveTargetScreens(actor, targetType || 'screens', targetIds !== undefined ? targetIds : targetId);

    let stoppedCount = 0;
    for (const screen of allowedScreens) {
      if (screen.connectionStatus === 'online') {
        try {
          await commandService.dispatchCommand(screen.id, 'STOP_SPEECH', { force: true });
          stoppedCount++;
        } catch (_) {}
      }
    }

    auditRepo.log('STOP_SPEECH', 'Screen', targetType || 'screens', `Stop speech command sent to ${stoppedCount} TVs`);
    return res.json({ success: true, stoppedCount });
  }
);

// POST Single TV Remote Sound Control
router.post(
  '/:id/sound',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.controlSound)),
    'You do not have permission to control sound on this TV.'
  ),
  async (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    const { volume, muted } = req.body || {};
    if (
      (volume !== undefined && volume !== null && (typeof volume !== 'number' || volume < 0 || volume > 100)) ||
      (muted !== undefined && typeof muted !== 'boolean')
    ) {
      return res.status(400).json({ success: false, message: 'Invalid sound parameters. Volume must be 0-100 or null, muted must be boolean.' });
    }

    const nextVolume = volume !== undefined ? (volume === null ? null : Math.round(volume)) : screen.desiredVolume;
    const nextMuted = muted !== undefined ? Boolean(muted) : screen.desiredMuted;

    const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
    const updated = screenRepo.update(screen.id, {
      desiredVolume: nextVolume,
      desiredMuted: nextMuted,
      soundErrorMessage: null,
    });

    const isOnline = screen.connectionStatus === 'online';
    let command: any = null;
    let status: 'applied' | 'pending-offline' = 'pending-offline';

    if (isOnline) {
      try {
        command = await commandService.dispatchCommand(screen.id, 'SET_VOLUME', {
          volume: nextVolume,
          muted: nextMuted,
        });
        status = 'applied';
      } catch (err: any) {
        screenRepo.update(screen.id, { soundErrorMessage: err.message });
      }
    }

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
    }

    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, updated || screen, screen.id)
    );

    auditRepo.log('SET_SCREEN_SOUND', 'Screen', screen.id, `Set screen sound: volume=${nextVolume ?? 'default'}, muted=${nextMuted}`);

    return res.json({
      success: true,
      screen: updated,
      status,
      command,
    });
  }
);

// POST Single Screen Live Speech (Speak notice template or custom text)
router.post(
  '/:id/speak',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      Boolean(
        p.isSuperAdmin ||
          (p.permissions.tabs.screens &&
            (p.permissions.actions.screens.speakTemplate || p.permissions.actions.screens.makeAnnouncement))
      ),
    'You do not have permission to speak on this TV.'
  ),
  async (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    const { language, textHindi, textEnglish, text, repeatCount, isTemplate } = req.body || {};
    const lang: 'hi' | 'en' | 'both' = ['hi', 'en', 'both'].includes(language) ? language : 'both';
    const rep = Math.min(5, Math.max(1, Number(repeatCount) || 1));

    let finalHi = cleanSpeechText(textHindi || (lang === 'hi' ? text : ''), 500);
    let finalEn = cleanSpeechText(textEnglish || (lang === 'en' ? text : ''), 500);

    if (isTemplate || (!finalHi && !finalEn)) {
      const config = resolverService.resolveScreenConfig(screen.id);
      const doc = config.settings.doctor;
      finalHi = doc.speechTextHindi || '';
      finalEn = doc.speechTextEnglish || '';
    }

    if (!finalHi && !finalEn) {
      return res.status(400).json({ success: false, message: 'No speech text available for this screen.' });
    }

    const isOnline = screen.connectionStatus === 'online';
    const isMuted = Boolean(screen.desiredMuted || screen.actualMuted);
    let command: any = null;
    let voiceWarning: string | undefined;

    if ((lang === 'hi' || lang === 'both') && screen.ttsHindiAvailable === false) {
      voiceWarning = 'Hindi voice not installed on TV';
    } else if ((lang === 'en' || lang === 'both') && screen.ttsEnglishAvailable === false) {
      voiceWarning = 'English voice not installed on TV';
    }

    if (isOnline) {
      command = await commandService.dispatchCommand(screen.id, 'SPEAK_TEXT', {
        textHindi: finalHi || finalEn,
        textEnglish: finalEn || finalHi,
        language: lang,
        repeatCount: rep,
        isTemplate: Boolean(isTemplate),
        expiresAt: Date.now() + 60000,
        priority: 'live',
      });
    }

    auditRepo.log('SPEAK_TV', 'Screen', screen.id, `Spoke text on TV ${screen.name} [lang=${lang}, repeat=${rep}]`);

    return res.json({
      success: true,
      status: isOnline ? 'applied' : 'pending-offline',
      isMuted,
      warning: isMuted ? 'TV is currently muted. Speech will not be audible until unmuted.' : undefined,
      voiceWarning,
      command,
    });
  }
);

// POST Single Screen Stop Speech
router.post(
  '/:id/stop-speech',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      Boolean(
        p.isSuperAdmin ||
          (p.permissions.tabs.screens &&
            (p.permissions.actions.screens.speakTemplate || p.permissions.actions.screens.makeAnnouncement))
      ),
    'You do not have permission to stop speech on this TV.'
  ),
  async (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    let command: any = null;
    if (screen.connectionStatus === 'online') {
      command = await commandService.dispatchCommand(screen.id, 'STOP_SPEECH', { force: true });
    }

    auditRepo.log('STOP_TV_SPEECH', 'Screen', screen.id, `Stopped speech on TV ${screen.name}`);
    return res.json({ success: true, command });
  }
);

// POST Single Screen Auto-Speak Settings
router.post(
  '/:id/auto-speak',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.manageAutoSpeak)),
    'You do not have permission to configure auto-speak on this TV.'
  ),
  async (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    const { enabled, intervalMinutes, language } = req.body || {};
    const autoEnabled = enabled !== false;
    const interval = Math.max(1, Number(intervalMinutes) || 5);
    const lang: 'hi' | 'en' | 'both' = ['hi', 'en', 'both'].includes(language) ? language : 'both';

    const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
    const updated = screenRepo.update(screen.id, {
      autoSpeakEnabled: autoEnabled,
      autoSpeakIntervalMinutes: interval,
      autoSpeakLanguage: lang,
    });

    let command: any = null;
    if (screen.connectionStatus === 'online') {
      command = await commandService.dispatchCommand(screen.id, 'SET_AUTO_SPEAK', {
        enabled: autoEnabled,
        intervalMinutes: interval,
        language: lang,
      });
    }

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
    }

    emitAdminEvent('screens:changed', undefined, (p) => canAccessScreenSocketTelemetry(p, updated || screen, screen.id));
    auditRepo.log('SET_AUTO_SPEAK', 'Screen', screen.id, `Set auto-speak: enabled=${autoEnabled}, interval=${interval}m, lang=${lang}`);

    return res.json({
      success: true,
      screen: updated,
      command,
    });
  }
);

// ==========================================
// TARGETED TV COMMAND CENTER ENDPOINTS (V2)
// ==========================================

// POST Dispatch targeted command to exact physical screen (supports both /command and /commands)
router.post(
  ['/:id/commands', '/:id/command'],
  (req: Request, res: Response, next) => {
    const { commandType } = req.body || {};
    if (!commandType || typeof commandType !== 'string') {
      return res.status(400).json({ success: false, message: 'commandType is required' });
    }
    const perm = checkCommandPermission(req.authUser!, commandType);
    if (!perm.known) {
      return res.status(400).json({ success: false, message: `Unknown commandType: ${commandType}` });
    }
    if (!checkScreenScopeById(req.authUser!, req.params.id) || !perm.allowed) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to dispatch this command to the screen.',
      });
    }
    next();
  },
  async (req: Request, res: Response) => {
    const { commandType, payload } = req.body;
    try {
      const command = await commandService.dispatchCommand(req.params.id, commandType as CommandType, payload);
      return res.status(202).json({ success: true, command });
    } catch (err: any) {
      return res.status(404).json({ success: false, message: err.message });
    }
  }
);

// GET Recent commands for a screen (supports both /commands and /command/history)
router.get(
  ['/:id/commands', '/:id/command/history'],
  authorize(
    (p, req) =>
      p.permissions.tabs.screens &&
      p.permissions.actions.screens.viewCommandHistory &&
      checkScreenScopeById(p, req.params.id),
    'You do not have permission to view command history for this screen.'
  ),
  (req: Request, res: Response) => {
    const commands = commandRepo.getRecentForScreen(req.params.id, 15);
    return res.json({ success: true, commands });
  }
);

// POST Toggle screen pause/resume
router.post(
  '/:id/toggle-pause',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      ((p.permissions.tabs.screens && p.permissions.actions.screens.togglePause) ||
        (p.permissions.tabs.dashboard && p.permissions.actions.dashboard.quickControls && p.permissions.actions.screens.togglePause) ||
        (p.permissions.tabs.liveFeeds && p.permissions.actions.liveFeeds.controlScreen && p.permissions.actions.screens.togglePause)),
    'You do not have permission to pause or resume this screen.'
  ),
  (req: Request, res: Response) => {
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }
    const newPaused = !screen.isPaused;
    const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
    const updated = screenRepo.update(screen.id, { isPaused: newPaused });

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
    }
    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, screen, screen.id)
    );

    auditRepo.log('TOGGLE_PAUSE', 'Screen', screen.id, `Toggled playback pause: ${newPaused ? 'PAUSED' : 'RESUMED'}`);
    return res.json({ success: true, isPaused: newPaused, screen: updated });
  }
);

// POST Update screen hardware power state
router.post(
  '/:id/power',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) &&
      ((p.permissions.tabs.screens && p.permissions.actions.screens.togglePower) ||
        (p.permissions.tabs.dashboard && p.permissions.actions.dashboard.quickControls && p.permissions.actions.screens.togglePower) ||
        (p.permissions.tabs.liveFeeds && p.permissions.actions.liveFeeds.controlScreen && p.permissions.actions.screens.togglePower)),
    'You do not have permission to change power state for this screen.'
  ),
  (req: Request, res: Response) => {
    const { state } = req.body;
    const screen = screenRepo.getById(req.params.id);
    if (!screen) {
      return res.status(404).json({ success: false, message: 'Screen not found' });
    }

    const powerState = state === 'off' ? 'off' : 'on';
    const newTargetVersion = screenRepo.incrementTargetConfigVersion(screen.id);
    const updated = screenRepo.update(screen.id, { powerState });

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config, targetConfigVersion: newTargetVersion });
    }
    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, screen, screen.id)
    );

    auditRepo.log('POWER_STATE', 'Screen', screen.id, `Set screen power state to ${powerState}`);
    tvLogRepo.log({
      screenId: screen.id,
      screenName: screen.name,
      departmentId: screen.departmentId,
      eventType: powerState === 'off' ? 'TV_SLEEP' : 'TV_WAKE',
      severity: 'info',
      category: 'power',
      details:
        powerState === 'off'
          ? `Dashboard put "${screen.name}" into Sleep / Standby mode.`
          : `Dashboard woke "${screen.name}" back ON from Sleep / Standby mode.`,
    });
    emitAdminEvent(
      'tv-logs:changed',
      { screenId: screen.id },
      (p) => Boolean(p.permissions.tabs.audit && canAccessScreenSocketTelemetry(p, screen, screen.id))
    );
    return res.json({ success: true, powerState, screen: updated });
  }
);

// Backwards-compatible convenience routes routing to the formal Command Lifecycle
router.post(
  ['/:id/refresh', '/:id/sync'],
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) && checkCommandPermission(p, 'SYNC_CONFIG').allowed,
    'You do not have permission to sync this screen.'
  ),
  async (req: Request, res: Response) => {
    const command = await commandService.dispatchCommand(req.params.id, 'SYNC_CONFIG');
    return res.json({ success: true, message: 'Sync config command dispatched', command });
  }
);

router.post(
  '/:id/reload-queue',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) && checkCommandPermission(p, 'RELOAD_QUEUE').allowed,
    'You do not have permission to reload queue on this screen.'
  ),
  async (req: Request, res: Response) => {
    const command = await commandService.dispatchCommand(req.params.id, 'RELOAD_QUEUE');
    return res.json({ success: true, message: 'Reload queue command dispatched', command });
  }
);

router.post(
  ['/:id/restart-player', '/:id/restart'],
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) && checkCommandPermission(p, 'RESTART_PLAYER').allowed,
    'You do not have permission to restart player on this screen.'
  ),
  async (req: Request, res: Response) => {
    const command = await commandService.dispatchCommand(req.params.id, 'RESTART_PLAYER');
    return res.json({ success: true, message: 'Restart player command dispatched', command });
  }
);

router.post(
  '/:id/clear-cache',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) && checkCommandPermission(p, 'CLEAR_CACHE').allowed,
    'You do not have permission to clear cache on this screen.'
  ),
  async (req: Request, res: Response) => {
    const command = await commandService.dispatchCommand(req.params.id, 'CLEAR_CACHE');
    return res.json({ success: true, message: 'Clear cache command dispatched', command });
  }
);

router.post(
  '/:id/request-snapshot',
  authorize(
    (p, req) =>
      checkScreenScopeById(p, req.params.id) && checkCommandPermission(p, 'TAKE_SNAPSHOT').allowed,
    'You do not have permission to capture snapshot on this screen.'
  ),
  async (req: Request, res: Response) => {
    const command = await commandService.dispatchCommand(req.params.id, 'TAKE_SNAPSHOT');
    return res.json({ success: true, message: 'Snapshot command dispatched', command });
  }
);

export default router;
