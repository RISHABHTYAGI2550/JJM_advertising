import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-floors-test-'));
const tempDbPath = path.join(tempDir, 'floors-test.db');
process.env.DB_PATH = tempDbPath;

// Import after DB_PATH is configured
import Database from 'better-sqlite3';

// Pre-seed a legacy database schema (before floors table / floor_id existed)
// so we verify safe additive migration + case/whitespace merging + Unknown Floor handling.
const preDb = new Database(tempDbPath);
preDb.exec(`
  CREATE TABLE system_versions (id TEXT PRIMARY KEY, version_number INTEGER NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE departments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    floor TEXT NOT NULL,
    description TEXT,
    default_queue_url TEXT NOT NULL,
    default_playlist_id TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );
  CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
  INSERT INTO schema_migrations (id, applied_at) VALUES ('SEED_DEFAULT_DEPARTMENTS_V1', '2026-01-01T00:00:00Z');
  INSERT INTO schema_migrations (id, applied_at) VALUES ('DEPT_DOCTOR_BACKFILL_V1', '2026-01-01T00:00:00Z');
  INSERT INTO departments (id, name, code, floor, description, default_queue_url, status, created_at)
  VALUES
    ('DEP-1', 'Pediatrics', 'DOC1', '1st Floor, Block-A', 'Dr. A', 'https://example.com/1', 'active', '2026-01-01T00:00:00Z'),
    ('DEP-2', 'Medicine', 'DOC2', '  1st   floor,  block-a ', 'Dr. B', 'https://example.com/2', 'active', '2026-01-01T00:00:01Z'),
    ('DEP-3', 'Ortho', 'DOC3', 'Ground Floor, Block-B', 'Dr. C', 'https://example.com/3', 'active', '2026-01-01T00:00:02Z'),
    ('DEP-4', 'Cardiology', 'DOC4', 'Unknown Floor', 'Dr. D', 'https://example.com/4', 'active', '2026-01-01T00:00:03Z'),
    ('DEP-5', 'ENT', 'DOC5', '   ', 'Dr. E', 'https://example.com/5', 'active', '2026-01-01T00:00:04Z');
`);
preDb.close();

import { initDatabaseSchema, sqlite } from '../db/sqlite';
import {
  floorRepo,
  FloorConflictError,
  FloorValidationError,
} from '../db/repositories/floorRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';

test('one-time floor migration merges case/whitespace variants, sets Unknown/empty to Unassigned, and never recreates deleted floors', () => {
  const floors = floorRepo.getAll();
  assert.equal(floors.length, 2, 'Expected exactly 2 distinct floors from legacy migration');
  assert.equal(floors[0].name, 'Ground Floor, Block-B');
  assert.equal(floors[1].name, '1st Floor, Block-A');

  const d1 = departmentRepo.getById('DEP-1')!;
  const d2 = departmentRepo.getById('DEP-2')!;
  const d4 = departmentRepo.getById('DEP-4')!;
  const d5 = departmentRepo.getById('DEP-5')!;

  assert.equal(d1.floorId, d2.floorId);
  assert.equal(d1.floor, '1st Floor, Block-A');
  assert.equal(d4.floorId, null);
  assert.equal(d4.floor, 'Unassigned');
  assert.equal(d5.floorId, null);
  assert.equal(d5.floor, 'Unassigned');

  // Delete Ground Floor, Block-B after moving DEP-3 to Unassigned, then re-run initDatabaseSchema()
  const ground = floors[0];
  floorRepo.deleteWithAssignments(ground.id, { 'DEP-3': null });
  initDatabaseSchema();

  const afterRestartFloors = floorRepo.getAll();
  assert.equal(afterRestartFloors.length, 1);
  assert.equal(afterRestartFloors[0].name, '1st Floor, Block-A');
  assert.equal(departmentRepo.getById('DEP-3')!.floorId, null);
  assert.equal(departmentRepo.getById('DEP-3')!.floor, 'Unassigned');
});

test('create, rename, reorder, duplicate/reserved checks, and atomic delete settlement', () => {
  const f2 = floorRepo.create('  2nd   Floor  ');
  assert.equal(f2.name, '2nd Floor');

  assert.throws(() => floorRepo.create('2ND FLOOR'), FloorConflictError);
  assert.throws(() => floorRepo.create('Unassigned'), FloorValidationError);
  assert.throws(() => floorRepo.create('Unknown Floor'), FloorValidationError);

  const f1 = floorRepo.getByNameIgnoreCase('1st floor, block-a')!;
  floorRepo.reorder([f2.id, f1.id]);
  const reordered = floorRepo.getAll();
  assert.deepEqual(
    reordered.map((f) => f.id),
    [f2.id, f1.id]
  );

  // Rename f1 and confirm linked departments update synced floor name cleanly
  floorRepo.rename(f1.id, 'First Floor Main');
  const d1 = departmentRepo.getById('DEP-1')!;
  assert.equal(d1.floorId, f1.id);
  assert.equal(d1.floor, 'First Floor Main');

  // Cannot delete non-empty floor without assigning every department
  assert.throws(
    () => floorRepo.deleteWithAssignments(f1.id, { 'DEP-1': f2.id }),
    (err: any) => err instanceof FloorValidationError && err.code === 'ASSIGNMENTS_REQUIRED'
  );
  // Confirm rollback: DEP-1 is still on f1
  assert.equal(departmentRepo.getById('DEP-1')!.floorId, f1.id);

  // Reject deleting while assigning to unknown floorId
  assert.throws(
    () =>
      floorRepo.deleteWithAssignments(f1.id, {
        'DEP-1': 'FLR-DOES-NOT-EXIST',
        'DEP-2': null,
      }),
    FloorValidationError
  );
  assert.equal(departmentRepo.getById('DEP-1')!.floorId, f1.id);

  // Valid atomic delete moving DEP-1 -> f2 and DEP-2 -> Unassigned
  const result = floorRepo.deleteWithAssignments(f1.id, {
    'DEP-1': f2.id,
    'DEP-2': null,
  });
  assert.equal(result.movedDepartments.length, 2);
  assert.equal(floorRepo.getById(f1.id), undefined);
  assert.equal(departmentRepo.getById('DEP-1')!.floorId, f2.id);
  assert.equal(departmentRepo.getById('DEP-1')!.floor, '2nd Floor');
  assert.equal(departmentRepo.getById('DEP-2')!.floorId, null);
  assert.equal(departmentRepo.getById('DEP-2')!.floor, 'Unassigned');
});

test('updating only department floor preserves visiting schedule and leave data', () => {
  const f3 = floorRepo.create('3rd Floor');
  const updatedWithSchedule = departmentRepo.update('DEP-4', {
    doctorName: 'Dr. Ashok Goel',
    scheduleEnabled: true,
    visitingDays: [1, 3, 5],
    visitingSlots: [{ start: '10:00', end: '13:30' }],
    offHoursTitle: 'Custom Title',
    offHoursMessage: 'Custom Msg',
    leaveEnabled: true,
    leaveFrom: '2026-12-01',
    leaveTill: '2026-12-05',
    leaveTitle: 'Holiday',
    leaveMessage: 'Away',
    leaveShowTiming: false,
    leaveTimingText: '10am-1pm',
  })!;
  assert.equal(updatedWithSchedule.scheduleEnabled, true);

  const floorOnly = departmentRepo.update('DEP-4', {
    floorId: f3.id,
    floor: f3.name,
  })!;

  assert.equal(floorOnly.floorId, f3.id);
  assert.equal(floorOnly.floor, '3rd Floor');
  assert.equal(floorOnly.doctorName, 'Dr. Ashok Goel');
  assert.equal(floorOnly.scheduleEnabled, true);
  assert.deepEqual(floorOnly.visitingDays, [1, 3, 5]);
  assert.deepEqual(floorOnly.visitingSlots, [{ start: '10:00', end: '13:30' }]);
  assert.equal(floorOnly.leaveEnabled, true);
  assert.equal(floorOnly.leaveFrom, '2026-12-01');
  assert.equal(floorOnly.leaveTill, '2026-12-05');
  assert.equal(floorOnly.leaveShowTiming, false);
});

test.after(() => {
  try {
    sqlite.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});
