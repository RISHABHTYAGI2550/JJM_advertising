import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import {
  enforcePermissionDependencies,
  getPermValue,
  normalizePermissions,
  PERMISSION_REGISTRY,
} from '../services/permissions';

const resolveDataDir = (): string => {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    return path.resolve(path.join(__dirname, '../..'), process.env.DATA_DIR.trim());
  }
  return path.join(__dirname, '../../data');
};

const resolveDbPath = (): string => {
  if (process.env.DB_PATH && process.env.DB_PATH.trim()) {
    return path.resolve(path.join(__dirname, '../..'), process.env.DB_PATH.trim());
  }
  return path.join(resolveDataDir(), 'hospital_signage.db');
};

export const DB_PATH = resolveDbPath();
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const sqlite = new Database(DB_PATH);

// Enable WAL mode for high concurrent read performance and ACID write transactions
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

// Initialize schema tables
export function initDatabaseSchema() {
  sqlite.exec(`
    -- System Versions (Monotonically Increasing Sequence Counters)
    CREATE TABLE IF NOT EXISTS system_versions (
      id TEXT PRIMARY KEY,
      version_number INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Admin Auth Sessions (survives restarts)
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'SUPER_ADMIN',
      role TEXT NOT NULL DEFAULT 'super_admin',
      created_at INTEGER NOT NULL
    );

    -- Sub-Users (created/managed exclusively by the single Super Admin)
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_active INTEGER NOT NULL DEFAULT 1,
      can_change_own_password INTEGER NOT NULL DEFAULT 0,
      permissions_version INTEGER NOT NULL DEFAULT 1,
      permissions_json TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);

    -- Login Attempts / Lockout Tracker (5 wrong attempts -> 15-minute lock)
    CREATE TABLE IF NOT EXISTS login_attempts (
      attempt_key TEXT PRIMARY KEY,
      failed_count INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      updated_at INTEGER NOT NULL
    );

    -- Floors
    CREATE TABLE IF NOT EXISTS floors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      sort_order INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_floors_name_nocase ON floors(name COLLATE NOCASE);

    -- Departments
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      floor_id TEXT REFERENCES floors(id),
      floor TEXT NOT NULL,
      doctor_name TEXT NOT NULL DEFAULT '',
      description TEXT,
      default_queue_url TEXT NOT NULL,
      default_playlist_id TEXT,
      schedule_enabled INTEGER NOT NULL DEFAULT 0,
      visiting_days TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]',
      visiting_slots TEXT NOT NULL DEFAULT '[{"start":"09:00","end":"14:00"}]',
      off_hours_title TEXT NOT NULL DEFAULT 'Doctor Not Available',
      off_hours_message TEXT NOT NULL DEFAULT '{doctor} is not available right now. Next visit: {next}',
      leave_enabled INTEGER NOT NULL DEFAULT 0,
      leave_from TEXT,
      leave_till TEXT,
      leave_title TEXT NOT NULL DEFAULT 'Doctor On Leave',
      leave_message TEXT NOT NULL DEFAULT '{doctor} is on leave from {from} to {till}.',
      leave_show_timing INTEGER NOT NULL DEFAULT 1,
      leave_timing_text TEXT NOT NULL DEFAULT '',
      custom_speech_text_hindi TEXT DEFAULT NULL,
      custom_speech_text_english TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    -- Schema Migrations / One-Time Seed Tracking
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    -- Application Settings & Admin Credential Hashes
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Physical Hardware Devices
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      device_token TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL,
      model TEXT,
      app_version TEXT NOT NULL,
      ip_address TEXT,
      mac_address TEXT,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- Screens (Logical Display Slots)
    CREATE TABLE IF NOT EXISTS screens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      department_id TEXT NOT NULL REFERENCES departments(id),
      device_id TEXT REFERENCES devices(id),
      location TEXT NOT NULL,
      queue_url TEXT NOT NULL,
      stale_threshold_seconds INTEGER NOT NULL DEFAULT 180,
      target_config_version INTEGER NOT NULL DEFAULT 1,
      applied_config_version INTEGER NOT NULL DEFAULT 0,
      media_manifest_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      connection_status TEXT NOT NULL DEFAULT 'offline',
      health_status TEXT NOT NULL DEFAULT 'OFFLINE',
      current_content TEXT NOT NULL DEFAULT 'queue',
      current_campaign_id TEXT,
      playlist_id TEXT DEFAULT 'PL-DEFAULT',
      device_token TEXT,
      player_version TEXT DEFAULT '1.0.0',
      is_paused INTEGER NOT NULL DEFAULT 0,
      power_state TEXT DEFAULT 'on',
      rotation INTEGER NOT NULL DEFAULT 0,
      latest_snapshot TEXT,
      latest_snapshot_time TEXT,
      desired_volume INTEGER DEFAULT NULL,
      desired_muted INTEGER DEFAULT 0,
      actual_volume INTEGER DEFAULT NULL,
      actual_muted INTEGER DEFAULT NULL,
      is_volume_fixed INTEGER DEFAULT 0,
      sound_error_message TEXT DEFAULT NULL,
      auto_speak_enabled INTEGER NOT NULL DEFAULT 1,
      auto_speak_interval_minutes INTEGER NOT NULL DEFAULT 5,
      auto_speak_language TEXT NOT NULL DEFAULT 'both',
      tts_hindi_available INTEGER NOT NULL DEFAULT 0,
      tts_english_available INTEGER NOT NULL DEFAULT 0,
      last_heartbeat TEXT,
      last_heartbeat_at TEXT,
      last_sync_at TEXT,
      device_metadata TEXT,
      created_at TEXT NOT NULL
    );

    -- Pairing Sessions
    CREATE TABLE IF NOT EXISTS pairing_sessions (
      pairing_code TEXT PRIMARY KEY,
      socket_id TEXT,
      device_metadata TEXT,
      screen_id TEXT REFERENCES screens(id) ON DELETE SET NULL,
      device_token TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    -- Media Items
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      url TEXT NOT NULL,
      sha256_hash TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      duration INTEGER NOT NULL,
      dimensions TEXT,
      tags TEXT,
      category TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    -- Playlists
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      items TEXT NOT NULL, -- JSON array of PlaylistItem
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    -- Campaigns
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      type TEXT NOT NULL DEFAULT 'global',
      content_type TEXT DEFAULT 'single_image',
      media_id TEXT REFERENCES media(id),
      media_url TEXT,
      playlist_id TEXT,
      priority INTEGER NOT NULL DEFAULT 50,
      interval_minutes INTEGER NOT NULL DEFAULT 3,
      display_duration_seconds INTEGER NOT NULL DEFAULT 15,
      video_muted INTEGER NOT NULL DEFAULT 1,
      days_of_week TEXT NOT NULL, -- JSON array of ints [0,1,2,3,4,5,6]
      start_date TEXT,
      end_date TEXT,
      start_time TEXT,
      end_time TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    -- Campaign Targets (Many-to-Many with strict targeting)
    CREATE TABLE IF NOT EXISTS campaign_targets (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL, -- 'ALL', 'DEPARTMENT', 'SCREEN'
      target_id TEXT NOT NULL    -- 'all', or deptId, or screenId
    );

    -- Device Commands (Strict 5-Stage Lifecycle)
    CREATE TABLE IF NOT EXISTS device_commands (
      id TEXT PRIMARY KEY,
      screen_id TEXT NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
      device_id TEXT,
      command_type TEXT NOT NULL,
      payload TEXT,
      status TEXT NOT NULL DEFAULT 'CREATED',
      error_message TEXT,
      created_at TEXT NOT NULL,
      sent_at TEXT,
      received_at TEXT,
      applied_at TEXT,
      acknowledged_at TEXT,
      expires_at INTEGER NOT NULL
    );

    -- Emergency Events (Persistent & Target-Aware)
    CREATE TABLE IF NOT EXISTS emergency_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'critical',
      display_mode TEXT NOT NULL DEFAULT 'takeover',
      target_type TEXT NOT NULL DEFAULT 'ALL',
      target_ids TEXT NOT NULL, -- JSON array
      highlight_screen INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      play_beep INTEGER NOT NULL DEFAULT 1,
      use_tts INTEGER NOT NULL DEFAULT 1,
      language TEXT NOT NULL DEFAULT 'both',
      text_hindi TEXT,
      text_english TEXT,
      repeat_enabled INTEGER NOT NULL DEFAULT 1,
      repeat_interval_seconds INTEGER NOT NULL DEFAULT 60,
      emergency_volume INTEGER NOT NULL DEFAULT 100,
      version INTEGER NOT NULL DEFAULT 1,
      voice_stopped INTEGER NOT NULL DEFAULT 0,
      duration_seconds INTEGER,
      expires_at INTEGER,
      created_at TEXT NOT NULL,
      cleared_at TEXT
    );

    -- Audit Logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT,
      timestamp TEXT NOT NULL,
      user_id TEXT
    );

    -- TV Device Audit Logs (6-day rolling retention, shown in Admin Dashboard only)
    CREATE TABLE IF NOT EXISTS tv_audit_logs (
      id TEXT PRIMARY KEY,
      screen_id TEXT NOT NULL,
      screen_name TEXT,
      department_id TEXT,
      department_name TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      category TEXT NOT NULL DEFAULT 'lifecycle',
      details TEXT NOT NULL,
      campaign_id TEXT,
      campaign_name TEXT,
      metadata_json TEXT,
      timestamp TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- Create Indexes for performance
    CREATE INDEX IF NOT EXISTS idx_screens_department ON screens(department_id);
    CREATE INDEX IF NOT EXISTS idx_screens_health ON screens(health_status);
    CREATE INDEX IF NOT EXISTS idx_campaign_targets ON campaign_targets(campaign_id, target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_commands_screen ON device_commands(screen_id, status);
    CREATE INDEX IF NOT EXISTS idx_emergency_active ON emergency_events(is_active);
    CREATE INDEX IF NOT EXISTS idx_tv_audit_logs_timestamp ON tv_audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_tv_audit_logs_screen ON tv_audit_logs(screen_id, timestamp DESC);
  `);

  // Ensure initial system version sequence exists
  const row = sqlite.prepare("SELECT * FROM system_versions WHERE id = 'GLOBAL_CONFIG'").get();
  if (!row) {
    sqlite.prepare("INSERT INTO system_versions (id, version_number, updated_at) VALUES ('GLOBAL_CONFIG', 1, ?)").run(new Date().toISOString());
  }
  const mediaRow = sqlite.prepare("SELECT * FROM system_versions WHERE id = 'MEDIA_MANIFEST'").get();
  if (!mediaRow) {
    sqlite.prepare("INSERT INTO system_versions (id, version_number, updated_at) VALUES ('MEDIA_MANIFEST', 1, ?)").run(new Date().toISOString());
  }

  // Safe migration for rotation column
  try {
    sqlite.exec("ALTER TABLE screens ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0;");
  } catch (e: any) {}

  try {
    sqlite.exec("ALTER TABLE emergency_events ADD COLUMN play_beep INTEGER NOT NULL DEFAULT 1;");
    sqlite.exec("ALTER TABLE emergency_events ADD COLUMN use_tts INTEGER NOT NULL DEFAULT 1;");
  } catch (e: any) {}

  try {
    sqlite.exec("ALTER TABLE campaigns ADD COLUMN video_muted INTEGER NOT NULL DEFAULT 1;");
  } catch (e: any) {}

  // Safe additive migration: created_by ownership columns for media, playlists, campaigns
  for (const tbl of ['media', 'playlists', 'campaigns'] as const) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'created_by')) {
        sqlite.exec(`ALTER TABLE ${tbl} ADD COLUMN created_by TEXT;`);
      }
    } catch (e: any) {
      console.error(`Error adding created_by to ${tbl}:`, e.message);
    }
  }

  // Safe additive migration for admin_sessions user tracking & one-time session reset
  try {
    const sessCols = sqlite.prepare("PRAGMA table_info(admin_sessions)").all() as Array<{ name: string }>;
    const existingSessCols = new Set(sessCols.map((c) => c.name));
    if (!existingSessCols.has('user_id')) {
      sqlite.exec("ALTER TABLE admin_sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'SUPER_ADMIN';");
    }
    if (!existingSessCols.has('role')) {
      sqlite.exec("ALTER TABLE admin_sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'super_admin';");
    }
    const sessMigDone = sqlite
      .prepare("SELECT 1 FROM schema_migrations WHERE id = 'AUTH_SESSIONS_USER_MIGRATION_V1'")
      .get();
    if (!sessMigDone) {
      sqlite.exec('DELETE FROM admin_sessions;');
      sqlite
        .prepare("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES ('AUTH_SESSIONS_USER_MIGRATION_V1', ?)")
        .run(new Date().toISOString());
    }
  } catch (e: any) {
    console.error('Error migrating admin_sessions columns:', e.message);
  }

  // Safe additive migration for users table columns
  try {
    const userCols = sqlite.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    const existingUserCols = new Set(userCols.map((c) => c.name));
    const userAlterStatements: Array<[string, string]> = [
      ['status', "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';"],
      ['permissions_version', 'ALTER TABLE users ADD COLUMN permissions_version INTEGER NOT NULL DEFAULT 1;'],
      ['failed_attempts', 'ALTER TABLE users ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;'],
      ['locked_until', 'ALTER TABLE users ADD COLUMN locked_until INTEGER;'],
      ['last_login_at', 'ALTER TABLE users ADD COLUMN last_login_at TEXT;'],
    ];
    for (const [colName, sql] of userAlterStatements) {
      if (!existingUserCols.has(colName)) {
        sqlite.exec(sql);
      }
    }
  } catch (e: any) {
    console.error('Error migrating users columns:', e.message);
  }

  // Safe additive migrations for departments columns
  try {
    const deptCols = sqlite.prepare("PRAGMA table_info(departments)").all() as Array<{ name: string }>;
    const existingDeptCols = new Set(deptCols.map((c) => c.name));
    const deptAlterStatements: Array<[string, string]> = [
      ['doctor_name', "ALTER TABLE departments ADD COLUMN doctor_name TEXT NOT NULL DEFAULT '';"],
      ['schedule_enabled', 'ALTER TABLE departments ADD COLUMN schedule_enabled INTEGER NOT NULL DEFAULT 0;'],
      ['visiting_days', "ALTER TABLE departments ADD COLUMN visiting_days TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]';"],
      [
        'visiting_slots',
        'ALTER TABLE departments ADD COLUMN visiting_slots TEXT NOT NULL DEFAULT \'[{"start":"09:00","end":"14:00"}]\';',
      ],
      ['off_hours_title', "ALTER TABLE departments ADD COLUMN off_hours_title TEXT NOT NULL DEFAULT 'Doctor Not Available';"],
      [
        'off_hours_message',
        "ALTER TABLE departments ADD COLUMN off_hours_message TEXT NOT NULL DEFAULT '{doctor} is not available right now. Next visit: {next}';",
      ],
      ['leave_enabled', 'ALTER TABLE departments ADD COLUMN leave_enabled INTEGER NOT NULL DEFAULT 0;'],
      ['leave_from', 'ALTER TABLE departments ADD COLUMN leave_from TEXT;'],
      ['leave_till', 'ALTER TABLE departments ADD COLUMN leave_till TEXT;'],
      ['leave_title', "ALTER TABLE departments ADD COLUMN leave_title TEXT NOT NULL DEFAULT 'Doctor On Leave';"],
      [
        'leave_message',
        "ALTER TABLE departments ADD COLUMN leave_message TEXT NOT NULL DEFAULT '{doctor} is on leave from {from} to {till}.';",
      ],
      ['leave_show_timing', 'ALTER TABLE departments ADD COLUMN leave_show_timing INTEGER NOT NULL DEFAULT 1;'],
      ['leave_timing_text', "ALTER TABLE departments ADD COLUMN leave_timing_text TEXT NOT NULL DEFAULT '';"],
      ['floor_id', 'ALTER TABLE departments ADD COLUMN floor_id TEXT REFERENCES floors(id);'],
      ['custom_speech_text_hindi', 'ALTER TABLE departments ADD COLUMN custom_speech_text_hindi TEXT DEFAULT NULL;'],
      ['custom_speech_text_english', 'ALTER TABLE departments ADD COLUMN custom_speech_text_english TEXT DEFAULT NULL;'],
    ];
    for (const [colName, sql] of deptAlterStatements) {
      if (!existingDeptCols.has(colName)) {
        sqlite.exec(sql);
      }
    }
  } catch (e: any) {
    console.error('Error migrating departments columns:', e.message);
  }

  // Safe additive migrations for screens sound control columns
  try {
    const screenCols = sqlite.prepare("PRAGMA table_info(screens)").all() as Array<{ name: string }>;
    const existingScreenCols = new Set(screenCols.map((c) => c.name));
    const screenAlterStatements: Array<[string, string]> = [
      ['desired_volume', 'ALTER TABLE screens ADD COLUMN desired_volume INTEGER DEFAULT NULL;'],
      ['desired_muted', 'ALTER TABLE screens ADD COLUMN desired_muted INTEGER DEFAULT 0;'],
      ['actual_volume', 'ALTER TABLE screens ADD COLUMN actual_volume INTEGER DEFAULT NULL;'],
      ['actual_muted', 'ALTER TABLE screens ADD COLUMN actual_muted INTEGER DEFAULT NULL;'],
      ['is_volume_fixed', 'ALTER TABLE screens ADD COLUMN is_volume_fixed INTEGER DEFAULT 0;'],
      ['sound_error_message', 'ALTER TABLE screens ADD COLUMN sound_error_message TEXT DEFAULT NULL;'],
      ['auto_speak_enabled', 'ALTER TABLE screens ADD COLUMN auto_speak_enabled INTEGER NOT NULL DEFAULT 1;'],
      ['auto_speak_interval_minutes', 'ALTER TABLE screens ADD COLUMN auto_speak_interval_minutes INTEGER NOT NULL DEFAULT 5;'],
      ['auto_speak_language', "ALTER TABLE screens ADD COLUMN auto_speak_language TEXT NOT NULL DEFAULT 'both';"],
      ['tts_hindi_available', 'ALTER TABLE screens ADD COLUMN tts_hindi_available INTEGER NOT NULL DEFAULT 0;'],
      ['tts_english_available', 'ALTER TABLE screens ADD COLUMN tts_english_available INTEGER NOT NULL DEFAULT 0;'],
    ];
    for (const [colName, sql] of screenAlterStatements) {
      if (!existingScreenCols.has(colName)) {
        sqlite.exec(sql);
      }
    }
  } catch (e: any) {
    console.error('Error migrating screens sound columns:', e.message);
  }

  // Safe additive migrations for emergency_events voice control columns
  try {
    const emergCols = sqlite.prepare("PRAGMA table_info(emergency_events)").all() as Array<{ name: string }>;
    const existingEmergCols = new Set(emergCols.map((c) => c.name));
    const emergAlterStatements: Array<[string, string]> = [
      ['language', "ALTER TABLE emergency_events ADD COLUMN language TEXT NOT NULL DEFAULT 'both';"],
      ['text_hindi', 'ALTER TABLE emergency_events ADD COLUMN text_hindi TEXT DEFAULT NULL;'],
      ['text_english', 'ALTER TABLE emergency_events ADD COLUMN text_english TEXT DEFAULT NULL;'],
      ['repeat_enabled', 'ALTER TABLE emergency_events ADD COLUMN repeat_enabled INTEGER NOT NULL DEFAULT 1;'],
      ['repeat_interval_seconds', 'ALTER TABLE emergency_events ADD COLUMN repeat_interval_seconds INTEGER NOT NULL DEFAULT 60;'],
      ['emergency_volume', 'ALTER TABLE emergency_events ADD COLUMN emergency_volume INTEGER NOT NULL DEFAULT 100;'],
      ['version', 'ALTER TABLE emergency_events ADD COLUMN version INTEGER NOT NULL DEFAULT 1;'],
      ['voice_stopped', 'ALTER TABLE emergency_events ADD COLUMN voice_stopped INTEGER NOT NULL DEFAULT 0;'],
    ];
    for (const [colName, sql] of emergAlterStatements) {
      if (!existingEmergCols.has(colName)) {
        sqlite.exec(sql);
      }
    }
  } catch (e: any) {
    console.error('Error migrating emergency_events voice columns:', e.message);
  }

  // One-time, idempotent backfill: copy description values starting with "Dr" into empty doctor_name
  try {
    const backfillDone = sqlite
      .prepare("SELECT 1 FROM schema_migrations WHERE id = 'DEPT_DOCTOR_BACKFILL_V1'")
      .get();
    if (!backfillDone) {
      sqlite.exec(`
        UPDATE departments
        SET doctor_name = TRIM(description)
        WHERE TRIM(COALESCE(doctor_name, '')) = ''
          AND TRIM(COALESCE(description, '')) LIKE 'Dr%';
      `);
      sqlite
        .prepare("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES ('DEPT_DOCTOR_BACKFILL_V1', ?)")
        .run(new Date().toISOString());
    }
  } catch (e: any) {
    console.error('Error backfilling departments.doctor_name:', e.message);
  }

  // Ensure NONE campaign exists for overrides
  try {
    sqlite.prepare(`
      INSERT OR IGNORE INTO campaigns (
        id, name, type, content_type, priority, interval_minutes, display_duration_seconds, days_of_week, status, created_at
      ) VALUES (
        'NONE', 'Queue Only (Override)', 'global', 'only_queue', 0, 0, 0, '[]', 'active', ?
      )
    `).run(new Date().toISOString());
  } catch (e: any) {}

  // Seed default departments only once and never on a database that already has departments
  try {
    const seedDone = sqlite
      .prepare("SELECT 1 FROM schema_migrations WHERE id = 'SEED_DEFAULT_DEPARTMENTS_V1'")
      .get();
    if (!seedDone) {
      const existingCount = (sqlite.prepare('SELECT COUNT(*) AS cnt FROM departments').get() as { cnt: number }).cnt;
      if (existingCount === 0) {
        const depts = [
          { code: 'DOC038', name: 'Pediatrics', doctorName: 'Dr. Arun Pachauri', floor: '1st Floor, Block-A' },
          { code: 'DOC041', name: 'Radiology & Imaging', doctorName: 'Dr. Brij Mohan Goel', floor: 'Ground Floor, Block-A' },
          { code: 'DOC040', name: 'Cardiology', doctorName: 'Dr. Ashok Goel', floor: 'Unknown Floor' },
          { code: 'DOC039', name: 'Anaesthesia and Critical Care', doctorName: 'Dr. Yamini Goel', floor: 'Unknown Floor' },
          { code: 'DOC00031', name: 'Nephrology', doctorName: 'Dr Abhishek Goel', floor: 'Unknown Floor' },
          { code: 'DOC043', name: 'Obstetrics & Gynecology', doctorName: 'Dr. Ruchi Rastogi', floor: 'Unknown Floor' },
          { code: 'DOC042', name: 'General Surgery', doctorName: 'Dr. Pradeep Raj Rastogi', floor: 'Unknown Floor' },
          { code: 'DOC035', name: 'Surgeon', doctorName: 'Dr. Altaf Hussain Bhat', floor: 'Unknown Floor' },
          { code: 'DOC037', name: 'Orthopedics', doctorName: 'Dr. Ashok Kumar Sirohi', floor: 'Ground Floor, Block-B' },
          { code: 'DOC036', name: 'General Medicine', doctorName: 'Dr. Swami Prasad Gupta', floor: '1st Floor, Block-A' }
        ];

        const insertDept = sqlite.prepare(`
          INSERT OR IGNORE INTO departments (id, name, code, floor, doctor_name, description, default_queue_url, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
        `);

        const now = new Date().toISOString();
        for (const d of depts) {
          const id = require('crypto').randomUUID ? require('crypto').randomUUID() : Math.random().toString(36).substring(2, 15);
          insertDept.run(
            id,
            d.name,
            d.code,
            d.floor,
            d.doctorName,
            '',
            'https://hms.jjmhospitalkashipur.com/qd/' + d.code,
            now
          );
        }
      }
      sqlite
        .prepare("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES ('SEED_DEFAULT_DEPARTMENTS_V1', ?)")
        .run(new Date().toISOString());
    }
  } catch (e: any) {
    console.error('Error seeding departments:', e.message);
  }

  // One-time, idempotent migration: promote distinct department floor text values to floors table
  // and link departments.floor_id (empty or "Unknown Floor" -> NULL / "Unassigned").
  // Deleted floors never reappear on future restarts because MIGRATE_FLOORS_V1 is recorded once.
  try {
    const floorMigrateDone = sqlite
      .prepare("SELECT 1 FROM schema_migrations WHERE id = 'MIGRATE_FLOORS_V1'")
      .get();
    if (!floorMigrateDone) {
      const migrateTx = sqlite.transaction(() => {
        const existingDepts = sqlite
          .prepare('SELECT id, floor, floor_id FROM departments ORDER BY created_at ASC, name ASC')
          .all() as Array<{ id: string; floor: string | null; floor_id: string | null }>;

        const existingFloors = sqlite
          .prepare('SELECT id, name, sort_order FROM floors ORDER BY sort_order ASC, created_at ASC')
          .all() as Array<{ id: string; name: string; sort_order: number }>;

        const floorByLower = new Map<string, { id: string; name: string }>();
        let nextSortOrder = 0;
        for (const fl of existingFloors) {
          floorByLower.set(fl.name.replace(/\s+/g, ' ').trim().toLowerCase(), {
            id: fl.id,
            name: fl.name,
          });
          if (fl.sort_order >= nextSortOrder) {
            nextSortOrder = fl.sort_order + 1;
          }
        }

        const normalizeText = (raw: string | null): string =>
          (raw || '').replace(/\s+/g, ' ').trim();

        const floorSortRank = (name: string): [number, number, string] => {
          const lower = name.toLowerCase();
          if (lower.includes('basement')) return [0, 0, lower];
          if (lower.includes('lower ground')) return [0, 1, lower];
          if (lower.includes('ground')) return [1, 0, lower];
          const numMatch = lower.match(/\b(\d+)\s*(?:st|nd|rd|th)?\b/);
          if (numMatch) return [2, Number(numMatch[1]), lower];
          return [3, 0, lower];
        };

        // Collect all distinct non-unassigned floor names first so initial sort order is natural
        const pendingNamesByLower = new Map<string, string>();
        for (const dept of existingDepts) {
          const clean = normalizeText(dept.floor);
          const lower = clean.toLowerCase();
          if (!clean || lower === 'unknown floor' || lower === 'unassigned') continue;
          if (!floorByLower.has(lower) && !pendingNamesByLower.has(lower)) {
            pendingNamesByLower.set(lower, clean);
          }
        }

        const sortedNewFloors = Array.from(pendingNamesByLower.entries()).sort((a, b) => {
          const ra = floorSortRank(a[1]);
          const rb = floorSortRank(b[1]);
          if (ra[0] !== rb[0]) return ra[0] - rb[0];
          if (ra[1] !== rb[1]) return ra[1] - rb[1];
          return ra[2].localeCompare(rb[2]);
        });

        const insertFloor = sqlite.prepare(
          'INSERT INTO floors (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)'
        );
        const nowIso = new Date().toISOString();
        for (const [lower, displayName] of sortedNewFloors) {
          const id = `FLR-${(require('crypto').randomUUID ? require('crypto').randomUUID() : Math.random().toString(36).substring(2, 10)).slice(0, 8).toUpperCase()}`;
          insertFloor.run(id, displayName, nextSortOrder++, nowIso);
          floorByLower.set(lower, { id, name: displayName });
        }

        const updateDeptFloor = sqlite.prepare(
          'UPDATE departments SET floor_id = ?, floor = ? WHERE id = ?'
        );
        for (const dept of existingDepts) {
          const clean = normalizeText(dept.floor);
          const lower = clean.toLowerCase();
          if (!clean || lower === 'unknown floor' || lower === 'unassigned') {
            updateDeptFloor.run(null, 'Unassigned', dept.id);
          } else {
            const matched = floorByLower.get(lower);
            if (matched) {
              updateDeptFloor.run(matched.id, matched.name, dept.id);
            } else {
              updateDeptFloor.run(null, 'Unassigned', dept.id);
            }
          }
        }

        sqlite
          .prepare("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES ('MIGRATE_FLOORS_V1', ?)")
          .run(new Date().toISOString());
      });
      migrateTx();
    }
  } catch (e: any) {
    console.error('Error migrating floors:', e.message);
  }

  // Safe additive migration: backfill missing page/tab/view dependencies for existing users
  try {
    const permMigrateDone = sqlite
      .prepare("SELECT 1 FROM schema_migrations WHERE id = 'USER_PERMISSIONS_DEPENDENCY_BACKFILL_V1'")
      .get();

    if (!permMigrateDone) {
      const users = sqlite
        .prepare('SELECT id, email, permissions_version, permissions_json FROM users')
        .all() as Array<{
        id: string;
        email: string;
        permissions_version: number;
        permissions_json: string;
      }>;

      let totalUpdated = 0;
      const now = new Date().toISOString();
      const updateStmt = sqlite.prepare(
        'UPDATE users SET permissions_json = ?, permissions_version = permissions_version + 1, updated_at = ? WHERE id = ?'
      );

      const permMigrateTx = sqlite.transaction(() => {
        for (const u of users) {
          let raw: any;
          try {
            raw = JSON.parse(u.permissions_json);
          } catch {
            continue;
          }
          const original = normalizePermissions(raw);
          const enforced = enforcePermissionDependencies(original);

          const addedKeys: string[] = [];
          for (const entry of PERMISSION_REGISTRY) {
            if (!getPermValue(original, entry.key) && getPermValue(enforced, entry.key)) {
              addedKeys.push(entry.key);
            }
          }

          if (addedKeys.length > 0) {
            updateStmt.run(JSON.stringify(enforced), now, u.id);
            totalUpdated++;
            console.log(
              `[Migration] Backfilled missing dependencies for user ${u.id} (${u.email}): added [${addedKeys.join(', ')}]`
            );
          }
        }

        sqlite
          .prepare(
            "INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES ('USER_PERMISSIONS_DEPENDENCY_BACKFILL_V1', ?)"
          )
          .run(now);
      });

      permMigrateTx();
      if (totalUpdated === 0) {
        console.log('[Migration] All existing users have complete permission dependencies. No backfill needed.');
      } else {
        console.log(`[Migration] Completed permission dependency backfill for ${totalUpdated} user(s).`);
      }
    }
  } catch (e: any) {
    console.error('Error migrating user permissions:', e.message);
  }
}

// Automatically init schema on import
initDatabaseSchema();
