import { Router, Request, Response } from 'express';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import { authorize } from '../services/authService';
import { EmergencyAnnouncement } from '../types';
import {
  canControlEmergencyVoice,
  canDismissEmergencyAnnouncement,
  canViewScreens,
  hasDepartmentAccess,
  hasScreenAccess,
  isEmergencyVisibleToUser,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';

const router = Router();
let autoDismissTimer: NodeJS.Timeout | null = null;

function isScreenTargetedByEmergency(
  screen: { id: string; departmentId: string },
  announcement: { targetType?: string; targetIds?: string[] }
): boolean {
  const targetIds = Array.isArray(announcement.targetIds) ? announcement.targetIds : ['all'];
  if (!announcement.targetType || announcement.targetType === 'ALL' || targetIds.includes('all')) {
    return true;
  }
  if (announcement.targetType === 'DEPARTMENT') {
    return targetIds.includes(screen.departmentId);
  }
  if (announcement.targetType === 'SCREEN') {
    return targetIds.includes(screen.id);
  }
  return false;
}

function broadcastVoiceControlEvents(
  updated: EmergencyAnnouncement,
  voiceControlPayload: Record<string, any>
) {
  if (!io) return;
  const allScreens = screenRepo.getAll();
  allScreens.forEach((s) => {
    if (!isScreenTargetedByEmergency(s, updated)) return;
    try {
      io!.to(`screen:${s.id}`).emit('emergency:voice_control', voiceControlPayload);
    } catch {}
  });
  emitAdminEvent(
    'emergency:update',
    { announcement: updated },
    (p) =>
      (p.permissions.tabs.emergency || p.permissions.tabs.dashboard) &&
      isEmergencyVisibleToUser(p, updated, allScreens)
  );
  emitAdminEvent(
    'emergency:voice_control',
    voiceControlPayload,
    (p) =>
      (p.permissions.tabs.emergency || p.permissions.tabs.dashboard) &&
      isEmergencyVisibleToUser(p, updated, allScreens)
  );
}

// Helper to push dismiss to all screens
function dismissActiveEmergency() {
  if (autoDismissTimer) {
    clearTimeout(autoDismissTimer);
    autoDismissTimer = null;
  }
  emergencyRepo.clearActive();

  if (io) {
    // Emit emergency updates ONLY to registered TV display rooms and authorized admin sockets
    const allScreens = screenRepo.getAll();
    allScreens.forEach((s) => {
      try {
        io.to(`screen:${s.id}`).emit('emergency:update', { announcement: null });
        io.to(`screen:${s.id}`).emit('emergency:dismiss', {});
        const config = resolverService.resolveScreenConfig(s.id);
        io.to(`screen:${s.id}`).emit('config:update', { config });
      } catch {}
    });
    emitAdminEvent(
      'emergency:dismiss',
      {},
      (p) => p.permissions.tabs.emergency || p.permissions.tabs.dashboard || p.permissions.tabs.liveFeeds
    );
    emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
  }

  auditRepo.log('EMERGENCY_DISMISSED', 'Emergency', 'ALL', 'Active emergency announcement dismissed');
}

// GET current active emergency announcement
router.get(
  '/',
  authorize(
    (p) =>
      p.permissions.tabs.emergency ||
      p.permissions.tabs.dashboard ||
      p.permissions.tabs.liveFeeds ||
      p.permissions.tabs.screens,
    'You do not have permission to view emergency status.'
  ),
  (req: Request, res: Response) => {
    const { screenId, departmentId } = req.query;
    const raw = emergencyRepo.getActive(screenId as string, departmentId as string);
    const announcement =
      raw && isEmergencyVisibleToUser(req.authUser!, raw, screenRepo.getAll()) ? raw : null;
    return res.json({ success: true, announcement });
  }
);

// GET all past and present emergency announcements
router.get(
  '/history',
  authorize(
    (p) => p.permissions.tabs.emergency && p.permissions.actions.emergency.viewHistory,
    'You do not have permission to view emergency history.'
  ),
  (req: Request, res: Response) => {
    const allScreens = screenRepo.getAll();
    const announcements = emergencyRepo
      .getAll()
      .filter((a) => isEmergencyVisibleToUser(req.authUser!, a, allScreens));
    return res.json({ success: true, announcements });
  }
);

// POST Broadcast emergency announcement with targeted scope
router.post(
  '/broadcast',
  authorize((p) => p.permissions.tabs.emergency, 'You do not have permission to broadcast emergency alerts.'),
  (req: Request, res: Response) => {
    const {
      title,
      message,
      severity,
      displayMode,
      targetType,
      targetIds,
      highlightScreen,
      playBeep,
      useTts,
      durationSeconds,
      language,
      textHindi,
      textEnglish,
      repeatEnabled,
      repeatIntervalSeconds,
      emergencyVolume,
    } = req.body;

    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required' });
    }

    const user = req.authUser!;
    const canAudio = user.isSuperAdmin || user.permissions.actions.emergency.audioControls;
    const finalPlayBeep = canAudio ? (playBeep !== undefined ? !!playBeep : true) : true;
    const finalUseTts = canAudio ? (useTts !== undefined ? !!useTts : true) : true;
    const finalEmergencyVolume = canAudio && typeof emergencyVolume === 'number'
      ? Math.max(0, Math.min(100, emergencyVolume))
      : 100;
    const finalRepeatEnabled = canAudio ? (repeatEnabled !== undefined ? !!repeatEnabled : true) : true;
    const finalRepeatInterval = canAudio && typeof repeatIntervalSeconds === 'number'
      ? Math.max(15, repeatIntervalSeconds)
      : 60;
    const finalLanguage: 'hi' | 'en' | 'both' =
      language === 'hi' || language === 'en' || language === 'both' ? language : 'both';
    const resolvedTargetType: 'ALL' | 'DEPARTMENT' | 'SCREEN' =
      targetType === 'DEPARTMENT' || targetType === 'SCREEN' ? targetType : 'ALL';
    const resolvedTargetIds: string[] =
      Array.isArray(targetIds) && targetIds.length > 0 ? targetIds : ['all'];

    if (!user.isSuperAdmin) {
      const eActions = user.permissions.actions.emergency;
      if (resolvedTargetType === 'ALL' || resolvedTargetIds.includes('all')) {
        if (!eActions.broadcastAllTvs) {
          return res.status(403).json({
            success: false,
            message: 'Hospital-wide emergency broadcast permission is required to target All TVs.',
          });
        }
      } else {
        if (!eActions.broadcastScoped) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to send scoped emergency alerts.',
          });
        }
        for (const tid of resolvedTargetIds) {
          if (resolvedTargetType === 'DEPARTMENT') {
            if (!hasDepartmentAccess(user, tid)) {
              return res.status(403).json({
                success: false,
                message: `Department target ${tid} is outside your permitted scope.`,
              });
            }
          } else {
            const scr = screenRepo.getById(tid) || null;
            if (!hasScreenAccess(user, scr, tid)) {
              return res.status(403).json({
                success: false,
                message: `Screen target ${tid} is outside your permitted scope.`,
              });
            }
          }
        }
      }
    }

    if (autoDismissTimer) {
      clearTimeout(autoDismissTimer);
      autoDismissTimer = null;
    }

    // Deactivate any prior active emergency so it never resurrects if the replacement expires or narrows scope
    emergencyRepo.clearActive();

    const id = `EMERG-${Date.now().toString(36).toUpperCase()}`;
    const parsedDuration = durationSeconds ? Number(durationSeconds) : undefined;

    const announcement = emergencyRepo.create({
      id,
      title: title.trim(),
      message: message.trim(),
      severity: severity || 'critical',
      displayMode: displayMode || 'takeover',
      targetType: resolvedTargetType,
      targetIds: resolvedTargetIds,
      highlightScreen: highlightScreen !== undefined ? !!highlightScreen : true,
      playBeep: finalPlayBeep,
      useTts: finalUseTts,
      language: finalLanguage,
      textHindi: textHindi ? String(textHindi).trim() : undefined,
      textEnglish: textEnglish ? String(textEnglish).trim() : undefined,
      repeatEnabled: finalRepeatEnabled,
      repeatIntervalSeconds: finalRepeatInterval,
      emergencyVolume: finalEmergencyVolume,
      durationSeconds: parsedDuration,
    });

    if (io) {
      const allScreens = screenRepo.getAll();
      allScreens.forEach((s) => {
        try {
          if (isScreenTargetedByEmergency(s, announcement)) {
            io!.to(`screen:${s.id}`).emit('emergency:update', { announcement });
          } else {
            io!.to(`screen:${s.id}`).emit('emergency:dismiss', {});
          }
          const config = resolverService.resolveScreenConfig(s.id);
          io!.to(`screen:${s.id}`).emit('config:update', { config });
        } catch {}
      });
      emitAdminEvent(
        'emergency:broadcast',
        { announcement },
        (p) =>
          (p.permissions.tabs.emergency || p.permissions.tabs.dashboard) &&
          isEmergencyVisibleToUser(p, announcement, allScreens)
      );
      emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
    }

    if (parsedDuration && parsedDuration > 0) {
      autoDismissTimer = setTimeout(() => {
        const current = emergencyRepo.getActive();
        if (current && current.id === announcement.id) {
          dismissActiveEmergency();
        }
      }, parsedDuration * 1000);
    }

    auditRepo.log('EMERGENCY_BROADCAST', 'Emergency', id, `Triggered emergency: ${title} (${resolvedTargetType})`);
    return res.json({ success: true, announcement });
  }
);

// DELETE / POST clear active emergency
router.delete(
  '/',
  authorize(
    (p) =>
      p.permissions.tabs.emergency &&
      (p.permissions.actions.emergency.dismissScoped || p.permissions.actions.emergency.dismissAll),
    'You do not have permission to dismiss emergency broadcasts.'
  ),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (active) {
      const check = canDismissEmergencyAnnouncement(req.authUser!, active, screenRepo.getAll());
      if (!check.allowed) {
        return res.status(403).json({ success: false, message: check.reason });
      }
    }
    dismissActiveEmergency();
    return res.json({ success: true, message: 'Emergency cleared successfully' });
  }
);

router.post(
  '/dismiss',
  authorize(
    (p) =>
      p.permissions.tabs.emergency &&
      (p.permissions.actions.emergency.dismissScoped || p.permissions.actions.emergency.dismissAll),
    'You do not have permission to dismiss emergency broadcasts.'
  ),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (active) {
      const check = canDismissEmergencyAnnouncement(req.authUser!, active, screenRepo.getAll());
      if (!check.allowed) {
        return res.status(403).json({ success: false, message: check.reason });
      }
    }
    dismissActiveEmergency();
    return res.json({ success: true, message: 'Emergency dismissed' });
  }
);

// POST /api/emergency/speak-now
router.post(
  '/speak-now',
  authorize((p) => p.permissions.tabs.emergency, 'You do not have permission to control emergency alerts.'),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (!active) {
      return res.status(404).json({ success: false, message: 'No active emergency announcement to speak.' });
    }
    const check = canControlEmergencyVoice(req.authUser!, active, screenRepo.getAll());
    if (!check.allowed) {
      return res.status(403).json({ success: false, message: check.reason });
    }

    const updated = emergencyRepo.bumpVersion(active.id);
    if (!updated) {
      return res.status(500).json({ success: false, message: 'Failed to trigger speak now.' });
    }

    broadcastVoiceControlEvents(updated, {
      action: 'speak_now',
      emergencyId: updated.id,
      version: updated.version,
    });

    auditRepo.log('EMERGENCY_VOICE_SPEAK_NOW', 'Emergency', updated.id, `Triggered emergency Speak Now (v${updated.version})`);
    return res.json({ success: true, announcement: updated });
  }
);

// POST /api/emergency/stop-voice
router.post(
  '/stop-voice',
  authorize((p) => p.permissions.tabs.emergency, 'You do not have permission to control emergency alerts.'),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (!active) {
      return res.status(404).json({ success: false, message: 'No active emergency announcement.' });
    }
    const check = canControlEmergencyVoice(req.authUser!, active, screenRepo.getAll());
    if (!check.allowed) {
      return res.status(403).json({ success: false, message: check.reason });
    }

    const updated = emergencyRepo.updateVoiceState(active.id, { voiceStopped: true });
    if (!updated) {
      return res.status(500).json({ success: false, message: 'Failed to stop emergency voice.' });
    }

    broadcastVoiceControlEvents(updated, {
      action: 'stop_voice',
      emergencyId: updated.id,
      version: updated.version,
    });

    auditRepo.log('EMERGENCY_VOICE_STOP', 'Emergency', updated.id, 'Stopped voice playback for active emergency');
    return res.json({ success: true, announcement: updated });
  }
);

// POST /api/emergency/resume-voice
router.post(
  '/resume-voice',
  authorize((p) => p.permissions.tabs.emergency, 'You do not have permission to control emergency alerts.'),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (!active) {
      return res.status(404).json({ success: false, message: 'No active emergency announcement.' });
    }
    const check = canControlEmergencyVoice(req.authUser!, active, screenRepo.getAll());
    if (!check.allowed) {
      return res.status(403).json({ success: false, message: check.reason });
    }

    const updated = emergencyRepo.updateVoiceState(active.id, { voiceStopped: false });
    if (!updated) {
      return res.status(500).json({ success: false, message: 'Failed to resume emergency voice.' });
    }

    broadcastVoiceControlEvents(updated, {
      action: 'resume_voice',
      emergencyId: updated.id,
      version: updated.version,
    });

    auditRepo.log('EMERGENCY_VOICE_RESUME', 'Emergency', updated.id, 'Resumed voice playback for active emergency');
    return res.json({ success: true, announcement: updated });
  }
);

// POST /api/emergency/repeat-interval
router.post(
  '/repeat-interval',
  authorize((p) => p.permissions.tabs.emergency, 'You do not have permission to control emergency alerts.'),
  (req: Request, res: Response) => {
    const active = emergencyRepo.getActive();
    if (!active) {
      return res.status(404).json({ success: false, message: 'No active emergency announcement.' });
    }
    const check = canControlEmergencyVoice(req.authUser!, active, screenRepo.getAll());
    if (!check.allowed) {
      return res.status(403).json({ success: false, message: check.reason });
    }

    const { repeatIntervalSeconds, repeatEnabled } = req.body;
    const parsedInterval = typeof repeatIntervalSeconds === 'number' ? Math.max(15, repeatIntervalSeconds) : undefined;
    const parsedEnabled = typeof repeatEnabled === 'boolean' ? repeatEnabled : undefined;

    const updated = emergencyRepo.updateVoiceState(active.id, {
      repeatIntervalSeconds: parsedInterval,
      repeatEnabled: parsedEnabled,
    });
    if (!updated) {
      return res.status(500).json({ success: false, message: 'Failed to update repeat interval.' });
    }

    broadcastVoiceControlEvents(updated, {
      action: 'update_repeat',
      emergencyId: updated.id,
      repeatIntervalSeconds: updated.repeatIntervalSeconds,
      repeatEnabled: updated.repeatEnabled,
      version: updated.version,
    });

    auditRepo.log(
      'EMERGENCY_VOICE_REPEAT_UPDATED',
      'Emergency',
      updated.id,
      `Updated repeat interval to ${updated.repeatIntervalSeconds}s (enabled: ${updated.repeatEnabled})`
    );
    return res.json({ success: true, announcement: updated });
  }
);

export default router;
