import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-perm-dep-test-'));
const tempDbPath = path.join(tempDir, 'perm-dep-test.db');

process.env.DB_PATH = tempDbPath;
process.env.DISABLE_SERVER_LISTEN = 'true';
process.env.ENABLE_TEST_CLOCK = 'true';
process.env.ADMIN_EMAIL = 'sa@jjmhospital.org';
process.env.ADMIN_PASSWORD = 'SuperSecretPass!99';
process.env.ADMIN_PIN = '123456';

const { sqlite } = require('../db/sqlite') as typeof import('../db/sqlite');
const { userRepo } = require('../db/repositories/userRepository') as typeof import('../db/repositories/userRepository');
const { screenRepo } = require('../db/repositories/screenRepository') as typeof import('../db/repositories/screenRepository');
const { departmentRepo } = require('../db/repositories/departmentRepository') as typeof import('../db/repositories/departmentRepository');
const { floorRepo } = require('../db/repositories/floorRepository') as typeof import('../db/repositories/floorRepository');
const {
  PERMISSION_REGISTRY,
  applyPermissionToggleWithDependencies,
  createDefaultDenyPermissions,
  enforcePermissionDependencies,
  getPermValue,
  setPermValue,
} = require('../services/permissions') as typeof import('../services/permissions');
const { createSession } = require('../services/authService') as typeof import('../services/authService');
const { app, server } = require('../server') as typeof import('../server');

let baseUrl = '';
let testScreenId = '';
let testDeptId = '';
let testFloorId = '';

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
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function checkPageAccess(perms: any, page: string): boolean {
  if (page === 'dashboard') return perms.tabs.dashboard === true;
  if (page === 'floor-overview') {
    const f = perms.innerTabs.floorOverview;
    return perms.tabs.floorOverview === true && Boolean(f.overview || f.manageFloors || f.editDepartments);
  }
  if (page === 'emergency') return perms.tabs.emergency === true;
  if (page === 'screens') return perms.tabs.screens === true;
  if (page === 'live-feeds') return perms.tabs.liveFeeds === true;
  if (page === 'reconciliation') return perms.tabs.reconciliation === true;
  if (page === 'departments') return perms.tabs.departments === true;
  if (page === 'media') return perms.tabs.media === true;
  if (page === 'playlists') return perms.tabs.playlists === true;
  if (page === 'campaigns') {
    const c = perms.innerTabs.campaigns;
    return perms.tabs.campaigns === true && Boolean(c.active || c.scheduled || c.paused || c.expired);
  }
  if (page === 'audit') return perms.tabs.audit === true;
  if (page === 'settings') {
    const s = perms.innerTabs.settings;
    return perms.tabs.settings === true && Boolean(s.general || s.hospital || s.tv || s.queue || s.network || s.notifications);
  }
  return false;
}

const GROUP_PAGE_MAP: Record<string, string> = {
  dashboard: 'dashboard',
  floorOverview: 'floor-overview',
  emergency: 'emergency',
  screens: 'screens',
  liveFeeds: 'live-feeds',
  reconciliation: 'reconciliation',
  departments: 'departments',
  media: 'media',
  playlists: 'playlists',
  campaigns: 'campaigns',
  audit: 'audit',
  settings: 'settings',
};

before(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const depts = departmentRepo.getAll();
  const d = depts[0];
  testDeptId = d.id;

  const floors = floorRepo.getAll();
  testFloorId = floors[0].id;

  const scr = screenRepo.create({
    id: 'SCR-PERM-TEST-1',
    name: 'Perm Test TV 1',
    code: 'PT1',
    departmentId: d.id,
    location: 'OPD 1',
    queueUrl: 'https://example.com/q1',
    staleThresholdSeconds: 60,
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: 'PL-DEFAULT',
    deviceToken: null,
    playerVersion: '1.0.0',
    lastHeartbeat: null,
  });
  testScreenId = scr.id;
});

after(() => {
  try {
    server.close();
  } catch {}
  try {
    sqlite.close();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

test('AUTOMATED AUDIT: Every entry in PERMISSION_REGISTRY leaves its page reachable and dependencies satisfied', () => {
  for (const item of PERMISSION_REGISTRY) {
    let perms = createDefaultDenyPermissions();
    perms = setPermValue(perms, item.key, true);
    const resolved = enforcePermissionDependencies(perms);

    assert.equal(
      getPermValue(resolved, item.key),
      true,
      `Permission ${item.key} must remain enabled after dependency enforcement.`
    );

    // Verify all declared dependencies are enabled
    for (const dep of item.dependencies) {
      assert.equal(
        getPermValue(resolved, dep),
        true,
        `Permission ${item.key} depends on ${dep}, but ${dep} was not enabled.`
      );
    }

    // Verify page reachability
    const targetPage = GROUP_PAGE_MAP[item.group];
    if (targetPage) {
      const reachable = checkPageAccess(resolved, targetPage);
      assert.equal(
        reachable,
        true,
        `CRITICAL: Permission ${item.key} leaves its target page '${targetPage}' UNREACHABLE!`
      );
    }
  }
});

test('Auto-ticking essentials: page tabs auto-tick first inner tab or KPI widget', () => {
  // Campaigns page alone ticks Active Campaigns tab
  let perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'tabs.campaigns', true);
  assert.equal(perms.tabs.campaigns, true);
  assert.equal(perms.innerTabs.campaigns.active, true);
  assert.equal(checkPageAccess(perms, 'campaigns'), true);

  // Settings page alone ticks General tab
  perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'tabs.settings', true);
  assert.equal(perms.tabs.settings, true);
  assert.equal(perms.innerTabs.settings.general, true);
  assert.equal(checkPageAccess(perms, 'settings'), true);

  // Floor overview alone ticks Overview tab
  perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'tabs.floorOverview', true);
  assert.equal(perms.tabs.floorOverview, true);
  assert.equal(perms.innerTabs.floorOverview.overview, true);
  assert.equal(checkPageAccess(perms, 'floor-overview'), true);

  // Dashboard alone ticks viewKpis
  perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'tabs.dashboard', true);
  assert.equal(perms.tabs.dashboard, true);
  assert.equal(perms.actions.dashboard.viewKpis, true);
  assert.equal(checkPageAccess(perms, 'dashboard'), true);
});

test('Unticking cascades cleanly: turning off parent unticks dependants, and empty page tab turns off', () => {
  // Turn on Create Campaign (which brings in Active tab and Campaigns tab)
  let perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'actions.campaigns.create', true);
  assert.equal(perms.tabs.campaigns, true);
  assert.equal(perms.innerTabs.campaigns.active, true);
  assert.equal(perms.actions.campaigns.create, true);

  // Untick Active tab -> Create Campaign turns off, and Campaigns page turns off because 0 inner tabs remain
  perms = applyPermissionToggleWithDependencies(perms, 'innerTabs.campaigns.active', false);
  assert.equal(perms.actions.campaigns.create, false);
  assert.equal(perms.innerTabs.campaigns.active, false);
  assert.equal(perms.tabs.campaigns, false);

  // Turn on floor reorder (which brings in manageFloors and floorOverview)
  perms = createDefaultDenyPermissions();
  perms = applyPermissionToggleWithDependencies(perms, 'actions.floors.reorder', true);
  assert.equal(perms.tabs.floorOverview, true);
  assert.equal(perms.innerTabs.floorOverview.manageFloors, true);
  assert.equal(perms.actions.floors.reorder, true);

  // Unticking tabs.floorOverview unticks all
  perms = applyPermissionToggleWithDependencies(perms, 'tabs.floorOverview', false);
  assert.equal(perms.actions.floors.reorder, false);
  assert.equal(perms.innerTabs.floorOverview.manageFloors, false);
  assert.equal(perms.tabs.floorOverview, false);
});

test('Server enforcement on user create & update: enforces dependency rules in DB', () => {
  // 1. Create a user with only Create Campaign action
  const u1 = userRepo.create({
    name: 'Campaign Only User',
    email: 'camp_only@hospital.test',
    password: 'Password123!',
    permissions: {
      actions: {
        campaigns: {
          create: true,
        },
      },
      scopes: {
        departments: { mode: 'all', all: true, ids: [] },
        screens: { mode: 'all', all: true, ids: [] },
        campaigns: { mode: 'all', all: true, ids: [] },
      },
    },
  });

  assert.equal(u1.permissions.actions.campaigns.create, true);
  assert.equal(u1.permissions.innerTabs.campaigns.active, true, 'Server must auto-enable active tab');
  assert.equal(u1.permissions.tabs.campaigns, true, 'Server must auto-enable campaigns tab');
  assert.equal(checkPageAccess(u1.permissions, 'campaigns'), true);

  // 2. Update user to have only View Settings tab
  const u2 = userRepo.update(u1.id, {
    permissions: {
      tabs: {
        settings: true,
      },
    },
  });

  assert.equal(u2.permissions.tabs.settings, true);
  assert.equal(u2.permissions.innerTabs.settings.general, true, 'Server must auto-enable general settings tab');
  assert.equal(checkPageAccess(u2.permissions, 'settings'), true);
});

test('API access and 403 enforcement for single-permission users', async () => {
  // Test A: User with Create Campaign
  const campUser = userRepo.create({
    name: 'Campaign Creator',
    email: 'creator@hospital.test',
    password: 'Password123!',
    permissions: {
      actions: {
        campaigns: {
          create: true,
          targetDepartments: true,
        },
      },
      scopes: {
        departments: { mode: 'all', all: true, ids: [] },
        campaigns: { mode: 'all', all: true, ids: [] },
      },
    },
  });
  const campToken = createSession(campUser.id, 'sub_user');

  // API call to create campaign should succeed
  const createCampRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Healthy Heart Week',
      type: 'department',
      targetIds: [testDeptId],
      contentType: 'media',
      mediaUrl: 'https://example.com/ad.jpg',
      status: 'active',
    },
    campToken
  );
  assert.equal(createCampRes.status, 201, `Expected 201 Created: ${JSON.stringify(createCampRes.data)}`);

  // Attempting to set schedule window without scheduleAndPriorityFields gets 403
  const schedForbiddenRes = await api(
    'POST',
    '/api/campaigns',
    {
      name: 'Scheduled Camp',
      type: 'department',
      targetIds: [testDeptId],
      contentType: 'media',
      mediaUrl: 'https://example.com/ad.jpg',
      startDate: '2026-12-01',
    },
    campToken
  );
  assert.equal(schedForbiddenRes.status, 403);

  // Same user trying to delete floor should be 403 Forbidden
  const forbiddenFloorRes = await api('DELETE', `/api/floors/${testFloorId}`, undefined, campToken);
  assert.equal(forbiddenFloorRes.status, 403);

  // Test B: User with TV Restart Player permission
  const tvTechUser = userRepo.create({
    name: 'TV Tech User',
    email: 'tvtech@hospital.test',
    password: 'Password123!',
    permissions: {
      tabs: {
        screens: true,
      },
      actions: {
        screens: {
          cmdRestartPlayer: true,
        },
      },
      scopes: {
        screens: { mode: 'selected', all: false, ids: [testScreenId] },
      },
    },
  });
  const tvToken = createSession(tvTechUser.id, 'sub_user');

  const restartRes = await api('POST', `/api/screens/${testScreenId}/restart-player`, {}, tvToken);
  assert.equal(restartRes.status, 200, `Expected 200 OK: ${JSON.stringify(restartRes.data)}`);

  // User without restart permission gets 403
  const forbiddenRestartRes = await api('POST', `/api/screens/${testScreenId}/restart-player`, {}, campToken);
  assert.equal(forbiddenRestartRes.status, 403);
});

test('Sound control permissions: single TV, department, floor and hospital-wide all TVs', async () => {
  // User with scoped sound control
  const soundScopedUser = userRepo.create({
    name: 'Sound Operator',
    email: 'soundop@hospital.test',
    password: 'Password123!',
    permissions: {
      tabs: { screens: true },
      actions: { screens: { controlSound: true } },
      scopes: {
        screens: { mode: 'selected', all: false, ids: [testScreenId] },
        departments: { mode: 'selected', all: false, ids: [testDeptId] },
      },
    },
  });
  const scopedToken = createSession(soundScopedUser.id, 'sub_user');

  // User without sound control
  const noSoundUser = userRepo.create({
    name: 'No Sound User',
    email: 'nosound@hospital.test',
    password: 'Password123!',
    permissions: {
      tabs: { screens: true },
    },
  });
  const noSoundToken = createSession(noSoundUser.id, 'sub_user');

  // 1. Single TV sound control
  const singleRes = await api(
    'POST',
    `/api/screens/${testScreenId}/sound`,
    { volume: 75, muted: false },
    scopedToken
  );
  assert.equal(singleRes.status, 200, `Single screen sound expected 200: ${JSON.stringify(singleRes.data)}`);
  assert.equal(singleRes.data.screen.desiredVolume, 75);
  assert.equal(singleRes.data.screen.desiredMuted, false);

  // User without controlSound gets 403
  const singleDenied = await api(
    'POST',
    `/api/screens/${testScreenId}/sound`,
    { volume: 50, muted: true },
    noSoundToken
  );
  assert.equal(singleDenied.status, 403);

  // 2. Department sound control
  const deptRes = await api(
    'POST',
    `/api/departments/${testDeptId}/sound`,
    { volume: 60, muted: false },
    scopedToken
  );
  assert.equal(deptRes.status, 200, `Dept sound expected 200: ${JSON.stringify(deptRes.data)}`);
  assert.ok(deptRes.data.summary.total >= 1);

  // 3. Floor sound control
  const floorRes = await api(
    'POST',
    `/api/floors/${testFloorId}/sound`,
    { volume: 45, muted: true },
    scopedToken
  );
  assert.equal(floorRes.status, 200, `Floor sound expected 200: ${JSON.stringify(floorRes.data)}`);

  // 4. Hospital-wide All TVs control requires controlSoundAllTvs
  // Scoped user without controlSoundAllTvs gets 403 on /bulk/sound
  const bulkDenied = await api(
    'POST',
    '/api/screens/bulk/sound',
    { volume: 80, muted: false },
    scopedToken
  );
  assert.equal(bulkDenied.status, 403, 'Scoped user should be blocked from hospital-wide sound');

  // User with controlSoundAllTvs
  const soundAllUser = userRepo.create({
    name: 'Sound Admin All',
    email: 'soundadmin@hospital.test',
    password: 'Password123!',
    permissions: {
      tabs: { screens: true },
      actions: { screens: { controlSound: true, controlSoundAllTvs: true } },
    },
  });
  const allToken = createSession(soundAllUser.id, 'sub_user');

  const bulkAllowed = await api(
    'POST',
    '/api/screens/bulk/sound',
    { volume: 50, muted: false },
    allToken
  );
  assert.equal(bulkAllowed.status, 200, `Bulk sound expected 200: ${JSON.stringify(bulkAllowed.data)}`);
  assert.ok(bulkAllowed.data.summary.total >= 1);
});
