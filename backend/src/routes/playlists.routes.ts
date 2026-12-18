import { Router, Request, Response } from 'express';
import { playlistRepo, auditRepo } from '../db/repositories/miscRepositories';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { screenRepo } from '../db/repositories/screenRepository';
import { resolverService } from '../services/resolverService';
import { authorize } from '../services/authService';
import {
  canViewPlaylists,
  canViewScreens,
  filterPlaylistsForUser,
  findPlaylistOutOfScopeReason,
  hasMediaAccess,
  hasPlaylistAccess,
} from '../services/permissions';
import { emitAdminEvent } from '../services/socketPermissions';
import { io } from '../server';

const router = Router();
const ALLOWED_PLAYLIST_FIELDS = new Set(['name', 'description', 'items', 'isDefault']);

const pushPlaylistConfigUpdates = () => {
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
};

router.get(
  '/',
  authorize((p) => canViewPlaylists(p), 'You do not have permission to view playlists.'),
  (req: Request, res: Response) => {
    const playlists = filterPlaylistsForUser(req.authUser!, playlistRepo.getAll());
    return res.json({ success: true, playlists });
  }
);

router.get(
  '/:id',
  authorize((p) => canViewPlaylists(p), 'You do not have permission to view playlists.'),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const playlist = playlistRepo.getById(req.params.id);
    if (!playlist) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have permission to view this playlist.' });
      }
      return res.status(404).json({ success: false, message: 'Playlist not found' });
    }
    if (!hasPlaylistAccess(actor, playlist)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to view this playlist.' });
    }
    return res.json({ success: true, playlist });
  }
);

router.post(
  '/',
  authorize(
    (p) => p.permissions.tabs.playlists && p.permissions.actions.playlists.create,
    'You do not have permission to create playlists.'
  ),
  (req: Request, res: Response) => {
    const { name, description, items, isDefault } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Playlist name is required' });
    }

    const actor = req.authUser!;
    if (Boolean(isDefault) && !actor.isSuperAdmin && !actor.permissions.actions.playlists.setDefault) {
      return res.status(403).json({
        success: false,
        message: 'Hospital-wide default playlist permission is required to mark a playlist as default.',
      });
    }

    if (Array.isArray(items) && !actor.isSuperAdmin) {
      for (const it of items) {
        if (it?.mediaId) {
          const mediaItem = mediaRepo.getById(String(it.mediaId)) || null;
          if (!hasMediaAccess(actor, mediaItem)) {
            return res.status(403).json({
              success: false,
              message: 'Playlist references a media asset outside your permitted scope.',
            });
          }
        }
      }
    }

    const playlist = playlistRepo.create({
      name,
      description: description || '',
      items: items || [],
      isDefault: !!isDefault,
      createdBy: actor.userId,
    });

    auditRepo.log('CREATE_PLAYLIST', 'Playlist', playlist.id, `Created playlist ${playlist.name}`);
    return res.status(201).json({ success: true, playlist });
  }
);

router.patch(
  '/:id',
  authorize(
    (p) => p.permissions.tabs.playlists && p.permissions.actions.playlists.edit,
    'You do not have permission to edit this playlist.'
  ),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(body).filter((k) => !ALLOWED_PLAYLIST_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed playlist field(s): ${unknownFields.join(', ')}`,
      });
    }

    const current = playlistRepo.getById(req.params.id);
    if (!current) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have access to this playlist.' });
      }
      return res.status(404).json({ success: false, message: 'Playlist not found' });
    }

    if (!hasPlaylistAccess(actor, current)) {
      return res.status(403).json({ success: false, message: 'This playlist is outside your permitted scope.' });
    }

    const sharedReason = findPlaylistOutOfScopeReason(
      actor,
      current.id,
      departmentRepo.getAll(),
      campaignRepo.getAll(),
      screenRepo.getAll()
    );
    if (sharedReason) {
      return res.status(403).json({ success: false, message: sharedReason });
    }

    if (
      req.body?.isDefault !== undefined &&
      Boolean(req.body.isDefault) !== current.isDefault &&
      !actor.isSuperAdmin &&
      !actor.permissions.actions.playlists.setDefault
    ) {
      return res.status(403).json({
        success: false,
        message: 'Hospital-wide default playlist permission is required.',
      });
    }

    if (Array.isArray(req.body?.items) && !actor.isSuperAdmin) {
      for (const it of req.body.items) {
        if (it?.mediaId) {
          const mediaItem = mediaRepo.getById(String(it.mediaId)) || null;
          if (!hasMediaAccess(actor, mediaItem)) {
            return res.status(403).json({
              success: false,
              message: 'Playlist references a media asset outside your permitted scope.',
            });
          }
        }
      }
    }

    const playlist = playlistRepo.update(req.params.id, req.body);
    if (!playlist) {
      return res.status(404).json({ success: false, message: 'Playlist not found' });
    }
    pushPlaylistConfigUpdates();
    auditRepo.log('UPDATE_PLAYLIST', 'Playlist', playlist.id, `Updated playlist ${playlist.name}`);
    return res.json({ success: true, playlist });
  }
);

router.delete(
  '/:id',
  authorize(
    (p) => p.permissions.tabs.playlists && p.permissions.actions.playlists.delete,
    'You do not have permission to delete this playlist.'
  ),
  (req: Request, res: Response) => {
    const actor = req.authUser!;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const unknownFields = Object.keys(body).filter((k) => !ALLOWED_PLAYLIST_FIELDS.has(k));
    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unknown or disallowed playlist field(s): ${unknownFields.join(', ')}`,
      });
    }

    const current = playlistRepo.getById(req.params.id);
    if (!current) {
      if (!actor.isSuperAdmin) {
        return res.status(403).json({ success: false, message: 'You do not have access to this playlist.' });
      }
      return res.status(404).json({ success: false, message: 'Playlist not found' });
    }
    if (!hasPlaylistAccess(actor, current)) {
      return res.status(403).json({ success: false, message: 'This playlist is outside your permitted scope.' });
    }
    const sharedReason = findPlaylistOutOfScopeReason(
      actor,
      current.id,
      departmentRepo.getAll(),
      campaignRepo.getAll(),
      screenRepo.getAll()
    );
    if (sharedReason) {
      return res.status(403).json({ success: false, message: sharedReason });
    }

    const success = playlistRepo.delete(req.params.id);
    if (!success) {
      return res.status(404).json({ success: false, message: 'Playlist not found' });
    }
    pushPlaylistConfigUpdates();
    auditRepo.log('DELETE_PLAYLIST', 'Playlist', req.params.id, `Deleted playlist ${req.params.id}`);
    return res.json({ success: true, message: 'Playlist deleted successfully' });
  }
);

export default router;
