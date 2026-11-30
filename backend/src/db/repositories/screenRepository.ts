import { sqlite } from '../sqlite';
import { Screen, HealthStatus, ConnectionStatus, ScreenStatus } from '../../types';

export class ScreenRepository {
  public getAll(): Screen[] {
    const rows = sqlite.prepare('SELECT * FROM screens ORDER BY name ASC').all() as any[];
    return rows.map(r => this.mapRow(r));
  }

  public getById(id: string): Screen | undefined {
    const r = sqlite.prepare('SELECT * FROM screens WHERE id = ?').get(id) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public getByToken(token: string): Screen | undefined {
    const r = sqlite.prepare('SELECT * FROM screens WHERE device_token = ?').get(token) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public getByDepartment(departmentId: string): Screen[] {
    const rows = sqlite.prepare('SELECT * FROM screens WHERE department_id = ? ORDER BY name ASC').all(departmentId) as any[];
    return rows.map(r => this.mapRow(r));
  }

  public create(screen: Omit<Screen, 'createdAt'> & { id?: string }): Screen {
    const id = screen.id || `SCR-${screen.code.toUpperCase()}`;
    const createdAt = new Date().toISOString();

    sqlite.prepare(`
      INSERT INTO screens (
        id, name, code, department_id, device_id, location, queue_url,
        stale_threshold_seconds, target_config_version, applied_config_version, media_manifest_version,
        status, connection_status, health_status, current_content, current_campaign_id,
        playlist_id, device_token, player_version, is_paused, power_state, rotation,
        latest_snapshot, latest_snapshot_time,
        desired_volume, desired_muted, actual_volume, actual_muted, is_volume_fixed, sound_error_message,
        auto_speak_enabled, auto_speak_interval_minutes, auto_speak_language, tts_hindi_available, tts_english_available,
        last_heartbeat, last_heartbeat_at, last_sync_at,
        device_metadata, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?
      )
    `).run(
      id,
      screen.name,
      screen.code,
      screen.departmentId,
      screen.deviceId || null,
      screen.location,
      screen.queueUrl,
      screen.staleThresholdSeconds || 180,
      screen.targetConfigVersion || 1,
      screen.appliedConfigVersion || 0,
      screen.mediaManifestVersion || 1,
      screen.status || 'active',
      screen.connectionStatus || 'offline',
      screen.healthStatus || 'OFFLINE',
      screen.currentContent || 'queue',
      screen.currentCampaignId || null,
      screen.playlistId || 'PL-DEFAULT',
      screen.deviceToken || null,
      screen.playerVersion || '1.0.0',
      screen.isPaused ? 1 : 0,
      screen.powerState || 'on',
      screen.rotation || 0,
      screen.latestSnapshot || null,
      screen.latestSnapshotTime || null,
      screen.desiredVolume ?? null,
      screen.desiredMuted ? 1 : 0,
      screen.actualVolume ?? null,
      screen.actualMuted !== undefined && screen.actualMuted !== null ? (screen.actualMuted ? 1 : 0) : null,
      screen.isVolumeFixed ? 1 : 0,
      screen.soundErrorMessage || null,
      screen.autoSpeakEnabled !== false ? 1 : 0,
      screen.autoSpeakIntervalMinutes || 5,
      screen.autoSpeakLanguage || 'both',
      screen.ttsHindiAvailable ? 1 : 0,
      screen.ttsEnglishAvailable ? 1 : 0,
      screen.lastHeartbeat || null,
      screen.lastHeartbeatAt || null,
      screen.lastSyncAt || null,
      screen.deviceMetadata ? JSON.stringify(screen.deviceMetadata) : null,
      createdAt
    );

    return this.getById(id)!;
  }

  public update(id: string, updates: Partial<Screen>): Screen | null {
    const current = this.getById(id);
    if (!current) return null;

    const updated = { ...current, ...updates };

    sqlite.prepare(`
      UPDATE screens SET
        name = ?,
        code = ?,
        department_id = ?,
        device_id = ?,
        location = ?,
        queue_url = ?,
        stale_threshold_seconds = ?,
        target_config_version = ?,
        applied_config_version = ?,
        media_manifest_version = ?,
        status = ?,
        connection_status = ?,
        health_status = ?,
        current_content = ?,
        current_campaign_id = ?,
        playlist_id = ?,
        device_token = ?,
        player_version = ?,
        is_paused = ?,
        power_state = ?,
        rotation = ?,
        latest_snapshot = ?,
        latest_snapshot_time = ?,
        desired_volume = ?,
        desired_muted = ?,
        actual_volume = ?,
        actual_muted = ?,
        is_volume_fixed = ?,
        sound_error_message = ?,
        auto_speak_enabled = ?,
        auto_speak_interval_minutes = ?,
        auto_speak_language = ?,
        tts_hindi_available = ?,
        tts_english_available = ?,
        last_heartbeat = ?,
        last_heartbeat_at = ?,
        last_sync_at = ?,
        device_metadata = ?
      WHERE id = ?
    `).run(
      updated.name,
      updated.code,
      updated.departmentId,
      updated.deviceId || null,
      updated.location,
      updated.queueUrl,
      updated.staleThresholdSeconds ?? 180,
      updated.targetConfigVersion ?? 1,
      updated.appliedConfigVersion ?? 0,
      updated.mediaManifestVersion ?? 1,
      updated.status,
      updated.connectionStatus,
      updated.healthStatus,
      updated.currentContent,
      updated.currentCampaignId || null,
      updated.playlistId || 'PL-DEFAULT',
      updated.deviceToken || null,
      updated.playerVersion,
      updated.isPaused ? 1 : 0,
      updated.powerState || 'on',
      updated.rotation || 0,
      updated.latestSnapshot || null,
      updated.latestSnapshotTime || null,
      updated.desiredVolume ?? null,
      updated.desiredMuted ? 1 : 0,
      updated.actualVolume ?? null,
      updated.actualMuted !== undefined && updated.actualMuted !== null ? (updated.actualMuted ? 1 : 0) : null,
      updated.isVolumeFixed ? 1 : 0,
      updated.soundErrorMessage || null,
      updated.autoSpeakEnabled !== false ? 1 : 0,
      updated.autoSpeakIntervalMinutes || 5,
      updated.autoSpeakLanguage || 'both',
      updated.ttsHindiAvailable ? 1 : 0,
      updated.ttsEnglishAvailable ? 1 : 0,
      updated.lastHeartbeat || null,
      updated.lastHeartbeatAt || null,
      updated.lastSyncAt || null,
      updated.deviceMetadata ? JSON.stringify(updated.deviceMetadata) : null,
      id
    );

    return this.getById(id)!;
  }

  public incrementTargetConfigVersion(id: string): number {
    sqlite.prepare('UPDATE screens SET target_config_version = target_config_version + 1 WHERE id = ?').run(id);
    const screen = this.getById(id);
    return screen ? screen.targetConfigVersion : 1;
  }

  public incrementAllTargetConfigVersions(): void {
    sqlite.prepare('UPDATE screens SET target_config_version = target_config_version + 1').run();
  }

  public incrementDepartmentTargetConfigVersions(departmentId: string): void {
    sqlite.prepare('UPDATE screens SET target_config_version = target_config_version + 1 WHERE department_id = ?').run(departmentId);
  }

  public recordHeartbeat(id: string, heartbeat: {
    appliedConfigVersion?: number;
    mediaManifestVersion?: number;
    currentContent?: string;
    playerVersion?: string;
    healthStatus?: HealthStatus;
    deviceMetadata?: any;
    actualVolume?: number | null;
    actualMuted?: boolean | null;
    isVolumeFixed?: boolean;
    ttsHindiAvailable?: boolean;
    ttsEnglishAvailable?: boolean;
  }): Screen | null {
    const now = new Date().toISOString();
    sqlite.prepare(`
      UPDATE screens SET
        connection_status = 'online',
        last_heartbeat = ?,
        last_heartbeat_at = ?,
        applied_config_version = COALESCE(?, applied_config_version),
        media_manifest_version = COALESCE(?, media_manifest_version),
        current_content = COALESCE(?, current_content),
        player_version = COALESCE(?, player_version),
        health_status = COALESCE(?, health_status),
        device_metadata = COALESCE(?, device_metadata),
        actual_volume = COALESCE(?, actual_volume),
        actual_muted = COALESCE(?, actual_muted),
        is_volume_fixed = COALESCE(?, is_volume_fixed),
        tts_hindi_available = COALESCE(?, tts_hindi_available),
        tts_english_available = COALESCE(?, tts_english_available)
      WHERE id = ?
    `).run(
      now,
      now,
      heartbeat.appliedConfigVersion ?? null,
      heartbeat.mediaManifestVersion ?? null,
      heartbeat.currentContent ?? null,
      heartbeat.playerVersion ?? null,
      heartbeat.healthStatus ?? null,
      heartbeat.deviceMetadata ? JSON.stringify(heartbeat.deviceMetadata) : null,
      heartbeat.actualVolume ?? null,
      heartbeat.actualMuted !== undefined && heartbeat.actualMuted !== null ? (heartbeat.actualMuted ? 1 : 0) : null,
      heartbeat.isVolumeFixed !== undefined ? (heartbeat.isVolumeFixed ? 1 : 0) : null,
      heartbeat.ttsHindiAvailable !== undefined ? (heartbeat.ttsHindiAvailable ? 1 : 0) : null,
      heartbeat.ttsEnglishAvailable !== undefined ? (heartbeat.ttsEnglishAvailable ? 1 : 0) : null,
      id
    );

    return this.getById(id) || null;
  }

  public delete(id: string): boolean {
    const res = sqlite.prepare('DELETE FROM screens WHERE id = ?').run(id);
    return res.changes > 0;
  }

  private mapRow(r: any): Screen {
    let metadata;
    try {
      metadata = r.device_metadata ? JSON.parse(r.device_metadata) : undefined;
    } catch (_) {}

    return {
      id: r.id,
      name: r.name,
      code: r.code,
      departmentId: r.department_id,
      deviceId: r.device_id || null,
      location: r.location,
      queueUrl: r.queue_url,
      staleThresholdSeconds: r.stale_threshold_seconds ?? 180,
      targetConfigVersion: r.target_config_version ?? 1,
      appliedConfigVersion: r.applied_config_version ?? 0,
      mediaManifestVersion: r.media_manifest_version ?? 1,
      status: r.status as ScreenStatus,
      connectionStatus: r.connection_status as ConnectionStatus,
      healthStatus: (r.health_status || 'OFFLINE') as HealthStatus,
      lastHeartbeat: r.last_heartbeat || null,
      lastHeartbeatAt: r.last_heartbeat_at || null,
      lastSyncAt: r.last_sync_at || null,
      currentContent: r.current_content || 'queue',
      currentCampaignId: r.current_campaign_id || null,
      playlistId: r.playlist_id || 'PL-DEFAULT',
      deviceToken: r.device_token || null,
      playerVersion: r.player_version || '1.0.0',
      isPaused: r.is_paused === 1,
      powerState: (r.power_state || 'on') as 'on' | 'off',
      rotation: r.rotation || 0,
      latestSnapshot: r.latest_snapshot || undefined,
      latestSnapshotTime: r.latest_snapshot_time || undefined,
      desiredVolume: r.desired_volume !== null && r.desired_volume !== undefined ? Number(r.desired_volume) : null,
      desiredMuted: r.desired_muted === 1,
      actualVolume: r.actual_volume !== null && r.actual_volume !== undefined ? Number(r.actual_volume) : null,
      actualMuted: r.actual_muted !== null && r.actual_muted !== undefined ? r.actual_muted === 1 : null,
      isVolumeFixed: r.is_volume_fixed === 1,
      soundErrorMessage: r.sound_error_message || null,
      autoSpeakEnabled: r.auto_speak_enabled !== 0,
      autoSpeakIntervalMinutes: r.auto_speak_interval_minutes ? Number(r.auto_speak_interval_minutes) : 5,
      autoSpeakLanguage: (r.auto_speak_language || 'both') as 'hi' | 'en' | 'both',
      ttsHindiAvailable: r.tts_hindi_available === 1,
      ttsEnglishAvailable: r.tts_english_available === 1,
      deviceMetadata: metadata,
      createdAt: r.created_at,
    };
  }
}

export const screenRepo = new ScreenRepository();
