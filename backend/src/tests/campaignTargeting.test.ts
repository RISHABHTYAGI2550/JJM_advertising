import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-campaign-targeting-'));
const tempDbPath = path.join(tempDir, 'campaign-targeting.db');

process.env.DB_PATH = tempDbPath;
process.env.DISABLE_SERVER_LISTEN = 'true';
process.env.ADMIN_EMAIL = 'sa@jjmhospital.org';
process.env.ADMIN_PASSWORD = 'SuperSecretPass!99';
process.env.ADMIN_PIN = '123456';

const { sqlite } = require('../db/sqlite') as typeof import('../db/sqlite');
const { floorRepo } = require('../db/repositories/floorRepository') as typeof import('../db/repositories/floorRepository');
const { departmentRepo } = require('../db/repositories/departmentRepository') as typeof import('../db/repositories/departmentRepository');
const { screenRepo } = require('../db/repositories/screenRepository') as typeof import('../db/repositories/screenRepository');
const { mediaRepo } = require('../db/repositories/mediaRepository') as typeof import('../db/repositories/mediaRepository');
const { campaignRepo } = require('../db/repositories/campaignRepository') as typeof import('../db/repositories/campaignRepository');
const { userRepo } = require('../db/repositories/userRepository') as typeof import('../db/repositories/userRepository');
const { createSession } = require('../services/authService') as typeof import('../services/authService');
const { resolverService } = require('../services/resolverService') as typeof import('../services/resolverService');
const { createDefaultDenyPermissions, setPermValue } = require('../services/permissions') as typeof import('../services/permissions');
const { server } = require('../server') as typeof import('../server');

let baseUrl = '';
let saToken = '';
let deptAId = '';
let deptBId = '';
let screenA1Id = '';
let screenA2Id = '';
let screenB1Id = '';
let mediaId = '';

async function api(
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

before(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  saToken = createSession('super_admin', 'super_admin');

  const fl = floorRepo.create('Scope Test Floor A');
  const dA = departmentRepo.create({
    name: 'Cardiology Scope',
    code: 'CARD_SCOPE',
    floorId: fl.id,
    floor: fl.name,
    description: '',
    status: 'active',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD_SCOPE',
  });
  const dB = departmentRepo.create({
    name: 'Orthopedics Scope',
    code: 'ORTH_SCOPE',
    floorId: fl.id,
    floor: fl.name,
    description: '',
    status: 'active',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/ORTH_SCOPE',
  });
  deptAId = dA.id;
  deptBId = dB.id;

  const sA1 = screenRepo.create({
    id: 'SCR-TGT-A1',
    name: 'Cardio TV 1',
    code: 'TGTG1',
    departmentId: deptAId,
    location: fl.name,
    queueUrl: dA.defaultQueueUrl,
    staleThresholdSeconds: 60,
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-tgt-a1',
    playerVersion: '2.1.0',
    lastHeartbeat: null,
  });
  const sA2 = screenRepo.create({
    id: 'SCR-TGT-A2',
    name: 'Cardio TV 2',
    code: 'TGTG2',
    departmentId: deptAId,
    location: fl.name,
    queueUrl: dA.defaultQueueUrl,
    staleThresholdSeconds: 60,
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-tgt-a2',
    playerVersion: '2.1.0',
    lastHeartbeat: null,
  });
  const sB1 = screenRepo.create({
    id: 'SCR-TGT-B1',
    name: 'Ortho TV 1',
    code: 'TGTG3',
    departmentId: deptBId,
    location: fl.name,
    queueUrl: dB.defaultQueueUrl,
    staleThresholdSeconds: 60,
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-tgt-b1',
    playerVersion: '2.1.0',
    lastHeartbeat: null,
  });
  screenA1Id = sA1.id;
  screenA2Id = sA2.id;
  screenB1Id = sB1.id;

  const media = mediaRepo.create({
    title: 'Scope Promo Image',
    type: 'image',
    url: '/uploads/scope-promo.webp',
    sha256Hash: 'abc123scope456',
    fileSize: 204800,
    duration: 15,
    tags: ['promo'],
    category: 'General',
  });
  mediaId = media.id;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('campaigns strictly isolate global, department, and single screen targets in resolver', async () => {
  // 1. Department campaign for Dept A only
  const deptRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Dept A Only Campaign',
      type: 'department',
      targetIds: [deptAId],
      mediaId,
      status: 'active',
      priority: 60,
      intervalMinutes: 3,
      displayDurationSeconds: 15,
    },
    saToken
  );
  assert.equal(deptRes.status, 201);
  const deptCampId = deptRes.data.campaign.id;

  // 2. Single screen campaign for Screen B1 only
  const screenRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Screen B1 Only Campaign',
      type: 'screen',
      targetIds: [screenB1Id],
      mediaId,
      status: 'active',
      priority: 70,
      intervalMinutes: 3,
      displayDurationSeconds: 15,
    },
    saToken
  );
  assert.equal(screenRes.status, 201);
  const screenCampId = screenRes.data.campaign.id;

  // 3. Global campaign for All TVs
  const globalRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'All TVs Campaign',
      type: 'global',
      targetIds: ['all'],
      mediaId,
      status: 'active',
      priority: 40,
      intervalMinutes: 5,
      displayDurationSeconds: 10,
    },
    saToken
  );
  assert.equal(globalRes.status, 201);
  const globalCampId = globalRes.data.campaign.id;

  const activeA1 = campaignRepo.getActiveForScreen(screenA1Id, deptAId).map((c) => c.id);
  const activeA2 = campaignRepo.getActiveForScreen(screenA2Id, deptAId).map((c) => c.id);
  const activeB1 = campaignRepo.getActiveForScreen(screenB1Id, deptBId).map((c) => c.id);

  assert.deepEqual(activeA1.sort(), [deptCampId, globalCampId].sort());
  assert.deepEqual(activeA2.sort(), [deptCampId, globalCampId].sort());
  assert.deepEqual(activeB1.sort(), [globalCampId, screenCampId].sort());

  // Resolved screen config checks
  const cfgA1 = await resolverService.resolveScreenConfig(screenA1Id);
  const cfgB1 = await resolverService.resolveScreenConfig(screenB1Id);
  assert.ok(cfgA1 && cfgB1);

  // Switch Global campaign to Single Screen A1 only -> must immediately disappear from A2 & B1
  const patchToScreen = await api(
    'PATCH',
    `/api/campaigns/${globalCampId}`,
    {
      type: 'screen',
      targetIds: [screenA1Id],
    },
    saToken
  );
  assert.equal(patchToScreen.status, 200);
  assert.equal(patchToScreen.data.campaign.type, 'screen');
  assert.deepEqual(patchToScreen.data.campaign.targetIds, [screenA1Id]);

  const afterA1 = campaignRepo.getActiveForScreen(screenA1Id, deptAId).map((c) => c.id);
  const afterA2 = campaignRepo.getActiveForScreen(screenA2Id, deptAId).map((c) => c.id);
  const afterB1 = campaignRepo.getActiveForScreen(screenB1Id, deptBId).map((c) => c.id);

  assert.deepEqual(afterA1.sort(), [deptCampId, globalCampId].sort());
  assert.deepEqual(afterA2, [deptCampId]);
  assert.deepEqual(afterB1, [screenCampId]);

  await api('DELETE', `/api/campaigns/${deptCampId}`, undefined, saToken);
  await api('DELETE', `/api/campaigns/${screenCampId}`, undefined, saToken);
  await api('DELETE', `/api/campaigns/${globalCampId}`, undefined, saToken);
});

test('POST and PATCH reject empty, "all", or cross-type targets with 400 and corrupted non-global rows never leak', async () => {
  // Empty department targets -> 400
  const emptyDept = await api(
    'POST',
    '/api/campaigns',
    { name: 'Bad Empty Dept', type: 'department', targetIds: [], mediaId, status: 'active' },
    saToken
  );
  assert.equal(emptyDept.status, 400);

  // 'all' inside department targets -> 400
  const allInDept = await api(
    'POST',
    '/api/campaigns',
    { name: 'Bad All Dept', type: 'department', targetIds: ['all'], mediaId, status: 'active' },
    saToken
  );
  assert.equal(allInDept.status, 400);

  // Screen ID inside department targets -> 400
  const screenInDept = await api(
    'POST',
    '/api/campaigns',
    { name: 'Cross Type Dept', type: 'department', targetIds: [screenA1Id], mediaId, status: 'active' },
    saToken
  );
  assert.equal(screenInDept.status, 400);

  // Department ID inside screen targets -> 400
  const deptInScreen = await api(
    'POST',
    '/api/campaigns',
    { name: 'Cross Type Screen', type: 'screen', targetIds: [deptAId], mediaId, status: 'active' },
    saToken
  );
  assert.equal(deptInScreen.status, 400);

  // Create valid global campaign, then attempt PATCH type='department' without valid targetIds -> 400
  const created = await api(
    'POST',
    '/api/campaigns',
    { name: 'Switch Validation', type: 'global', targetIds: ['all'], mediaId, status: 'active' },
    saToken
  );
  assert.equal(created.status, 201);
  const campId = created.data.campaign.id;

  const badSwitch = await api(
    'PATCH',
    `/api/campaigns/${campId}`,
    { type: 'department' },
    saToken
  );
  assert.equal(badSwitch.status, 400);

  // Simulate legacy corrupted row in DB: type='screen' with NO campaign_targets rows
  sqlite.prepare(`UPDATE campaigns SET type = 'screen' WHERE id = ?`).run(campId);
  sqlite.prepare(`DELETE FROM campaign_targets WHERE campaign_id = ?`).run(campId);

  const loaded = campaignRepo.getById(campId);
  assert.ok(loaded);
  assert.deepEqual(loaded.targetIds, []);
  assert.equal(campaignRepo.getActiveForScreen(screenA1Id, deptAId).some((c) => c.id === campId), false);
  assert.equal(campaignRepo.getActiveForScreen(screenB1Id, deptBId).some((c) => c.id === campId), false);

  await api('DELETE', `/api/campaigns/${campId}`, undefined, saToken);
});

test('GET /api/floors allows users with screens tab or pairNewTvBtn permission', async () => {
  let perms = createDefaultDenyPermissions();
  perms = setPermValue(perms, 'tabs.screens', true);
  perms = setPermValue(perms, 'actions.header.pairNewTvBtn', true);
  perms.scopes.departments = { mode: 'selected', all: false, ids: [deptAId] };
  perms.scopes.screens = { mode: 'selected', all: false, ids: [screenA1Id] };

  const user = userRepo.create({
    name: 'Screens Only Operator',
    email: 'screens-only@jjmhospital.org',
    password: 'StrongPassword123!',
    permissions: perms,
  });
  const token = createSession(user.id, 'sub_user');

  const res = await api('GET', '/api/floors', undefined, token);
  assert.equal(res.status, 200);
  assert.equal(res.data.success, true);
  assert.ok(Array.isArray(res.data.floors));
  assert.ok(res.data.floors.length >= 1);

  userRepo.delete(user.id);
});
