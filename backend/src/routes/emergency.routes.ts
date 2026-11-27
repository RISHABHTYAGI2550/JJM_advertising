import { Router, Request, Response } from 'express';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import { authorize } from '../services/authService';
import {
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
    } = req.body;

    if (!title || !message) {
      return res.status(400).json({ success: false, message: 'Title and message are required' });
    }

    const user = req.authUser!;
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
      playBeep: playBeep !== undefined ? !!playBeep : true,
      useTts: useTts !== undefined ? !!useTts : true,
      durationSeconds: parsedDuration,
    });

    if (io) {
      const allScreens = screenRepo.getAll();
      allScreens.forEach((s) => {
        try {
          io.to(`screen:${s.id}`).emit('emergency:update', { announcement });
          const config = resolverService.resolveScreenConfig(s.id);
          io.to(`screen:${s.id}`).emit('config:update', { config });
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

export default router;
