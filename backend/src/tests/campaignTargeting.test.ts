import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-campaign-target-'));
const tempDbPath = path.join(tempDir, 'campaign-target.db');

process.env.DB_PATH = tempDbPath;
process.env.DISABLE_SERVER_LISTEN = 'true';
process.env.ADMIN_EMAIL = 'sa@jjmhospital.org';
process.env.ADMIN_PASSWORD = 'SuperSecretPass!99';
process.env.ADMIN_PIN = '123456';

const { sqlite } = require('../db/sqlite') as typeof import('../db/sqlite');
const { departmentRepo } = require('../db/repositories/departmentRepository') as typeof import('../db/repositories/departmentRepository');
const { screenRepo } = require('../db/repositories/screenRepository') as typeof import('../db/repositories/screenRepository');
const { mediaRepo } = require('../db/repositories/mediaRepository') as typeof import('../db/repositories/mediaRepository');
const { campaignRepo } = require('../db/repositories/campaignRepository') as typeof import('../db/repositories/campaignRepository');
const { createSession } = require('../services/authService') as typeof import('../services/authService');
const { resolverService } = require('../services/resolverService') as typeof import('../services/resolverService');
const { app, server } = require('../server') as typeof import('../server');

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

function screenHasMedia(screenId: string, expectedMediaId: string): boolean {
  const cfg = resolverService.resolveScreenConfig(screenId);
  return cfg.playlist.some((item) => item.mediaId === expectedMediaId);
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

  const deptA = departmentRepo.create({
    name: 'Cardiology OPD',
    code: 'CARD01',
    floor: 'Ground Floor',
    description: '',
    status: 'active',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD01',
  });
  const deptB = departmentRepo.create({
    name: 'Pediatrics OPD',
    code: 'PED01',
    floor: 'First Floor',
    description: '',
    status: 'active',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/PED01',
  });
  deptAId = deptA.id;
  deptBId = deptB.id;

  const mkScreen = (id: string, name: string, code: string, departmentId: string) =>
    screenRepo.create({
      id,
      name,
      code,
      departmentId,
      location: 'OPD Area',
      queueUrl: `https://hms.jjmhospitalkashipur.com/qd/${code}`,
      staleThresholdSeconds: 180,
      targetConfigVersion: 1,
      appliedConfigVersion: 1,
      mediaManifestVersion: 1,
      status: 'active',
      connectionStatus: 'online',
      healthStatus: 'ONLINE',
      currentContent: 'queue',
      currentCampaignId: null,
      playlistId: 'PL-DEFAULT',
      deviceToken: `TOK-${code}`,
      playerVersion: '2.1.0',
      lastHeartbeat: null,
    });

  screenA1Id = mkScreen('SCR-A1', 'Cardiology TV 1', 'A1', deptAId).id;
  screenA2Id = mkScreen('SCR-A2', 'Cardiology TV 2', 'A2', deptAId).id;
  screenB1Id = mkScreen('SCR-B1', 'Pediatrics TV 1', 'B1', deptBId).id;

  const media = mediaRepo.create({
    title: 'Targeted Health Poster',
    type: 'image',
    url: '/uploads/media/test-targeted.jpg',
    sha256Hash: 'test_sha256_hash',
    fileSize: 1024,
    duration: 15,
    tags: ['test'],
    category: 'General',
  });
  mediaId = media.id;
});

after(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  try {
    sqlite.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('POST /api/campaigns isolates Department, Single Screen, and Global targeting cleanly', async () => {
  // 1. Department target -> ONLY screens in Dept A
  const deptRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Cardiology Only Campaign',
      type: 'department',
      contentType: 'single_image_only',
      targetIds: [deptAId],
      mediaId,
      mediaUrl: '/uploads/media/test-targeted.jpg',
    },
    saToken
  );
  assert.equal(deptRes.status, 201);
  assert.equal(deptRes.data.campaign.type, 'department');
  assert.deepEqual(deptRes.data.campaign.targetIds, [deptAId]);

  assert.equal(screenHasMedia(screenA1Id, mediaId), true);
  assert.equal(screenHasMedia(screenA2Id, mediaId), true);
  assert.equal(screenHasMedia(screenB1Id, mediaId), false);

  await api('DELETE', `/api/campaigns/${deptRes.data.campaign.id}`, undefined, saToken);

  // 2. Single Screen target -> ONLY screenA1 (not even screenA2 in the same department)
  const scrRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Single TV Campaign',
      type: 'screen',
      contentType: 'single_image_only',
      targetIds: [screenA1Id],
      mediaId,
      mediaUrl: '/uploads/media/test-targeted.jpg',
    },
    saToken
  );
  assert.equal(scrRes.status, 201);
  assert.equal(scrRes.data.campaign.type, 'screen');
  assert.deepEqual(scrRes.data.campaign.targetIds, [screenA1Id]);

  assert.equal(screenHasMedia(screenA1Id, mediaId), true);
  assert.equal(screenHasMedia(screenA2Id, mediaId), false);
  assert.equal(screenHasMedia(screenB1Id, mediaId), false);

  // 3. Edit Global <-> Single Screen <-> Department <-> Global updates exact screens
  const patchGlobalRes = await api(
    'PATCH',
    `/api/campaigns/${scrRes.data.campaign.id}`,
    { type: 'global' },
    saToken
  );
  assert.equal(patchGlobalRes.status, 200);
  assert.equal(patchGlobalRes.data.campaign.type, 'global');
  assert.deepEqual(patchGlobalRes.data.campaign.targetIds, ['all']);
  assert.equal(screenHasMedia(screenA1Id, mediaId), true);
  assert.equal(screenHasMedia(screenA2Id, mediaId), true);
  assert.equal(screenHasMedia(screenB1Id, mediaId), true);

  const patchDeptRes = await api(
    'PATCH',
    `/api/campaigns/${scrRes.data.campaign.id}`,
    { type: 'department', targetIds: [deptBId] },
    saToken
  );
  assert.equal(patchDeptRes.status, 200);
  assert.equal(patchDeptRes.data.campaign.type, 'department');
  assert.deepEqual(patchDeptRes.data.campaign.targetIds, [deptBId]);
  assert.equal(screenHasMedia(screenA1Id, mediaId), false);
  assert.equal(screenHasMedia(screenA2Id, mediaId), false);
  assert.equal(screenHasMedia(screenB1Id, mediaId), true);

  const patchScreenRes = await api(
    'PATCH',
    `/api/campaigns/${scrRes.data.campaign.id}`,
    { type: 'screen', targetIds: [screenA2Id] },
    saToken
  );
  assert.equal(patchScreenRes.status, 200);
  assert.equal(patchScreenRes.data.campaign.type, 'screen');
  assert.deepEqual(patchScreenRes.data.campaign.targetIds, [screenA2Id]);
  assert.equal(screenHasMedia(screenA1Id, mediaId), false);
  assert.equal(screenHasMedia(screenA2Id, mediaId), true);
  assert.equal(screenHasMedia(screenB1Id, mediaId), false);

  await api('DELETE', `/api/campaigns/${scrRes.data.campaign.id}`, undefined, saToken);
});

test('Campaign routes reject empty, "all", or mismatched Department/Screen targets with 400 (never fallback to ALL TVs)', async () => {
  const emptyDept = await api(
    'POST',
    '/api/campaigns',
    { name: 'Empty Dept', type: 'department', targetIds: [], mediaId },
    saToken
  );
  assert.equal(emptyDept.status, 400);

  const allInScreen = await api(
    'POST',
    '/api/campaigns',
    { name: 'All In Screen', type: 'screen', targetIds: ['all'], mediaId },
    saToken
  );
  assert.equal(allInScreen.status, 400);

  const deptIdInScreen = await api(
    'POST',
    '/api/campaigns',
    { name: 'Dept In Screen', type: 'screen', targetIds: [deptAId], mediaId },
    saToken
  );
  assert.equal(deptIdInScreen.status, 400);

  const screenIdInDept = await api(
    'POST',
    '/api/campaigns',
    { name: 'Screen In Dept', type: 'department', targetIds: [screenA1Id], mediaId },
    saToken
  );
  assert.equal(screenIdInDept.status, 400);

  // Also test switch without targetIds in PATCH
  const validGlobal = await api(
    'POST',
    '/api/campaigns',
    { name: 'Temp Global', type: 'global', targetIds: ['all'], mediaId },
    saToken
  );
  assert.equal(validGlobal.status, 201);

  const missingTargetsSwitch = await api(
    'PATCH',
    `/api/campaigns/${validGlobal.data.campaign.id}`,
    { type: 'screen' },
    saToken
  );
  assert.equal(missingTargetsSwitch.status, 400);

  await api('DELETE', `/api/campaigns/${validGlobal.data.campaign.id}`, undefined, saToken);
});

test('CampaignRepository.getActiveForScreen never leaks 0-target or stale-target scoped campaigns to all screens', () => {
  const camp = campaignRepo.create({
    name: 'Strict Scoped Direct Test',
    description: '',
    type: 'department',
    targetIds: [],
    mediaId,
    mediaUrl: '/uploads/media/test-targeted.jpg',
    priority: 50,
    intervalMinutes: 3,
    displayDurationSeconds: 15,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    status: 'active',
  });

  // 0 rows for a department campaign must NEVER fabricate ['all'] or match any TV
  assert.deepEqual(camp.targetIds, []);
  assert.equal(campaignRepo.getActiveForScreen(screenA1Id, deptAId).some((c) => c.id === camp.id), false);
  assert.equal(campaignRepo.getActiveForScreen(screenB1Id, deptBId).some((c) => c.id === camp.id), false);

  // Even if a corrupt legacy 'ALL' target row existed on a type='screen' campaign, it must not match other screens
  sqlite
    .prepare(`INSERT INTO campaign_targets (id, campaign_id, target_type, target_id) VALUES (?, ?, 'ALL', 'all')`)
    .run('CT-CORRUPT-1', camp.id);
  campaignRepo.update(camp.id, { type: 'screen' });
  assert.equal(campaignRepo.getActiveForScreen(screenB1Id, deptBId).some((c) => c.id === camp.id), false);

  campaignRepo.delete(camp.id);
});
