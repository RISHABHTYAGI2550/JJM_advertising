import { sqlite } from '../sqlite';
import { Department, VisitingSlot } from '../../types';
import {
  DEFAULT_LEAVE_MESSAGE,
  DEFAULT_LEAVE_TITLE,
  DEFAULT_OFF_HOURS_MESSAGE,
  DEFAULT_OFF_HOURS_TITLE,
  DEFAULT_VISITING_DAYS,
  DEFAULT_VISITING_SLOTS,
} from '../../services/visitingHours';

export class DepartmentRepository {
  private parseJsonArray<T>(raw: any, fallback: T[]): T[] {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }
    return fallback;
  }

  private mapRow(r: any): Department {
    return {
      id: r.id,
      name: r.name,
      code: r.code,
      floorId: r.floor_id || null,
      floor: r.floor_id ? (r.floor_name || r.floor || 'Unassigned') : 'Unassigned',
      doctorName: r.doctor_name || '',
      description: r.description || '',
      defaultQueueUrl: r.default_queue_url,
      defaultPlaylistId: r.default_playlist_id || undefined,
      scheduleEnabled: r.schedule_enabled === 1,
      visitingDays: this.parseJsonArray<number>(r.visiting_days, DEFAULT_VISITING_DAYS),
      visitingSlots: this.parseJsonArray<VisitingSlot>(r.visiting_slots, DEFAULT_VISITING_SLOTS),
      offHoursTitle: r.off_hours_title || DEFAULT_OFF_HOURS_TITLE,
      offHoursMessage: r.off_hours_message || DEFAULT_OFF_HOURS_MESSAGE,
      leaveEnabled: r.leave_enabled === 1,
      leaveFrom: r.leave_from || null,
      leaveTill: r.leave_till || null,
      leaveTitle: r.leave_title || DEFAULT_LEAVE_TITLE,
      leaveMessage: r.leave_message || DEFAULT_LEAVE_MESSAGE,
      leaveShowTiming: r.leave_show_timing !== 0,
      leaveTimingText: r.leave_timing_text || '',
      customSpeechTextHindi: r.custom_speech_text_hindi || null,
      customSpeechTextEnglish: r.custom_speech_text_english || null,
      status: r.status as 'active' | 'inactive',
      createdAt: r.created_at,
    };
  }

  public getAll(): Department[] {
    const rows = sqlite
      .prepare(`
        SELECT d.*, f.name AS floor_name
        FROM departments d
        LEFT JOIN floors f ON d.floor_id = f.id
        ORDER BY d.name ASC
      `)
      .all() as any[];
    return rows.map((r) => this.mapRow(r));
  }

  public getById(id: string): Department | undefined {
    const r = sqlite
      .prepare(`
        SELECT d.*, f.name AS floor_name
        FROM departments d
        LEFT JOIN floors f ON d.floor_id = f.id
        WHERE d.id = ?
      `)
      .get(id) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public getByCode(code: string): Department | undefined {
    const r = sqlite
      .prepare(`
        SELECT d.*, f.name AS floor_name
        FROM departments d
        LEFT JOIN floors f ON d.floor_id = f.id
        WHERE UPPER(d.code) = UPPER(?)
      `)
      .get(code.trim()) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public create(
    dept: Omit<
      Department,
      | 'id'
      | 'createdAt'
      | 'floorId'
      | 'doctorName'
      | 'scheduleEnabled'
      | 'visitingDays'
      | 'visitingSlots'
      | 'offHoursTitle'
      | 'offHoursMessage'
      | 'leaveEnabled'
      | 'leaveFrom'
      | 'leaveTill'
      | 'leaveTitle'
      | 'leaveMessage'
      | 'leaveShowTiming'
      | 'leaveTimingText'
    > & {
      id?: string;
      floorId?: string | null;
      doctorName?: string;
      scheduleEnabled?: boolean;
      visitingDays?: number[];
      visitingSlots?: VisitingSlot[];
      offHoursTitle?: string;
      offHoursMessage?: string;
      leaveEnabled?: boolean;
      leaveFrom?: string | null;
      leaveTill?: string | null;
      leaveTitle?: string;
      leaveMessage?: string;
      leaveShowTiming?: boolean;
      leaveTimingText?: string;
    }
  ): Department {
    const normalizedCode = dept.code.trim().toUpperCase();
    const id = dept.id || `DEP-${normalizedCode}`;
    const createdAt = new Date().toISOString();

    const visitingDays = dept.visitingDays ?? DEFAULT_VISITING_DAYS;
    const visitingSlots = dept.visitingSlots ?? DEFAULT_VISITING_SLOTS;
    const offHoursTitle = (dept.offHoursTitle ?? DEFAULT_OFF_HOURS_TITLE).trim() || DEFAULT_OFF_HOURS_TITLE;
    const offHoursMessage = (dept.offHoursMessage ?? DEFAULT_OFF_HOURS_MESSAGE).trim() || DEFAULT_OFF_HOURS_MESSAGE;
    const leaveTitle = (dept.leaveTitle ?? DEFAULT_LEAVE_TITLE).trim() || DEFAULT_LEAVE_TITLE;
    const leaveMessage = (dept.leaveMessage ?? DEFAULT_LEAVE_MESSAGE).trim() || DEFAULT_LEAVE_MESSAGE;
    const floorId = dept.floorId || null;
    const floorText = floorId ? (dept.floor || 'Unassigned').trim() || 'Unassigned' : 'Unassigned';

    sqlite.prepare(`
      INSERT INTO departments (
        id, name, code, floor_id, floor, doctor_name, description, default_queue_url, default_playlist_id,
        schedule_enabled, visiting_days, visiting_slots, off_hours_title, off_hours_message,
        leave_enabled, leave_from, leave_till, leave_title, leave_message, leave_show_timing, leave_timing_text,
        status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      dept.name.trim(),
      normalizedCode,
      floorId,
      floorText,
      (dept.doctorName || '').trim(),
      (dept.description || '').trim(),
      dept.defaultQueueUrl.trim(),
      dept.defaultPlaylistId || null,
      dept.scheduleEnabled ? 1 : 0,
      JSON.stringify(visitingDays),
      JSON.stringify(visitingSlots),
      offHoursTitle,
      offHoursMessage,
      dept.leaveEnabled ? 1 : 0,
      dept.leaveFrom || null,
      dept.leaveTill || null,
      leaveTitle,
      leaveMessage,
      dept.leaveShowTiming !== false ? 1 : 0,
      (dept.leaveTimingText || '').trim(),
      dept.status || 'active',
      createdAt
    );

    return this.getById(id)!;
  }

  public update(id: string, updates: Partial<Department>): Department | null {
    const current = this.getById(id);
    if (!current) return null;

    const updated = { ...current, ...updates };
    const nextFloorId = updated.floorId ?? null;
    const nextFloorText = nextFloorId ? (updated.floor || 'Unassigned').trim() || 'Unassigned' : 'Unassigned';

    // Auto-reset custom speech text only if leave, schedule, doctor name, or off-hours message values actually change
    const scheduleOrLeaveChanged =
      (updated.leaveFrom || null) !== (current.leaveFrom || null) ||
      (updated.leaveTill || null) !== (current.leaveTill || null) ||
      (updated.leaveMessage || DEFAULT_LEAVE_MESSAGE).trim() !== (current.leaveMessage || DEFAULT_LEAVE_MESSAGE).trim() ||
      Boolean(updated.leaveEnabled) !== Boolean(current.leaveEnabled) ||
      Boolean(updated.scheduleEnabled) !== Boolean(current.scheduleEnabled) ||
      JSON.stringify(updated.visitingDays ?? DEFAULT_VISITING_DAYS) !== JSON.stringify(current.visitingDays ?? DEFAULT_VISITING_DAYS) ||
      JSON.stringify(updated.visitingSlots ?? DEFAULT_VISITING_SLOTS) !== JSON.stringify(current.visitingSlots ?? DEFAULT_VISITING_SLOTS) ||
      (updated.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE).trim() !== (current.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE).trim() ||
      (updated.doctorName || '').trim() !== (current.doctorName || '').trim();

    const nextSpeechHi = updates.customSpeechTextHindi !== undefined
      ? updates.customSpeechTextHindi
      : (scheduleOrLeaveChanged ? null : current.customSpeechTextHindi || null);

    const nextSpeechEn = updates.customSpeechTextEnglish !== undefined
      ? updates.customSpeechTextEnglish
      : (scheduleOrLeaveChanged ? null : current.customSpeechTextEnglish || null);

    sqlite.prepare(`
      UPDATE departments
      SET name = ?, code = ?, floor_id = ?, floor = ?, doctor_name = ?, description = ?,
          default_queue_url = ?, default_playlist_id = ?,
          schedule_enabled = ?, visiting_days = ?, visiting_slots = ?,
          off_hours_title = ?, off_hours_message = ?,
          leave_enabled = ?, leave_from = ?, leave_till = ?,
          leave_title = ?, leave_message = ?, leave_show_timing = ?, leave_timing_text = ?,
          custom_speech_text_hindi = ?, custom_speech_text_english = ?,
          status = ?
      WHERE id = ?
    `).run(
      updated.name.trim(),
      updated.code.trim().toUpperCase(),
      nextFloorId,
      nextFloorText,
      (updated.doctorName || '').trim(),
      (updated.description || '').trim(),
      updated.defaultQueueUrl.trim(),
      updated.defaultPlaylistId || null,
      updated.scheduleEnabled ? 1 : 0,
      JSON.stringify(updated.visitingDays ?? DEFAULT_VISITING_DAYS),
      JSON.stringify(updated.visitingSlots ?? DEFAULT_VISITING_SLOTS),
      (updated.offHoursTitle || DEFAULT_OFF_HOURS_TITLE).trim() || DEFAULT_OFF_HOURS_TITLE,
      (updated.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE).trim() || DEFAULT_OFF_HOURS_MESSAGE,
      updated.leaveEnabled ? 1 : 0,
      updated.leaveFrom || null,
      updated.leaveTill || null,
      (updated.leaveTitle || DEFAULT_LEAVE_TITLE).trim() || DEFAULT_LEAVE_TITLE,
      (updated.leaveMessage || DEFAULT_LEAVE_MESSAGE).trim() || DEFAULT_LEAVE_MESSAGE,
      updated.leaveShowTiming !== false ? 1 : 0,
      (updated.leaveTimingText || '').trim(),
      nextSpeechHi || null,
      nextSpeechEn || null,
      updated.status,
      id
    );

    return this.getById(id)!;
  }

  public delete(id: string): boolean {
    const res = sqlite.prepare('DELETE FROM departments WHERE id = ?').run(id);
    return res.changes > 0;
  }
}

export const departmentRepo = new DepartmentRepository();
