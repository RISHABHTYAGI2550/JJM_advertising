import { Router, Request, Response } from 'express';
import {
  FloorConflictError,
  FloorNotFoundError,
  FloorValidationError,
  floorRepo,
} from '../db/repositories/floorRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { screenRepo } from '../db/repositories/screenRepository';
import { resolverService } from '../services/resolverService';
import { commandService } from '../services/commandService';
import { generateNoticeSpeechTexts } from '../services/noticeSpeech';
import { evaluateDoctorSchedule } from '../services/visitingHours';
import { getSystemNow } from '../utils/testClock';
import { authorize } from '../services/authService';
import {
  canViewDepartments,
  canViewFloors,
  canViewScreens,
  filterDepartmentsForUser,
  filterFloorsForUser,
  filterScreensForUser,
  hasDepartmentAccess,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';

const router = Router();

const pushConfigUpdatesForDepartments = (departmentIds: string[]): number => {
  const pushedScreenIds = new Set<string>();
  for (const deptId of departmentIds) {
    const deptScreens = screenRepo.getByDepartment(deptId);
    for (const scr of deptScreens) {
      if (pushedScreenIds.has(scr.id)) continue;
      pushedScreenIds.add(scr.id);
      const newTargetVersion = screenRepo.incrementTargetConfigVersion(scr.id);
      if (io) {
        const config = resolverService.resolveScreenConfig(scr.id);
        io.to(`screen:${scr.id}`).emit('config:update', {
          config,
          targetConfigVersion: newTargetVersion,
        });
      }
    }
  }
  return pushedScreenIds.size;
};

const handleFloorError = (res: Response, err: any, fallbackMessage: string) => {
  if (err instanceof FloorValidationError) {
    return res.status(400).json({
      success: false,
      message: err.message,
      code: err.code,
      pendingDepartmentIds: err.pendingDepartmentIds,
    });
  }
  if (err instanceof FloorConflictError) {
    return res.status(409).json({ success: false, message: err.message });
  }
  if (err instanceof FloorNotFoundError) {
    return res.status(404).json({ success: false, message: err.message });
  }
  if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.message?.includes('UNIQUE constraint failed')) {
    return res.status(409).json({ success: false, message: 'A floor with that name already exists.' });
  }
  return res.status(500).json({ success: false, message: err?.message || fallbackMessage });
};

router.get(
  '/',
  authorize(
    (p) => canViewFloors(p) || canViewDepartments(p),
    'You do not have permission to view floors.'
  ),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const visibleDepts = filterDepartmentsForUser(actor, departmentRepo.getAll());
    const floors = filterFloorsForUser(actor, floorRepo.getAll(), visibleDepts);
    return res.json({ success: true, floors });
  }
);

router.post(
  '/',
  authorize(
    (p) =>
      p.permissions.tabs.floorOverview &&
      p.permissions.innerTabs.floorOverview.manageFloors &&
      p.permissions.actions.floors.create,
    'You do not have permission to create floors.'
  ),
  (req: Request, res: Response) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    try {
      const floor = floorRepo.create(rawName);
      auditRepo.log('CREATE_FLOOR', 'Floor', floor.id, `Created floor "${floor.name}"`);
      emitAdminEvent(
        'floors:changed',
        undefined,
        (p) => p.permissions.tabs.floorOverview || canViewDepartments(p)
      );
      return res.status(201).json({ success: true, floor });
    } catch (err: any) {
      return handleFloorError(res, err, 'Failed to create floor.');
    }
  }
);

// Must stay before /:id routes
router.put(
  '/reorder',
  authorize(
    (p) =>
      p.permissions.tabs.floorOverview &&
      p.permissions.innerTabs.floorOverview.manageFloors &&
      p.permissions.actions.floors.reorder,
    'You do not have permission to reorder floors.'
  ),
  (req: Request, res: Response) => {
    const { floorIds } = req.body || {};
    try {
      const floors = floorRepo.reorder(floorIds);
      auditRepo.log(
        'REORDER_FLOORS',
        'Floor',
        'ALL',
        `Reordered floors: ${floors.map((f) => f.name).join(' > ')}`
      );
      emitAdminEvent(
        'floors:changed',
        undefined,
        (p) => p.permissions.tabs.floorOverview || canViewDepartments(p)
      );
      return res.json({ success: true, floors });
    } catch (err: any) {
      return handleFloorError(res, err, 'Failed to reorder floors.');
    }
  }
);

router.patch(
  '/:id',
  authorize(
    (p) =>
      p.permissions.tabs.floorOverview &&
      p.permissions.innerTabs.floorOverview.manageFloors &&
      p.permissions.actions.floors.rename,
    'You do not have permission to rename floors.'
  ),
  (req: Request, res: Response) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    try {
      const { floor, affectedDepartmentIds } = floorRepo.rename(req.params.id, rawName);
      const updatedScreensCount = pushConfigUpdatesForDepartments(affectedDepartmentIds);

      auditRepo.log(
        'RENAME_FLOOR',
        'Floor',
        floor.id,
        `Renamed floor to "${floor.name}" (${affectedDepartmentIds.length} department(s), ${updatedScreensCount} screen(s) updated)`
      );

      emitAdminEvent('floors:changed', undefined, (p) => p.permissions.tabs.floorOverview || canViewDepartments(p));
      emitAdminEvent('departments:changed', undefined, (p) => canViewDepartments(p));
      if (updatedScreensCount > 0) {
        emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
      }
      return res.json({ success: true, floor });
    } catch (err: any) {
      return handleFloorError(res, err, 'Failed to rename floor.');
    }
  }
);

router.delete(
  '/:id',
  authorize(
    (p) =>
      p.permissions.tabs.floorOverview &&
      p.permissions.innerTabs.floorOverview.manageFloors &&
      p.permissions.actions.floors.delete,
    'You do not have permission to delete floors.'
  ),
  (req: Request, res: Response) => {
    const user = req.authUser!;
    if (!user.isSuperAdmin) {
      const linked = departmentRepo.getAll().filter((d) => d.floorId === req.params.id);
      if (linked.some((d) => !hasDepartmentAccess(user, d.id))) {
        return res.status(403).json({
          success: false,
          message: 'Cannot delete a floor containing departments outside your permitted scope.',
        });
      }
    }

    const assignments = req.body?.assignments;
    try {
      const result = floorRepo.deleteWithAssignments(req.params.id, assignments);
      const affectedDeptIds = result.movedDepartments.map((m) => m.departmentId);
      const updatedScreensCount = pushConfigUpdatesForDepartments(affectedDeptIds);

      const moveSummary = result.movedDepartments.length
        ? ` Moved ${result.movedDepartments.length} department(s): ${result.movedDepartments
            .map((m) => `${m.departmentName} -> ${m.toFloorName}`)
            .join(', ')}.`
        : '';

      auditRepo.log(
        'DELETE_FLOOR',
        'Floor',
        result.deletedFloor.id,
        `Deleted floor "${result.deletedFloor.name}".${moveSummary}`
      );

      emitAdminEvent('floors:changed', undefined, (p) => p.permissions.tabs.floorOverview || canViewDepartments(p));
      if (result.movedDepartments.length > 0) {
        emitAdminEvent('departments:changed', undefined, (p) => canViewDepartments(p));
      }
      if (updatedScreensCount > 0) {
        emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
      }

      return res.json({
        success: true,
        deletedFloorId: result.deletedFloor.id,
        movedCount: result.movedDepartments.length,
      });
    } catch (err: any) {
      return handleFloorError(res, err, 'Failed to delete floor.');
    }
  }
);

// POST Bulk Sound Control for all allowed TVs on a Floor
router.post(
  '/:id/sound',
  authorize(
    (p) => Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.controlSound)),
    'You do not have permission to control sound on floors.'
  ),
  async (req: Request, res: Response) => {
    const floorId = req.params.id;
    const isUnassigned = floorId.toUpperCase() === 'UNASSIGNED';
    let floorName = 'Unassigned';

    let floorDepts: any[] = [];
    if (isUnassigned) {
      floorDepts = departmentRepo.getAll().filter((d) => !d.floorId || d.floorId.toUpperCase() === 'UNASSIGNED');
    } else {
      const fl = floorRepo.getById(floorId);
      if (!fl) {
        return res.status(404).json({ success: false, message: 'Floor not found' });
      }
      floorName = fl.name;
      floorDepts = departmentRepo.getAll().filter((d) => d.floorId === fl.id);
    }

    const { volume, muted } = req.body || {};
    if (
      (volume !== undefined && volume !== null && (typeof volume !== 'number' || volume < 0 || volume > 100)) ||
      (muted !== undefined && typeof muted !== 'boolean')
    ) {
      return res.status(400).json({ success: false, message: 'Invalid sound parameters. Volume must be 0-100 or null, muted must be boolean.' });
    }

    // Find all screens in these departments
    const allFloorScreens: any[] = [];
    for (const d of floorDepts) {
      const dScreens = screenRepo.getByDepartment(d.id);
      allFloorScreens.push(...dScreens);
    }

    const allowedScreens = filterScreensForUser(req.authUser!, allFloorScreens);
    const results: Array<{ screenId: string; screenName: string; status: 'applied' | 'pending-offline' | 'failed'; message?: string }> = [];
    let appliedCount = 0;
    let pendingOfflineCount = 0;
    let failedCount = 0;

    for (const screen of allowedScreens) {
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

    emitAdminEvent('screens:changed');
    auditRepo.log('SET_FLOOR_SOUND', 'Floor', floorId, `Set sound for ${allowedScreens.length} TVs on floor ${floorName}: volume=${volume ?? 'unchanged'}, muted=${muted ?? 'unchanged'}`);

    return res.json({
      success: true,
      floorId,
      floorName,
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

// POST Speak Notice for all TVs on a Floor
router.post(
  '/:id/speak-notice',
  authorize(
    (p) => Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.speakTemplate)),
    'You do not have permission to speak notices on floor TVs.'
  ),
  async (req: Request, res: Response) => {
    const floorId = req.params.id;
    let floorDepts: any[] = [];
    if (floorId.toUpperCase() === 'UNASSIGNED') {
      floorDepts = departmentRepo.getAll().filter((d) => !d.floorId || d.floorId.toUpperCase() === 'UNASSIGNED');
    } else {
      const fl = floorRepo.getById(floorId);
      if (!fl) {
        return res.status(404).json({ success: false, message: 'Floor not found' });
      }
      floorDepts = departmentRepo.getAll().filter((d) => d.floorId === fl.id);
    }

    const { language, repeatCount } = req.body || {};
    const lang: 'hi' | 'en' | 'both' = ['hi', 'en', 'both'].includes(language) ? language : 'both';
    const rep = Math.min(5, Math.max(1, Number(repeatCount) || 1));

    const allFloorScreens: any[] = [];
    for (const d of floorDepts) {
      const dScreens = screenRepo.getByDepartment(d.id);
      allFloorScreens.push(...dScreens);
    }

    const allowedScreens = filterScreensForUser(req.authUser!, allFloorScreens);
    let mutedCount = 0;
    let appliedCount = 0;
    let pendingOfflineCount = 0;
    let failedCount = 0;
    const results: Array<{ screenId: string; screenName: string; status: 'applied' | 'pending-offline' | 'failed'; message?: string; voiceWarning?: string }> = [];

    const expiresAt = Date.now() + 60000;

    for (const screen of allowedScreens) {
      const dept = floorDepts.find((d) => d.id === screen.departmentId) || departmentRepo.getById(screen.departmentId);
      if (!dept) continue;

      const evalResult = evaluateDoctorSchedule(dept, getSystemNow());
      const autoSpeech = generateNoticeSpeechTexts({
        status: evalResult.status,
        doctorName: dept.doctorName,
        departmentName: dept.name,
        leaveFrom: dept.leaveFrom,
        leaveTill: dept.leaveTill,
        leaveMessage: dept.leaveMessage,
        visitingHours: dept.scheduleEnabled ? evalResult.timing : undefined,
        nextVisit: evalResult.next,
      });

      const textHi = (dept.customSpeechTextHindi || '').trim() || autoSpeech.hindi;
      const textEn = (dept.customSpeechTextEnglish || '').trim() || autoSpeech.english;

      if (!textHi && !textEn) {
        continue;
      }

      const isMuted = Boolean(screen.desiredMuted || screen.actualMuted);
      if (isMuted) mutedCount++;

      let voiceWarning: string | undefined;
      if ((lang === 'hi' || lang === 'both') && screen.ttsHindiAvailable === false) {
        voiceWarning = 'Hindi voice not installed on TV';
      } else if ((lang === 'en' || lang === 'both') && screen.ttsEnglishAvailable === false) {
        voiceWarning = 'English voice not installed on TV';
      }

      if (screen.connectionStatus !== 'online') {
        pendingOfflineCount++;
        results.push({ screenId: screen.id, screenName: screen.name, status: 'pending-offline', message: 'TV offline (speech expires in 60s)', voiceWarning });
        continue;
      }

      try {
        await commandService.dispatchCommand(screen.id, 'SPEAK_TEXT', {
          textHindi: textHi,
          textEnglish: textEn,
          language: lang,
          repeatCount: rep,
          isTemplate: true,
          expiresAt,
          priority: 'live',
        });
        appliedCount++;
        results.push({ screenId: screen.id, screenName: screen.name, status: 'applied', voiceWarning });
      } catch (err: any) {
        failedCount++;
        results.push({ screenId: screen.id, screenName: screen.name, status: 'failed', message: err.message, voiceWarning });
      }
    }

    auditRepo.log('SPEAK_FLOOR_NOTICE', 'Floor', floorId, `Spoke notice on ${allowedScreens.length} TVs on floor [lang=${lang}]`);

    return res.json({
      success: true,
      summary: {
        total: allowedScreens.length,
        applied: appliedCount,
        pendingOffline: pendingOfflineCount,
        failed: failedCount,
        mutedCount,
      },
      warning: mutedCount > 0 ? `${mutedCount} target TV(s) are currently muted. Speech will not be audible on them until unmuted.` : undefined,
      results,
    });
  }
);

// POST Stop Notice Speech for all TVs on a Floor
router.post(
  '/:id/stop-notice',
  authorize(
    (p) => Boolean(p.isSuperAdmin || (p.permissions.tabs.screens && p.permissions.actions.screens.speakTemplate)),
    'You do not have permission to stop speech on floor TVs.'
  ),
  async (req: Request, res: Response) => {
    const floorId = req.params.id;
    let floorDepts: any[] = [];
    if (floorId.toUpperCase() === 'UNASSIGNED') {
      floorDepts = departmentRepo.getAll().filter((d) => !d.floorId || d.floorId.toUpperCase() === 'UNASSIGNED');
    } else {
      const fl = floorRepo.getById(floorId);
      if (!fl) {
        return res.status(404).json({ success: false, message: 'Floor not found' });
      }
      floorDepts = departmentRepo.getAll().filter((d) => d.floorId === fl.id);
    }

    const allFloorScreens: any[] = [];
    for (const d of floorDepts) {
      const dScreens = screenRepo.getByDepartment(d.id);
      allFloorScreens.push(...dScreens);
    }

    const allowedScreens = filterScreensForUser(req.authUser!, allFloorScreens);
    let stoppedCount = 0;
    for (const screen of allowedScreens) {
      if (screen.connectionStatus === 'online') {
        try {
          await commandService.dispatchCommand(screen.id, 'STOP_SPEECH', { force: true });
          stoppedCount++;
        } catch (_) {}
      }
    }

    auditRepo.log('STOP_FLOOR_SPEECH', 'Floor', floorId, `Stopped speech on ${stoppedCount} TVs on floor`);
    return res.json({ success: true, stoppedCount });
  }
);

export default router;
