import { Router, Request, Response } from 'express';
import { auditRepo, playlistRepo } from '../db/repositories/miscRepositories';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { floorRepo } from '../db/repositories/floorRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { authorize } from '../services/authService';
import { filterAuditLogsForUser } from '../services/permissions';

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

export default router;
