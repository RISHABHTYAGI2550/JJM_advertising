import crypto from 'crypto';
import { sqlite } from '../sqlite';
import { screenRepo } from './screenRepository';
import { departmentRepo } from './departmentRepository';
import { TvAuditLog, TvLogCategory, TvLogSeverity } from '../../types';

export const TV_LOG_RETENTION_DAYS = 6;
const PURGE_THROTTLE_MS = 60_000;

export interface CreateTvLogInput {
  screenId: string;
  screenName?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  eventType: string;
  severity?: TvLogSeverity;
  category?: TvLogCategory;
  details: string;
  campaignId?: string | null;
  campaignName?: string | null;
  metadata?: Record<string, any> | null;
  timestamp?: string;
}

export interface TvLogQueryOptions {
  screenId?: string;
  eventType?: string;
  severity?: string;
  category?: string;
  search?: string;
  limit?: number;
}

function normalizeSeverity(val?: string): TvLogSeverity {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'error' || s === 'warning' || s === 'info') return s;
  return 'info';
}

function normalizeCategory(val: string | undefined, eventType: string): TvLogCategory {
  const c = String(val || '').trim().toLowerCase();
  if (c === 'lifecycle' || c === 'power' || c === 'crash' || c === 'playback' || c === 'connection' || c === 'error') {
    return c;
  }
  const ev = eventType.toUpperCase();
  if (ev.includes('CRASH')) return 'crash';
  if (ev.includes('SLEEP') || ev.includes('WAKE') || ev.includes('POWER') || ev.includes('TV_ON')) return 'power';
  if (ev.includes('CAMPAIGN') || ev.includes('AD_') || ev.includes('PLAYBACK')) return 'playback';
  if (ev.includes('ERROR') || ev.includes('FAIL')) return 'error';
  if (ev.includes('OFFLINE') || ev.includes('ONLINE') || ev.includes('SOCKET') || ev.includes('RECONNECT')) return 'connection';
  return 'lifecycle';
}

function safeIsoTimestamp(raw?: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

export class TvLogRepository {
  private lastPurgeAtMs = 0;

  private mapRow(r: any): TvAuditLog {
    let parsedMeta: Record<string, any> | null = null;
    if (typeof r.metadata_json === 'string' && r.metadata_json.trim()) {
      try {
        parsedMeta = JSON.parse(r.metadata_json);
      } catch {
        parsedMeta = null;
      }
    }
    return {
      id: r.id,
      screenId: r.screen_id,
      screenName: r.screen_name || r.screen_id,
      departmentId: r.department_id || null,
      departmentName: r.department_name || null,
      eventType: r.event_type,
      severity: normalizeSeverity(r.severity),
      category: normalizeCategory(r.category, r.event_type),
      details: r.details || '',
      campaignId: r.campaign_id || null,
      campaignName: r.campaign_name || null,
      metadata: parsedMeta,
      timestamp: r.timestamp,
      createdAt: r.created_at,
    };
  }

  private resolveContext(input: CreateTvLogInput) {
    const screen = screenRepo.getById(input.screenId);
    const departmentId = input.departmentId ?? screen?.departmentId ?? null;
    const dept = departmentId ? departmentRepo.getById(departmentId) : undefined;
    return {
      screenName: (input.screenName || screen?.name || input.screenId).trim(),
      departmentId,
      departmentName: input.departmentName || dept?.name || null,
    };
  }

  /**
   * Automatically removes TV audit logs older than [retentionDays] (default 6 days).
   */
  public purgeExpired(retentionDays = TV_LOG_RETENTION_DAYS, nowMs = Date.now(), force = true): number {
    if (!force && nowMs - this.lastPurgeAtMs < PURGE_THROTTLE_MS) {
      return 0;
    }
    this.lastPurgeAtMs = nowMs;
    const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const res = sqlite.prepare('DELETE FROM tv_audit_logs WHERE timestamp < ?').run(cutoffIso);
    return Number(res.changes || 0);
  }

  public log(input: CreateTvLogInput): TvAuditLog {
    this.purgeExpired(TV_LOG_RETENTION_DAYS, Date.now(), false);
    const ctx = this.resolveContext(input);
    const eventType = String(input.eventType || 'TV_EVENT').trim().toUpperCase().slice(0, 64);
    const severity = normalizeSeverity(input.severity);
    const category = normalizeCategory(input.category, eventType);
    const details = String(input.details || eventType).trim().slice(0, 2000);
    const timestamp = safeIsoTimestamp(input.timestamp);
    const createdAt = new Date().toISOString();
    const id = `TVL-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

    sqlite
      .prepare(`
        INSERT INTO tv_audit_logs (
          id, screen_id, screen_name, department_id, department_name,
          event_type, severity, category, details, campaign_id, campaign_name,
          metadata_json, timestamp, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.screenId,
        ctx.screenName,
        ctx.departmentId,
        ctx.departmentName,
        eventType,
        severity,
        category,
        details,
        input.campaignId || null,
        input.campaignName || null,
        metadataJson,
        timestamp,
        createdAt
      );

    return {
      id,
      screenId: input.screenId,
      screenName: ctx.screenName,
      departmentId: ctx.departmentId,
      departmentName: ctx.departmentName,
      eventType,
      severity,
      category,
      details,
      campaignId: input.campaignId || null,
      campaignName: input.campaignName || null,
      metadata: input.metadata || null,
      timestamp,
      createdAt,
    };
  }

  public logBatch(inputs: CreateTvLogInput[]): TvAuditLog[] {
    if (!Array.isArray(inputs) || inputs.length === 0) return [];
    const created: TvAuditLog[] = [];
    const tx = sqlite.transaction((items: CreateTvLogInput[]) => {
      for (const item of items) {
        created.push(this.log(item));
      }
    });
    tx(inputs);
    return created;
  }

  public getLogs(options: TvLogQueryOptions = {}): TvAuditLog[] {
    this.purgeExpired(TV_LOG_RETENTION_DAYS, Date.now(), true);
    const clauses: string[] = [];
    const params: any[] = [];

    if (options.screenId && options.screenId !== 'all') {
      clauses.push('screen_id = ?');
      params.push(options.screenId);
    }
    if (options.eventType && options.eventType !== 'all') {
      clauses.push('event_type = ?');
      params.push(options.eventType);
    }
    if (options.severity && options.severity !== 'all') {
      clauses.push('severity = ?');
      params.push(options.severity);
    }
    if (options.category && options.category !== 'all') {
      clauses.push('category = ?');
      params.push(options.category);
    }
    if (options.search && options.search.trim()) {
      const q = `%${options.search.trim().toLowerCase()}%`;
      clauses.push(`(
        LOWER(screen_id) LIKE ? OR
        LOWER(COALESCE(screen_name, '')) LIKE ? OR
        LOWER(COALESCE(department_name, '')) LIKE ? OR
        LOWER(event_type) LIKE ? OR
        LOWER(details) LIKE ? OR
        LOWER(COALESCE(campaign_name, '')) LIKE ?
      )`);
      params.push(q, q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(1000, Math.max(1, Number(options.limit) || 250));
    const rows = sqlite
      .prepare(`SELECT * FROM tv_audit_logs ${whereSql} ORDER BY timestamp DESC LIMIT ?`)
      .all(...params, limit) as any[];

    return rows.map((r) => this.mapRow(r));
  }
}

export const tvLogRepo = new TvLogRepository();
