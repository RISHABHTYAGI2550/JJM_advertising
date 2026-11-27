import { Router, Request, Response } from 'express';
import {
  FloorConflictError,
  FloorNotFoundError,
  FloorValidationError,
  floorRepo,
} from '../db/repositories/floorRepository';
import { auditRepo } from '../db/repositories/miscRepositories';
import { screenRepo } from '../db/repositories/screenRepository';
import { resolverService } from '../services/resolverService';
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

router.get('/', (_req: Request, res: Response) => {
  const floors = floorRepo.getAll();
  return res.json({ success: true, floors });
});

router.post('/', (req: Request, res: Response) => {
  const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
  try {
    const floor = floorRepo.create(rawName);
    auditRepo.log('CREATE_FLOOR', 'Floor', floor.id, `Created floor "${floor.name}"`);
    if (io) {
      io.emit('floors:changed');
    }
    return res.status(201).json({ success: true, floor });
  } catch (err: any) {
    return handleFloorError(res, err, 'Failed to create floor.');
  }
});

// Must stay before /:id routes
router.put('/reorder', (req: Request, res: Response) => {
  const { floorIds } = req.body || {};
  try {
    const floors = floorRepo.reorder(floorIds);
    auditRepo.log(
      'REORDER_FLOORS',
      'Floor',
      'ALL',
      `Reordered floors: ${floors.map((f) => f.name).join(' > ')}`
    );
    if (io) {
      io.emit('floors:changed');
    }
    return res.json({ success: true, floors });
  } catch (err: any) {
    return handleFloorError(res, err, 'Failed to reorder floors.');
  }
});

router.patch('/:id', (req: Request, res: Response) => {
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

    if (io) {
      io.emit('floors:changed');
      io.emit('departments:changed');
      if (updatedScreensCount > 0) {
        io.emit('screens:changed');
      }
    }
    return res.json({ success: true, floor });
  } catch (err: any) {
    return handleFloorError(res, err, 'Failed to rename floor.');
  }
});

router.delete('/:id', (req: Request, res: Response) => {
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

    if (io) {
      io.emit('floors:changed');
      if (result.movedDepartments.length > 0) {
        io.emit('departments:changed');
      }
      if (updatedScreensCount > 0) {
        io.emit('screens:changed');
      }
    }

    return res.json({
      success: true,
      deletedFloorId: result.deletedFloor.id,
      movedCount: result.movedDepartments.length,
    });
  } catch (err: any) {
    return handleFloorError(res, err, 'Failed to delete floor.');
  }
});

export default router;
