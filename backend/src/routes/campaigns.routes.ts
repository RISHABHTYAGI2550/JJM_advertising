import { Router, Request, Response } from 'express';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { playlistRepo, auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import { settingsRepo } from '../db/repositories/settingsRepository';
import { authorize } from '../services/authService';
import {
  canViewCampaigns,
  canViewScreens,
  filterCampaignsForUser,
  findCampaignOutOfScopeReason,
  hasCampaignAccess,
  hasDepartmentAccess,
  hasMediaAccess,
  hasPlaylistAccess,
  hasScreenAccess,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';
import { AuthPrincipal } from '../types';

const router = Router();

const ALLOWED_CAMPAIGN_FIELDS = new Set([
  'name',
  'description',
  'type',
  'contentType',
  'targetIds',
  'mediaId',
  'mediaUrl',
  'playlistId',
  'priority',
  'intervalMinutes',
  'displayDurationSeconds',
  'videoMuted',
  'daysOfWeek',
  'startDate',
  'endDate',
  'startTime',
  'endTime',
  'status',
]);

type NormalizedTargetsResult =
  | { ok: true; type: 'global' | 'department' | 'screen' | 'emergency'; targetIds: string[] }
  | { ok: false; message: string };

function normalizeAndValidateCampaignTargets(
  rawType: unknown,
  rawTargetIds: unknown
): NormalizedTargetsResult {
  const effectiveType = typeof rawType === 'string' && rawType.trim() ? rawType.trim() : 'global';
  if (
    effectiveType !== 'global' &&
    effectiveType !== 'department' &&
    effectiveType !== 'screen' &&
    effectiveType !== 'emergency'
  ) {
    return { ok: false, message: `Unsupported campaign target type: ${effectiveType}` };
  }

  if (effectiveType === 'global') {
    return { ok: true, type: 'global', targetIds: ['all'] };
  }

  if (!Array.isArray(rawTargetIds)) {
    return {
      ok: false,
      message:
        effectiveType === 'department'
          ? 'Please select at least one department.'
          : effectiveType === 'screen'
          ? 'Please select at least one screen.'
          : 'Invalid campaign target list.',
    };
  }

  const cleaned = [
    ...new Set(
      rawTargetIds
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean)
    ),
  ];

  if (effectiveType === 'emergency' && cleaned.some((t) => t.toLowerCase() === 'all')) {
    return { ok: true, type: 'emergency', targetIds: ['all'] };
  }

  if (cleaned.length === 0) {
    return {
      ok: false,
      message:
        effectiveType === 'department'
          ? 'Please select at least one department.'
          : effectiveType === 'screen'
          ? 'Please select at least one screen.'
          : 'Please select at least one target.',
    };
  }

  if (cleaned.some((t) => t.toLowerCase() === 'all')) {
    return {
      ok: false,
      message:
        effectiveType === 'department'
          ? 'Department campaign cannot target All TVs.'
          : 'Single Screen campaign cannot target All TVs.',
    };
  }

  for (const cleanTarget of cleaned) {
    const matchedDept = departmentRepo.getById(cleanTarget);
    const matchedScreen = screenRepo.getById(cleanTarget);

    if (effectiveType === 'department') {
      if (matchedScreen || cleanTarget.startsWith('SCR-')) {
        return {
          ok: false,
          message: `Screen ID "${cleanTarget}" cannot be used for a Department-targeted campaign.`,
        };
      }
      if (!matchedDept) {
        return { ok: false, message: `Selected department "${cleanTarget}" does not exist.` };
      }
    } else if (effectiveType === 'screen') {
      if (matchedDept || cleanTarget.startsWith('DEP-')) {
        return {
          ok: false,
          message: `Department ID "${cleanTarget}" cannot be used for a Single Screen-targeted campaign.`,
        };
      }
      if (!matchedScreen) {
        return { ok: false, message: `Selected screen "${cleanTarget}" does not exist.` };
      }
    }
  }

  return { ok: true, type: effectiveType, targetIds: cleaned };
}

function validateCampaignTargets(
  actor: AuthPrincipal,
  type: string | undefined,
  targetIds: any
): string | null {
  if (actor.isSuperAdmin) return null;
  const effectiveType = type || 'global';
  const list: string[] = Array.isArray(targetIds) && targetIds.length > 0 ? targetIds : ['all'];

  const canTargetAll = Boolean(
    (actor.permissions.tabs.campaigns && actor.permissions.actions.campaigns.targetAllTvs) ||
      (actor.permissions.tabs.dashboard && actor.permissions.actions.dashboard.broadcastAllTvsTarget)
  );
  const canTargetDept = Boolean(
    (actor.permissions.tabs.campaigns && actor.permissions.actions.campaigns.targetDepartments) ||
      (actor.permissions.tabs.dashboard && actor.permissions.actions.dashboard.broadcastDeptTarget)
  );
  const canTargetScreen = Boolean(
    (actor.permissions.tabs.campaigns && actor.permissions.actions.campaigns.targetScreens) ||
      (actor.permissions.tabs.dashboard && actor.permissions.actions.dashboard.broadcastScreenTarget)
  );

  if (effectiveType === 'global' || list.some((t) => String(t).toLowerCase() === 'all')) {
    if (!canTargetAll) {
      return 'You do not have permission to target All TVs globally.';
    }
    return null;
  }

  for (const t of list) {
    if (typeof t !== 'string' || !t.trim()) {
      return 'Invalid campaign target ID.';
    }
    const cleanTarget = t.trim();
    const matchedDept = departmentRepo.getById(cleanTarget);
    const matchedScreen = screenRepo.getById(cleanTarget);
    const isDeptTarget =
      effectiveType === 'department' ||
      (!matchedScreen && (Boolean(matchedDept) || cleanTarget.startsWith('DEP-')));
    const isScreenTarget =
      effectiveType === 'screen' ||
      (!matchedDept && (Boolean(matchedScreen) || cleanTarget.startsWith('SCR-')));

    if (isDeptTarget) {
      if (!canTargetDept) {
        return 'You do not have permission to target departments.';
      }
      if (!hasDepartmentAccess(actor, cleanTarget)) {
        return `You do not have scope access to department ${cleanTarget}.`;
      }
    } else if (isScreenTarget) {
      if (!canTargetScreen) {
        return 'You do not have permission to target individual screens.';
      }
      if (!hasScreenAccess(actor, matchedScreen || null, cleanTarget)) {
        return `You do not have scope access to screen ${cleanTarget}.`;
      }
    } else {
      return 'Invalid campaign target identifier.';
    }
  }

  return null;
}

// POST One-click global broadcast to all screens
router.post(
  '/broadcast-global',
  authorize(
    (p) =>
      (p.permissions.tabs.campaigns && p.permissions.actions.campaigns.globalBroadcast) ||
      p.permissions.actions.header.broadcastAllTvsBtn ||
      (p.permissions.tabs.dashboard &&
        (p.permissions.actions.dashboard.oneClickBroadcastBtn ||
          (p.permissions.actions.dashboard.broadcastWidget && p.permissions.actions.dashboard.broadcastAllTvsTarget))),
    'You do not have permission to broadcast globally to all TVs.'
  ),
  (req: Request, res: Response) => {
    const { name, mediaId, mediaUrl, priority, duration } = req.body;
    if (!name && !mediaId && !mediaUrl) {
      return res.status(400).json({ success: false, message: 'Name and media are required' });
    }

    const actor = req.authUser!;
    if (!actor.isSuperAdmin && mediaId) {
      const m = mediaRepo.getById(mediaId) || null;
      if (!hasMediaAccess(actor, m)) {
        return res.status(403).json({ success: false, message: 'You do not have scope access to the selected media.' });
      }
    }

    const media = mediaId ? mediaRepo.getById(mediaId) : undefined;
    const finalMediaUrl = mediaUrl || media?.url;
    const campaignName = name || `Global Broadcast - ${new Date().toLocaleTimeString()}`;

    const isVideo = media?.type === 'video' || (finalMediaUrl && (finalMediaUrl.endsWith('.mp4') || finalMediaUrl.endsWith('.webm')));
    const campaign = campaignRepo.create({
      name: campaignName as string,
      description: 'One-click global broadcast to all hospital TVs',
      type: 'global',
      contentType: isVideo ? 'single_video_only' : 'single_image_only',
      targetIds: ['all'],
      mediaId: mediaId as string | undefined,
      mediaUrl: finalMediaUrl as string | undefined,
      priority: priority ? parseInt(priority as string, 10) : 95,
      intervalMinutes: 1,
      displayDurationSeconds: duration
        ? parseInt(duration as string, 10)
        : (media?.duration ?? settingsRepo.getSettings().defaultAdDuration),
      videoMuted: true,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      status: 'active',
      createdBy: actor.userId,
    } as any);

    screenRepo.incrementAllTargetConfigVersions();

    if (io) {
      screenRepo.getAll().forEach((s) => {
        try {
          const config = resolverService.resolveScreenConfig(s.id);
          io.to(`screen:${s.id}`).emit('config:update', { config, targetConfigVersion: config.configVersion });
        } catch (_) {}
      });
    }
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));

    const totalScreens = screenRepo.getAll().length;
    auditRepo.log('GLOBAL_BROADCAST', 'Campaign', campaign.id, `Dispatched one-click global broadcast to ${totalScreens} screens`);
    return res.status(201).json({ success: true, campaign, dispatchedScreens: totalScreens });
  }
);

// GET all campaigns
router.get(
  '/',
  authorize((p) => canViewCampaigns(p), 'You do not have permission to view campaigns.'),
  (req: Request, res: Response) => {
    const campaigns = filterCampaignsForUser(req.authUser!, campaignRepo.getAll());
    return res.json({ success: true, campaigns });
  }
);

// GET campaign by ID
router.get(
  '/:id',
  authorize((p) => canViewCampaigns(p), 'You do not have permission to view this campaign.'),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const campaign = campaignRepo.getById(req.params.id);
    if (!campaign) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have permission to view this campaign.' });
      }
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }
    if (!hasCampaignAccess(actor, campaign)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to view this campaign.' });
    }
    return res.json({ success: true, campaign });
  }
);

// POST Create new campaign
router.post(
  '/',
  authorize(
    (p) =>
      (p.permissions.tabs.campaigns &&
        (p.permissions.actions.campaigns.create || p.permissions.actions.campaigns.duplicate)) ||
      (p.permissions.tabs.dashboard && p.permissions.actions.dashboard.broadcastWidget),
    'You do not have permission to create campaigns.'
  ),
  (req: Request, res: Response) => {
    const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(rawBody).filter((k) => !ALLOWED_CAMPAIGN_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed campaign field(s): ${unknownFields.join(', ')}`,
      });
    }

    const {
      name,
      description,
      type,
      contentType,
      targetIds,
      mediaId,
      mediaUrl,
      playlistId,
      priority,
      intervalMinutes,
      displayDurationSeconds,
      videoMuted,
      daysOfWeek,
      startDate,
      endDate,
      startTime,
      endTime,
    } = rawBody;

    if (!name) {
      return res.status(400).json({ success: false, message: 'Campaign name is required' });
    }

    const actor = req.authUser!;
    const normalizedTargets = normalizeAndValidateCampaignTargets(type, targetIds);
    if (!normalizedTargets.ok) {
      return res.status(400).json({ success: false, message: normalizedTargets.message });
    }

    if (!actor.isSuperAdmin) {
      const targetErr = validateCampaignTargets(actor, normalizedTargets.type, normalizedTargets.targetIds);
      if (targetErr) {
        return res.status(403).json({ success: false, message: targetErr });
      }
      if (mediaId && !hasMediaAccess(actor, mediaRepo.getById(mediaId) || null)) {
        return res.status(403).json({ success: false, message: 'You do not have scope access to the selected media.' });
      }
      if (playlistId && !hasPlaylistAccess(actor, playlistRepo.getById(playlistId) || null)) {
        return res.status(403).json({ success: false, message: 'You do not have scope access to the selected playlist.' });
      }
      const hasSchedulePerm = Boolean(
        actor.permissions.tabs.campaigns && actor.permissions.actions.campaigns.scheduleAndPriorityFields
      );
      if (!hasSchedulePerm && (startDate || endDate || startTime || endTime)) {
        return res.status(403).json({ success: false, message: 'No permission to set campaign schedule windows.' });
      }
    }

    const campaign = campaignRepo.create({
      name,
      description: description || '',
      type: normalizedTargets.type,
      contentType: contentType || 'single_image',
      targetIds: normalizedTargets.targetIds,
      mediaId,
      mediaUrl,
      playlistId,
      priority: priority ? parseInt(priority as string, 10) : 50,
      intervalMinutes: intervalMinutes ? parseInt(intervalMinutes as string, 10) : 3,
      displayDurationSeconds: displayDurationSeconds
        ? parseInt(displayDurationSeconds as string, 10)
        : settingsRepo.getSettings().defaultAdDuration,
      videoMuted: videoMuted !== undefined ? !!videoMuted : true,
      daysOfWeek: Array.isArray(daysOfWeek) ? daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
      startDate,
      endDate,
      startTime,
      endTime,
      status: rawBody.status === 'draft' || rawBody.status === 'paused' ? 'paused' : 'active',
      createdBy: actor.userId,
    } as any);

    // Increment targetConfigVersion for targeted screens
    if (campaign.targetIds.includes('all') || campaign.type === 'global') {
      screenRepo.incrementAllTargetConfigVersions();
    } else {
      for (const t of campaign.targetIds) {
        if (campaign.type === 'department' || t.startsWith('DEP-') || departmentRepo.getById(t)) {
          screenRepo.incrementDepartmentTargetConfigVersions(t);
        } else if (campaign.type === 'screen' || t.startsWith('SCR-') || screenRepo.getById(t)) {
          screenRepo.incrementTargetConfigVersion(t);
        } else {
          screenRepo.incrementAllTargetConfigVersions();
        }
      }
    }

    // Push immediate config update over socket to affected screens
    if (io) {
      screenRepo.getAll().forEach(s => {
        try {
          const config = resolverService.resolveScreenConfig(s.id);
          io.to(`screen:${s.id}`).emit('config:update', { config, targetConfigVersion: config.configVersion });
        } catch (_) {}
      });
    }
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));

    auditRepo.log('CREATE_CAMPAIGN', 'Campaign', campaign.id, `Created campaign ${campaign.name}`);
    return res.status(201).json({ success: true, campaign });
  }
);

// PATCH Update campaign
router.patch(
  '/:id',
  authorize((p) => p.permissions.tabs.campaigns, 'You do not have permission to update this campaign.'),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(body).filter((k) => !ALLOWED_CAMPAIGN_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed campaign field(s): ${unknownFields.join(', ')}`,
      });
    }

    const existing = campaignRepo.getById(req.params.id);
    if (!existing) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have permission to update this campaign.' });
      }
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }

    if (!hasCampaignAccess(actor, existing)) {
      return res.status(403).json({ success: false, message: 'This campaign is outside your permitted scope.' });
    }

    const touchesTargets = body.type !== undefined || body.targetIds !== undefined;
    let normalizedPatch: Record<string, any> = { ...body };
    if (touchesTargets) {
      const nextType = body.type !== undefined ? body.type : existing.type;
      if (
        body.type !== undefined &&
        body.type !== existing.type &&
        nextType !== 'global' &&
        body.targetIds === undefined
      ) {
        return res.status(400).json({
          success: false,
          message:
            nextType === 'department'
              ? 'Please select at least one department when switching Target Scope.'
              : 'Please select at least one screen when switching Target Scope.',
        });
      }
      const nextTargetIds =
        nextType === 'global'
          ? ['all']
          : body.targetIds !== undefined
          ? body.targetIds
          : existing.targetIds;
      const normalizedTargets = normalizeAndValidateCampaignTargets(nextType, nextTargetIds);
      if (!normalizedTargets.ok) {
        return res.status(400).json({ success: false, message: normalizedTargets.message });
      }
      normalizedPatch = {
        ...normalizedPatch,
        type: normalizedTargets.type,
        targetIds: normalizedTargets.targetIds,
      };
    }

    if (!actor.isSuperAdmin) {
      const allScreens = screenRepo.getAll();
      const sharedReason = findCampaignOutOfScopeReason(actor, existing, allScreens, true);
      if (sharedReason) {
        return res.status(403).json({ success: false, message: sharedReason });
      }

      const cAct = actor.permissions.actions.campaigns;
      const keys = Object.keys(body).filter((k) => body[k] !== undefined);
      const isOnlyStatus = keys.length > 0 && keys.every((k) => k === 'status');

      if (isOnlyStatus) {
        if (!cAct.togglePause && !cAct.edit) {
          return res.status(403).json({ success: false, message: 'No permission to pause or resume campaigns.' });
        }
      } else {
        if (!cAct.edit) {
          return res.status(403).json({ success: false, message: 'No permission to edit campaigns.' });
        }
        if (touchesTargets) {
          const targetErr = validateCampaignTargets(
            actor,
            normalizedPatch.type ?? existing.type,
            normalizedPatch.targetIds ?? existing.targetIds
          );
          if (targetErr) {
            return res.status(403).json({ success: false, message: targetErr });
          }
        }
        if (body.mediaId && body.mediaId !== existing.mediaId && !hasMediaAccess(actor, mediaRepo.getById(body.mediaId) || null)) {
          return res.status(403).json({ success: false, message: 'You do not have scope access to the selected media.' });
        }
        if (body.playlistId && body.playlistId !== existing.playlistId && !hasPlaylistAccess(actor, playlistRepo.getById(body.playlistId) || null)) {
          return res.status(403).json({ success: false, message: 'You do not have scope access to the selected playlist.' });
        }
        const touchesScheduleOrPriority =
          (body.priority !== undefined && Number(body.priority) !== existing.priority) ||
          (body.intervalMinutes !== undefined && Number(body.intervalMinutes) !== existing.intervalMinutes) ||
          (body.displayDurationSeconds !== undefined && Number(body.displayDurationSeconds) !== existing.displayDurationSeconds) ||
          (body.startDate !== undefined && body.startDate !== existing.startDate) ||
          (body.endDate !== undefined && body.endDate !== existing.endDate) ||
          (body.startTime !== undefined && body.startTime !== existing.startTime) ||
          (body.endTime !== undefined && body.endTime !== existing.endTime) ||
          body.daysOfWeek !== undefined;
        if (touchesScheduleOrPriority && !cAct.scheduleAndPriorityFields) {
          return res.status(403).json({ success: false, message: 'No permission to modify campaign schedule or priority.' });
        }
      }
    }

    const campaign = campaignRepo.update(req.params.id, normalizedPatch);
    if (!campaign) {
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }

    // Increment targetConfigVersions
    screenRepo.incrementAllTargetConfigVersions();

    if (io) {
      screenRepo.getAll().forEach(s => {
        try {
          const config = resolverService.resolveScreenConfig(s.id);
          io.to(`screen:${s.id}`).emit('config:update', { config, targetConfigVersion: config.configVersion });
        } catch (_) {}
      });
    }
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));

    auditRepo.log('UPDATE_CAMPAIGN', 'Campaign', campaign.id, `Updated campaign ${campaign.name}`);
    return res.json({ success: true, campaign });
  }
);

// DELETE Campaign
router.delete(
  '/:id',
  authorize(
    (p) => p.permissions.tabs.campaigns && p.permissions.actions.campaigns.delete,
    'You do not have permission to delete this campaign.'
  ),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const existing = campaignRepo.getById(req.params.id);
    if (!existing) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have permission to delete this campaign.' });
      }
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }
    if (!hasCampaignAccess(actor, existing)) {
      return res.status(403).json({ success: false, message: 'This campaign is outside your permitted scope.' });
    }
    const sharedReason = findCampaignOutOfScopeReason(actor, existing, screenRepo.getAll(), true);
    if (sharedReason) {
      return res.status(403).json({ success: false, message: sharedReason });
    }

    const success = campaignRepo.delete(req.params.id);
    if (!success) {
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }

    screenRepo.incrementAllTargetConfigVersions();

    if (io) {
      screenRepo.getAll().forEach(s => {
        try {
          const config = resolverService.resolveScreenConfig(s.id);
          io.to(`screen:${s.id}`).emit('config:update', { config, targetConfigVersion: config.configVersion });
        } catch (_) {}
      });
    }
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));

    auditRepo.log('DELETE_CAMPAIGN', 'Campaign', req.params.id, `Deleted campaign ${req.params.id}`);
    return res.json({ success: true, message: 'Campaign deleted successfully' });
  }
);

export default router;
