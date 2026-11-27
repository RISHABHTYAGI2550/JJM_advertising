import { Router, Request, Response } from 'express';
import { screenRepo } from '../db/repositories/screenRepository';
import { commandRepo } from '../db/repositories/commandRepository';
import { auditRepo, playlistRepo } from '../db/repositories/miscRepositories';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { pairingService } from '../services/pairingService';
import { resolverService } from '../services/resolverService';
import { commandService } from '../services/commandService';
import { healthMonitor } from '../services/healthMonitor';
import { settingsRepo } from '../db/repositories/settingsRepository';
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
      playlistId: playlistId || 'PL-DEFAULT',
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
    const updated = screenRepo.update(screen.id, { isPaused: newPaused });

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config });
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
    const updated = screenRepo.update(screen.id, { powerState });

    if (io) {
      const config = resolverService.resolveScreenConfig(screen.id);
      io.to(`screen:${screen.id}`).emit('config:update', { config });
    }
    emitAdminEvent('screens:changed', undefined, (p) =>
      canAccessScreenSocketTelemetry(p, screen, screen.id)
    );

    auditRepo.log('POWER_STATE', 'Screen', screen.id, `Set screen power state to ${powerState}`);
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
