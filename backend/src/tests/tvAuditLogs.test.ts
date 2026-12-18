import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-tv-logs-'));
const tempDbPath = path.join(tempDir, 'tv-logs.db');

process.env.DB_PATH = tempDbPath;
process.env.DISABLE_SERVER_LISTEN = 'true';
process.env.ADMIN_EMAIL = 'sa@jjmhospital.org';
process.env.ADMIN_PASSWORD = 'SuperSecretPass!99';
process.env.ADMIN_PIN = '123456';

const { sqlite } = require('../db/sqlite') as typeof import('../db/sqlite');
const { departmentRepo } = require('../db/repositories/departmentRepository') as typeof import('../db/repositories/departmentRepository');
const { screenRepo } = require('../db/repositories/screenRepository') as typeof import('../db/repositories/screenRepository');
const { playlistRepo } = require('../db/repositories/miscRepositories') as typeof import('../db/repositories/miscRepositories');
const { tvLogRepo } = require('../db/repositories/tvLogRepository') as typeof import('../db/repositories/tvLogRepository');
const { userRepo } = require('../db/repositories/userRepository') as typeof import('../db/repositories/userRepository');
const { pairingService } = require('../services/pairingService') as typeof import('../services/pairingService');
const { resolverService } = require('../services/resolverService') as typeof import('../services/resolverService');
const { createSession } = require('../services/authService') as typeof import('../services/authService');
const { createDefaultDenyPermissions, setPermValue } = require('../services/permissions') as typeof import('../services/permissions');
const { server } = require('../server') as typeof import('../server');

let baseUrl = '';
let saToken = '';
let deptId = '';
let screen1Id = '';
let screen2Id = '';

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

  const dept = departmentRepo.create({
    name: 'ENT OPD TV Logs',
    code: 'ENT_LOGS',
    floor: 'Ground Floor',
    description: '',
    status: 'active',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/ENT_LOGS',
  });
  deptId = dept.id;

  // Create a hospital default playlist to confirm new paired TVs do NOT inherit it automatically
  playlistRepo.create({
    name: 'Hospital General Fallback Playlist',
    description: 'Should not auto-run on newly paired TVs',
    items: [{ id: 'pl-ad-1', type: 'image', mediaUrl: '/uploads/promo.jpg', title: 'Promo Ad', duration: 15, order: 1 }],
    isDefault: true,
  });

  const s1 = screenRepo.create({
    id: 'SCR-TVLOG-1',
    name: 'ENT TV 1',
    code: 'TVL1',
    departmentId: deptId,
    location: 'Ground Floor',
    queueUrl: dept.defaultQueueUrl,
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
    deviceToken: 'tok-tvlog-1',
    playerVersion: '2.2.0-PROD',
    lastHeartbeat: null,
  });
  const s2 = screenRepo.create({
    id: 'SCR-TVLOG-2',
    name: 'ENT TV 2',
    code: 'TVL2',
    departmentId: deptId,
    location: 'Ground Floor',
    queueUrl: dept.defaultQueueUrl,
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
    deviceToken: 'tok-tvlog-2',
    playerVersion: '2.2.0-PROD',
    lastHeartbeat: null,
  });
  screen1Id = s1.id;
  screen2Id = s2.id;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('newly paired TV resolves to OPD Queue only (ignores unrelated hospital default playlists)', () => {
  const session = pairingService.createPairingSession(undefined, { platform: 'Android TV', version: '2.2.0-PROD' });
  const { screen: pairedScreen } = pairingService.pairScreen(session.pairingCode, {
    name: 'Freshly Paired ENT TV',
    departmentId: deptId,
    location: 'Ground Floor',
    queueUrl: 'https://hms.jjmhospitalkashipur.com/qd/ENT_LOGS',
  });

  assert.equal(pairedScreen.playlistId, null);
  const resolved = resolverService.resolveScreenConfig(pairedScreen.id);
  assert.equal(resolved.activeCampaign, null);
  assert.equal(resolved.playlist.length, 1);
  assert.equal(resolved.playlist[0].type, 'queue');
});

test('TV audit logs ingest crash/playback events, scope by user access, log sleep/wake, and auto-purge after 6 days', async () => {
  // Invalid deviceToken rejected with 401
  const badTokenRes = await api('POST', `/api/display/${screen1Id}/logs`, {
    deviceToken: 'wrong-token',
    eventType: 'APP_CRASH',
    details: 'Fake event',
  });
  assert.equal(badTokenRes.status, 401);

  // Batch submission on screen1 with valid token
  const now = Date.now();
  const fiveDaysAgoIso = new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString();
  const sevenDaysAgoIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const submitRes1 = await api('POST', `/api/display/${screen1Id}/logs`, {
    deviceToken: 'tok-tvlog-1',
    logs: [
      {
        eventType: 'APP_CRASH',
        severity: 'error',
        category: 'crash',
        details: 'Expired 7-day-old crash should auto-purge',
        timestamp: sevenDaysAgoIso,
      },
      {
        eventType: 'CAMPAIGN_PLAY',
        severity: 'info',
        category: 'playback',
        campaignId: 'CMP-TEST-1',
        campaignName: 'Eye Camp Awareness',
        details: 'Started playing Eye Camp Awareness',
        timestamp: fiveDaysAgoIso,
      },
    ],
  });
  assert.equal(submitRes1.status, 201);

  // Log on screen2 to verify scoped audit filtering
  const submitRes2 = await api('POST', `/api/display/${screen2Id}/logs`, {
    deviceToken: 'tok-tvlog-2',
    eventType: 'APP_CRASH',
    severity: 'error',
    category: 'crash',
    details: 'Screen 2 isolated crash',
  });
  assert.equal(submitRes2.status, 201);

  // Toggle standby sleep -> wake via /power and confirm TV_SLEEP / TV_WAKE + targetConfigVersion bump
  const beforeVer = screenRepo.getById(screen1Id)!.targetConfigVersion;
  const sleepRes = await api('POST', `/api/screens/${screen1Id}/power`, { state: 'off' }, saToken);
  assert.equal(sleepRes.status, 200);
  const wakeRes = await api('POST', `/api/screens/${screen1Id}/power`, { state: 'on' }, saToken);
  assert.equal(wakeRes.status, 200);
  assert.equal(screenRepo.getById(screen1Id)!.targetConfigVersion, beforeVer + 2);

  // Super Admin sees recent logs from both screens, and 7-day-old crash is auto-deleted!
  const saLogsRes = await api('GET', '/api/audit-logs/tv', undefined, saToken);
  assert.equal(saLogsRes.status, 200);
  assert.equal(saLogsRes.data.retentionDays, 6);
  const saDetails = (saLogsRes.data.logs as any[]).map((l) => l.details);
  assert.equal(saDetails.includes('Expired 7-day-old crash should auto-purge'), false);
  assert.equal(saDetails.includes('Started playing Eye Camp Awareness'), true);
  assert.equal(saDetails.includes('Screen 2 isolated crash'), true);
  assert.equal((saLogsRes.data.logs as any[]).some((l) => l.eventType === 'TV_SLEEP'), true);
  assert.equal((saLogsRes.data.logs as any[]).some((l) => l.eventType === 'TV_WAKE'), true);

  // Sub-user with audit tab + access ONLY to screen1Id sees screen1 logs, never screen2 logs
  let perms = createDefaultDenyPermissions();
  perms = setPermValue(perms, 'tabs.audit', true);
  perms.scopes.departments = { mode: 'selected', all: false, ids: [deptId] };
  perms.scopes.screens = { mode: 'selected', all: false, ids: [screen1Id] };

  const scopedUser = userRepo.create({
    name: 'Audit TV1 Operator',
    email: 'audit-tv1@jjmhospital.org',
    password: 'StrongPassword123!',
    permissions: perms,
  });
  const scopedToken = createSession(scopedUser.id, 'sub_user');

  const scopedRes = await api('GET', '/api/audit-logs/tv', undefined, scopedToken);
  assert.equal(scopedRes.status, 200);
  const scopedScreens = new Set((scopedRes.data.logs as any[]).map((l) => l.screenId));
  assert.equal(scopedScreens.has(screen1Id), true);
  assert.equal(scopedScreens.has(screen2Id), false);

  // User without audit tab gets 403
  const noAuditPerms = createDefaultDenyPermissions();
  const noAuditUser = userRepo.create({
    name: 'No Audit Operator',
    email: 'no-audit@jjmhospital.org',
    password: 'StrongPassword123!',
    permissions: noAuditPerms,
  });
  const noAuditToken = createSession(noAuditUser.id, 'sub_user');
  const forbiddenRes = await api('GET', '/api/audit-logs/tv', undefined, noAuditToken);
  assert.equal(forbiddenRes.status, 403);

  userRepo.delete(scopedUser.id);
  userRepo.delete(noAuditUser.id);
});
