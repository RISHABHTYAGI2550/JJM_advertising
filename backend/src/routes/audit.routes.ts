import { Router, Request, Response } from 'express';
import { auditRepo, playlistRepo } from '../db/repositories/miscRepositories';
import { tvLogRepo, TV_LOG_RETENTION_DAYS } from '../db/repositories/tvLogRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { floorRepo } from '../db/repositories/floorRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { authorize } from '../services/authService';
import { filterAuditLogsForUser, hasScreenAccess } from '../services/permissions';

const router = Router();

router.get(
  '/',
  authorize((p) => p.permissions.tabs.audit, 'You do not have permission to view audit logs.'),
  (req: Request, res: Response) => {
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
    const rawLogs = auditRepo.getAll(limit);
    const logs = filterAuditLogsForUser(
      req.authUser!,
      rawLogs,
      departmentRepo.getAll(),
      screenRepo.getAll(),
      mediaRepo.getAll(),
      playlistRepo.getAll(),
      campaignRepo.getAll(),
      floorRepo.getAll(),
      emergencyRepo.getAll()
    );
    return res.json({ success: true, logs });
  }
);

router.get(
  '/tv',
  authorize((p) => p.permissions.tabs.audit, 'You do not have permission to view TV audit logs.'),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 250;
    const rawLogs = tvLogRepo.getLogs({
      screenId: typeof req.query.screenId === 'string' ? req.query.screenId : undefined,
      eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      limit,
    });

    const screenMap = new Map(screenRepo.getAll().map((s) => [s.id, s]));
    const logs = actor.isSuperAdmin
      ? rawLogs
      : rawLogs.filter((log) => {
          const scr = screenMap.get(log.screenId) || (log.departmentId ? { id: log.screenId, departmentId: log.departmentId } : null);
          return hasScreenAccess(actor, scr as any, log.screenId);
        });

    return res.json({
      success: true,
      retentionDays: TV_LOG_RETENTION_DAYS,
      logs,
    });
  }
);

export default router;
