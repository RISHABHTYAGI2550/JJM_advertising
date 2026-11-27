import { Router, Request, Response } from 'express';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { floorRepo, UNASSIGNED_FLOOR_LABEL } from '../db/repositories/floorRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { resolverService } from '../services/resolverService';
import { authorize } from '../services/authService';
import {
  canViewDepartments,
  canViewScreens,
  filterDepartmentsForUser,
  hasDepartmentAccess,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';
import {
  DEFAULT_LEAVE_MESSAGE,
  DEFAULT_LEAVE_TITLE,
  DEFAULT_OFF_HOURS_MESSAGE,
  DEFAULT_OFF_HOURS_TITLE,
  getDepartmentLeaveState,
  validateDepartmentLeave,
  validateDepartmentSchedule,
} from '../services/visitingHours';
import { getSystemNow } from '../utils/testClock';

const router = Router();

const resolveFloorSelection = (
  rawFloorId: unknown
): { ok: true; floorId: string | null; floorName: string } | { ok: false; message: string } => {
  if (rawFloorId === null) {
    return { ok: true, floorId: null, floorName: UNASSIGNED_FLOOR_LABEL };
  }
  if (typeof rawFloorId === 'string' && rawFloorId.trim() !== '') {
    const matchedFloor = floorRepo.getById(rawFloorId.trim());
    if (!matchedFloor) {
      return { ok: false, message: 'Selected floor does not exist.' };
    }
    return { ok: true, floorId: matchedFloor.id, floorName: matchedFloor.name };
  }
  return { ok: false, message: 'Please select a valid floor or Unassigned.' };
};

router.get(
  '/',
  authorize((p) => canViewDepartments(p), 'You do not have permission to view departments.'),
  (req: Request, res: Response) => {
    const departments = filterDepartmentsForUser(req.authUser!, departmentRepo.getAll());
    return res.json({ success: true, departments });
  }
);

const ALLOWED_DEPT_FIELDS = new Set([
  'name',
  'code',
  'floorId',
  'doctorName',
  'description',
  'defaultQueueUrl',
  'defaultPlaylistId',
  'scheduleEnabled',
  'visitingDays',
  'visitingSlots',
  'offHoursTitle',
  'offHoursMessage',
  'leaveEnabled',
  'leaveFrom',
  'leaveTill',
  'leaveTitle',
  'leaveMessage',
  'leaveShowTiming',
  'leaveTimingText',
  'status',
]);

router.get(
  '/:id',
  authorize(
    (p, req) =>
      (p.isSuperAdmin || p.permissions.actions.departments.viewDetail) &&
      canViewDepartments(p) &&
      hasDepartmentAccess(p, req.params.id),
    'You do not have permission to view this department.'
  ),
  (req: Request, res: Response) => {
    const department = departmentRepo.getById(req.params.id);
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }
    return res.json({ success: true, department });
  }
);

router.post(
  '/',
  authorize(
    (p) => p.permissions.tabs.departments && p.permissions.actions.departments.add,
    'Hospital-wide add department permission is required.'
  ),
  (req: Request, res: Response) => {
    const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(rawBody).filter((k) => !ALLOWED_DEPT_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed field(s): ${unknownFields.join(', ')}`,
      });
    }

    const user = req.authUser!;
    if (!user.isSuperAdmin) {
      const dActions = user.permissions.actions.departments;
      if (!dActions.editBasicInfo) {
        return res.status(403).json({
          success: false,
          message: 'Basic department fields permission is required to create a department.',
        });
      }
      if (rawBody.doctorName && !dActions.editDoctorName) {
        return res.status(403).json({ success: false, message: 'No permission to set Doctor Name.' });
      }
      if (rawBody.defaultQueueUrl && !dActions.editQueueUrl) {
        return res.status(403).json({
          success: false,
          message: 'No permission to set Doctor OPD Queue URL.',
        });
      }
      if (rawBody.floorId !== undefined && rawBody.floorId !== null && !dActions.changeFloor) {
        return res.status(403).json({ success: false, message: 'No permission to assign department floor.' });
      }
      if (rawBody.scheduleEnabled && !dActions.editVisitingHours) {
        return res.status(403).json({
          success: false,
          message: 'No permission to configure visiting hours.',
        });
      }
      if (rawBody.leaveEnabled && !dActions.createEditLeave) {
        return res.status(403).json({
          success: false,
          message: 'No permission to configure doctor leave.',
        });
      }
    }
  const {
    name,
    code,
    floorId,
    doctorName,
    description,
    defaultQueueUrl,
    defaultPlaylistId,
    scheduleEnabled,
    visitingDays,
    visitingSlots,
    offHoursTitle,
    offHoursMessage,
    leaveEnabled,
    leaveFrom,
    leaveTill,
    leaveTitle,
    leaveMessage,
    leaveShowTiming,
    leaveTimingText,
  } = req.body;
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';

  if (!cleanName || !cleanCode) {
    return res.status(400).json({ success: false, message: 'Department name and code are required.' });
  }

  const hasFloorId = Object.prototype.hasOwnProperty.call(req.body || {}, 'floorId');
  let resolvedFloorId: string | null = null;
  let resolvedFloorName = UNASSIGNED_FLOOR_LABEL;
  if (hasFloorId) {
    const floorCheck = resolveFloorSelection(floorId);
    if (!floorCheck.ok) {
      return res.status(400).json({ success: false, message: floorCheck.message });
    }
    resolvedFloorId = floorCheck.floorId;
    resolvedFloorName = floorCheck.floorName;
  }

  const existing = departmentRepo.getByCode(cleanCode);
  if (existing) {
    return res.status(409).json({
      success: false,
      message: `Department code "${cleanCode}" already exists.`,
    });
  }

  const scheduleCheck = validateDepartmentSchedule({
    scheduleEnabled,
    visitingDays,
    visitingSlots,
    offHoursTitle,
    offHoursMessage,
  });
  if (!scheduleCheck.valid) {
    return res.status(400).json({ success: false, message: scheduleCheck.error });
  }

  const leaveCheck = validateDepartmentLeave(
    {
      leaveEnabled,
      leaveFrom,
      leaveTill,
      leaveMessage,
    },
    getSystemNow()
  );
  if (!leaveCheck.valid) {
    return res.status(400).json({ success: false, message: leaveCheck.error });
  }

  try {
    const department = departmentRepo.create({
      name: cleanName,
      code: cleanCode,
      floorId: resolvedFloorId,
      floor: resolvedFloorName,
      doctorName: typeof doctorName === 'string' ? doctorName.trim() : '',
      description: typeof description === 'string' ? description.trim() : '',
      defaultQueueUrl:
        typeof defaultQueueUrl === 'string' && defaultQueueUrl.trim()
          ? defaultQueueUrl.trim()
          : 'https://hms.jjmhospitalkashipur.com/qd',
      defaultPlaylistId,
      scheduleEnabled: Boolean(scheduleEnabled),
      visitingDays: scheduleCheck.normalizedDays,
      visitingSlots: scheduleCheck.normalizedSlots,
      offHoursTitle:
        typeof offHoursTitle === 'string' && offHoursTitle.trim() ? offHoursTitle.trim() : DEFAULT_OFF_HOURS_TITLE,
      offHoursMessage:
        typeof offHoursMessage === 'string' && offHoursMessage.trim()
          ? offHoursMessage.trim()
          : DEFAULT_OFF_HOURS_MESSAGE,
      leaveEnabled: Boolean(leaveEnabled),
      leaveFrom: leaveCheck.leaveFrom,
      leaveTill: leaveCheck.leaveTill,
      leaveTitle: typeof leaveTitle === 'string' && leaveTitle.trim() ? leaveTitle.trim() : DEFAULT_LEAVE_TITLE,
      leaveMessage:
        typeof leaveMessage === 'string' && leaveMessage.trim() ? leaveMessage.trim() : DEFAULT_LEAVE_MESSAGE,
      leaveShowTiming: leaveShowTiming !== undefined ? Boolean(leaveShowTiming) : true,
      leaveTimingText: typeof leaveTimingText === 'string' ? leaveTimingText.trim() : '',
      status: 'active',
    });

    auditRepo.log('CREATE_DEPARTMENT', 'Department', department.id, `Created department ${department.name}`);
    if (department.leaveEnabled) {
      auditRepo.log(
        'CREATE_DEPARTMENT_LEAVE',
        'Department',
        department.id,
        `Created doctor leave for ${department.name} (${department.leaveFrom} to ${department.leaveTill})`
      );
    }
    emitAdminEvent('departments:changed', undefined, (p) => canViewDepartments(p));
    emitAdminEvent('floors:changed', undefined, (p) => p.permissions.tabs.floorOverview || canViewDepartments(p));
    return res.status(201).json({ success: true, department });
  } catch (err: any) {
    if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.message?.includes('UNIQUE constraint failed')) {
      return res.status(409).json({
        success: false,
        message: `Department code "${cleanCode}" already exists.`,
      });
    }
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create department.' });
  }
});

router.patch(
  '/:id',
  authorize(
    (p, req) => hasDepartmentAccess(p, req.params.id),
    'This department is outside your permitted scope.'
  ),
  (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(body).filter((k) => !ALLOWED_DEPT_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed field(s): ${unknownFields.join(', ')}`,
      });
    }

    const current = departmentRepo.getById(req.params.id);
    if (!current) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    const user = req.authUser!;
    if (!user.isSuperAdmin) {
      const dActions = user.permissions.actions.departments;
      const isFloorOverviewTab3Only =
        Object.keys(body).length === 1 &&
        Object.prototype.hasOwnProperty.call(body, 'floorId');

      const canEditViaTab3 =
        isFloorOverviewTab3Only &&
        user.permissions.tabs.floorOverview &&
        user.permissions.innerTabs.floorOverview.editDepartments &&
        user.permissions.actions.floors.inlineChangeDepartmentFloor;

      const hasAnyDeptEditPerm =
        dActions.editBasicInfo ||
        dActions.editDoctorName ||
        dActions.editQueueUrl ||
        dActions.changeFloor ||
        dActions.editVisitingHours ||
        dActions.createEditLeave ||
        dActions.endLeave;

      const canEditViaDeptPage = user.permissions.tabs.departments && hasAnyDeptEditPerm;

      if (!canEditViaTab3 && !canEditViaDeptPage) {
        return res.status(403).json({
          success: false,
          message: 'You do not have permission to edit this department.',
        });
      }

      if (!canEditViaTab3) {
        const basicChanged =
          (typeof body.name === 'string' && body.name.trim() !== current.name) ||
          (typeof body.code === 'string' && body.code.trim().toUpperCase() !== current.code) ||
          (typeof body.description === 'string' && body.description.trim() !== (current.description || '')) ||
          (body.status !== undefined && body.status !== current.status);

        if (basicChanged && !dActions.editBasicInfo) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to modify basic department info.',
          });
        }
        if (
          typeof body.doctorName === 'string' &&
          body.doctorName.trim() !== (current.doctorName || '') &&
          !dActions.editDoctorName
        ) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to edit the assigned Doctor Name.',
          });
        }
        const queueChanged =
          (typeof body.defaultQueueUrl === 'string' && body.defaultQueueUrl.trim() !== current.defaultQueueUrl) ||
          (body.defaultPlaylistId !== undefined && (body.defaultPlaylistId || undefined) !== current.defaultPlaylistId);
        if (queueChanged && !dActions.editQueueUrl) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to edit the Doctor OPD Queue URL.',
          });
        }
        if (
          Object.prototype.hasOwnProperty.call(body, 'floorId') &&
          (body.floorId || null) !== current.floorId &&
          !dActions.changeFloor
        ) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to change this department floor.',
          });
        }
        const scheduleChanged =
          (body.scheduleEnabled !== undefined && Boolean(body.scheduleEnabled) !== current.scheduleEnabled) ||
          (body.visitingDays !== undefined && JSON.stringify(body.visitingDays) !== JSON.stringify(current.visitingDays)) ||
          (body.visitingSlots !== undefined && JSON.stringify(body.visitingSlots) !== JSON.stringify(current.visitingSlots)) ||
          (typeof body.offHoursTitle === 'string' && body.offHoursTitle.trim() !== current.offHoursTitle) ||
          (typeof body.offHoursMessage === 'string' && body.offHoursMessage.trim() !== current.offHoursMessage);
        if (scheduleChanged && !dActions.editVisitingHours) {
          return res.status(403).json({
            success: false,
            message: 'You do not have permission to edit Visiting Hours.',
          });
        }

        const leaveFieldsTouched =
          body.leaveFrom !== undefined ||
          body.leaveTill !== undefined ||
          body.leaveTitle !== undefined ||
          body.leaveMessage !== undefined ||
          body.leaveShowTiming !== undefined ||
          body.leaveTimingText !== undefined;

        const isPureEndLeave =
          body.leaveEnabled === false &&
          !body.leaveTitle &&
          !body.leaveMessage &&
          !body.leaveTimingText &&
          body.leaveShowTiming === undefined;

        if (isPureEndLeave) {
          if (!dActions.endLeave && !dActions.createEditLeave) {
            return res.status(403).json({
              success: false,
              message: 'You do not have permission to end Doctor Leave.',
            });
          }
        } else if (body.leaveEnabled !== undefined || leaveFieldsTouched) {
          if (!dActions.createEditLeave) {
            return res.status(403).json({
              success: false,
              message: 'You do not have permission to manage Doctor Leave.',
            });
          }
        }
      }
    }

  const {
    name,
    code,
    floorId,
    doctorName,
    description,
    defaultQueueUrl,
    defaultPlaylistId,
    scheduleEnabled,
    visitingDays,
    visitingSlots,
    offHoursTitle,
    offHoursMessage,
    leaveEnabled,
    leaveFrom,
    leaveTill,
    leaveTitle,
    leaveMessage,
    leaveShowTiming,
    leaveTimingText,
    status,
  } = req.body;
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : undefined;

  if (cleanCode !== undefined && !cleanCode) {
    return res.status(400).json({ success: false, message: 'Department code cannot be empty.' });
  }
  if (typeof name === 'string' && !name.trim()) {
    return res.status(400).json({ success: false, message: 'Department name cannot be empty.' });
  }

  if (cleanCode) {
    const existing = departmentRepo.getByCode(cleanCode);
    if (existing && existing.id !== req.params.id) {
      return res.status(409).json({
        success: false,
        message: `Department code "${cleanCode}" already exists.`,
      });
    }
  }

  const mergedScheduleEnabled = scheduleEnabled !== undefined ? Boolean(scheduleEnabled) : current.scheduleEnabled;
  const mergedDays = visitingDays !== undefined ? visitingDays : current.visitingDays;
  const mergedSlots = visitingSlots !== undefined ? visitingSlots : current.visitingSlots;
  const mergedTitle = offHoursTitle !== undefined ? offHoursTitle : current.offHoursTitle;
  const mergedMessage = offHoursMessage !== undefined ? offHoursMessage : current.offHoursMessage;

  const scheduleCheck = validateDepartmentSchedule({
    scheduleEnabled: mergedScheduleEnabled,
    visitingDays: mergedDays,
    visitingSlots: mergedSlots,
    offHoursTitle: mergedTitle,
    offHoursMessage: mergedMessage,
  });
  if (!scheduleCheck.valid) {
    return res.status(400).json({ success: false, message: scheduleCheck.error });
  }

  const now = getSystemNow();
  const previousLeaveState = getDepartmentLeaveState(current, now);
  const leaveTouched =
    leaveEnabled !== undefined ||
    leaveFrom !== undefined ||
    leaveTill !== undefined ||
    leaveTitle !== undefined ||
    leaveMessage !== undefined ||
    leaveShowTiming !== undefined ||
    leaveTimingText !== undefined;

  const mergedLeaveEnabled =
    leaveEnabled !== undefined
      ? Boolean(leaveEnabled)
      : previousLeaveState !== 'NONE' && current.leaveEnabled;

  let normalizedLeaveFrom = current.leaveFrom;
  let normalizedLeaveTill = current.leaveTill;
  if (leaveTouched) {
    const leaveCheck = validateDepartmentLeave(
      {
        leaveEnabled: mergedLeaveEnabled,
        leaveFrom: leaveFrom !== undefined ? leaveFrom : current.leaveFrom,
        leaveTill: leaveTill !== undefined ? leaveTill : current.leaveTill,
        leaveMessage: leaveMessage !== undefined ? leaveMessage : current.leaveMessage,
      },
      now
    );
    if (!leaveCheck.valid) {
      return res.status(400).json({ success: false, message: leaveCheck.error });
    }
    normalizedLeaveFrom = mergedLeaveEnabled ? leaveCheck.leaveFrom : null;
    normalizedLeaveTill = mergedLeaveEnabled ? leaveCheck.leaveTill : null;
  }

  const updates: Record<string, any> = {
    scheduleEnabled: mergedScheduleEnabled,
    visitingDays: scheduleCheck.normalizedDays,
    visitingSlots: scheduleCheck.normalizedSlots,
  };
  if (typeof name === 'string') updates.name = name.trim();
  if (cleanCode !== undefined) updates.code = cleanCode;
  const hasFloorId = Object.prototype.hasOwnProperty.call(req.body || {}, 'floorId');
  if (hasFloorId) {
    const floorCheck = resolveFloorSelection(floorId);
    if (!floorCheck.ok) {
      return res.status(400).json({ success: false, message: floorCheck.message });
    }
    updates.floorId = floorCheck.floorId;
    updates.floor = floorCheck.floorName;
  }
  if (typeof doctorName === 'string') updates.doctorName = doctorName.trim();
  if (typeof description === 'string') updates.description = description.trim();
  if (typeof defaultQueueUrl === 'string') updates.defaultQueueUrl = defaultQueueUrl.trim();
  if (defaultPlaylistId !== undefined) updates.defaultPlaylistId = defaultPlaylistId || undefined;
  if (typeof offHoursTitle === 'string') {
    updates.offHoursTitle = offHoursTitle.trim() || DEFAULT_OFF_HOURS_TITLE;
  }
  if (typeof offHoursMessage === 'string') {
    updates.offHoursMessage = offHoursMessage.trim() || DEFAULT_OFF_HOURS_MESSAGE;
  }
  if (leaveTouched) {
    updates.leaveEnabled = mergedLeaveEnabled;
    updates.leaveFrom = normalizedLeaveFrom;
    updates.leaveTill = normalizedLeaveTill;
    if (typeof leaveTitle === 'string') {
      updates.leaveTitle = leaveTitle.trim() || DEFAULT_LEAVE_TITLE;
    }
    if (typeof leaveMessage === 'string') {
      updates.leaveMessage = leaveMessage.trim() || DEFAULT_LEAVE_MESSAGE;
    }
    if (leaveShowTiming !== undefined) {
      updates.leaveShowTiming = Boolean(leaveShowTiming);
    }
    if (typeof leaveTimingText === 'string') {
      updates.leaveTimingText = leaveTimingText.trim();
    }
  }
  if (status === 'active' || status === 'inactive') updates.status = status;

  try {
    const department = departmentRepo.update(req.params.id, updates);
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    // Bump targetConfigVersion and push updated config (including settings.doctor) to every screen in this department
    const deptScreens = screenRepo.getByDepartment(department.id);
    for (const scr of deptScreens) {
      const newTargetVersion = screenRepo.incrementTargetConfigVersion(scr.id);
      if (io) {
        const config = resolverService.resolveScreenConfig(scr.id);
        io.to(`screen:${scr.id}`).emit('config:update', {
          config,
          targetConfigVersion: newTargetVersion,
        });
      }
    }
    if (deptScreens.length > 0) {
      emitAdminEvent('screens:changed', undefined, (p) => canViewScreens(p));
    }

    if (leaveTouched) {
      const nextLeaveState = getDepartmentLeaveState(department, now);
      if (previousLeaveState === 'NONE' && nextLeaveState !== 'NONE') {
        auditRepo.log(
          'CREATE_DEPARTMENT_LEAVE',
          'Department',
          department.id,
          `Created doctor leave for ${department.name} (${department.leaveFrom} to ${department.leaveTill})`
        );
      } else if (previousLeaveState !== 'NONE' && nextLeaveState === 'NONE') {
        auditRepo.log(
          'END_DEPARTMENT_LEAVE',
          'Department',
          department.id,
          `Ended doctor leave for ${department.name}`
        );
      } else if (nextLeaveState !== 'NONE') {
        auditRepo.log(
          'UPDATE_DEPARTMENT_LEAVE',
          'Department',
          department.id,
          `Updated doctor leave for ${department.name} (${department.leaveFrom} to ${department.leaveTill})`
        );
      }
    } else {
      auditRepo.log(
        'UPDATE_DEPARTMENT',
        'Department',
        department.id,
        `Updated department ${department.name} (pushed config update to ${deptScreens.length} screen(s))`
      );
    }

    emitAdminEvent('departments:changed', undefined, (p) => canViewDepartments(p));
    emitAdminEvent('floors:changed', undefined, (p) => p.permissions.tabs.floorOverview || canViewDepartments(p));

    return res.json({ success: true, department });
  } catch (err: any) {
    if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.message?.includes('UNIQUE constraint failed')) {
      return res.status(409).json({
        success: false,
        message: `Department code "${cleanCode || current.code}" already exists.`,
      });
    }
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update department.' });
  }
});

router.delete(
  '/:id',
  authorize(
    (p, req) =>
      p.permissions.tabs.departments &&
      p.permissions.actions.departments.delete &&
      hasDepartmentAccess(p, req.params.id),
    'You do not have permission to delete this department.'
  ),
  (req: Request, res: Response) => {
  const department = departmentRepo.getById(req.params.id);
  if (!department) {
    return res.status(404).json({ success: false, message: 'Department not found' });
  }

  const assignedScreens = screenRepo.getByDepartment(req.params.id);
  if (assignedScreens.length > 0) {
    return res.status(409).json({
      success: false,
      message: `Cannot delete "${department.name}" because ${assignedScreens.length} TV screen(s) are still assigned to it. Reassign or remove those screens first.`,
    });
  }

  try {
    const success = departmentRepo.delete(req.params.id);
    if (!success) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }
    auditRepo.log('DELETE_DEPARTMENT', 'Department', req.params.id, `Deleted department ${department.name}`);
    emitAdminEvent('departments:changed', undefined, (p) => canViewDepartments(p));
    emitAdminEvent('floors:changed', undefined, (p) => p.permissions.tabs.floorOverview || canViewDepartments(p));
    return res.json({ success: true, message: 'Department deleted successfully' });
  } catch (err: any) {
    if (err?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || err?.message?.includes('FOREIGN KEY constraint failed')) {
      return res.status(409).json({
        success: false,
        message: `Cannot delete "${department.name}" because screens or other records are still linked to it.`,
      });
    }
    return res.status(500).json({ success: false, message: err?.message || 'Failed to delete department.' });
  }
});

export default router;
