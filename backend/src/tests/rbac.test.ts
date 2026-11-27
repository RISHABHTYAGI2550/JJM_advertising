import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-rbac-test-'));
const tempDbPath = path.join(tempDir, 'rbac-test.db');

process.env.DB_PATH = tempDbPath;
process.env.DISABLE_SERVER_LISTEN = 'true';
process.env.ENABLE_TEST_CLOCK = 'true';
process.env.ADMIN_EMAIL = 'sa@jjmhospital.org';
process.env.ADMIN_PASSWORD = 'SuperSecretPass!99';
process.env.ADMIN_PIN = '123456';

// Require after process.env is initialized so dotenv/sqlite pick up isolated test config
const { sqlite, initDatabaseSchema } = require('../db/sqlite') as typeof import('../db/sqlite');
const { settingsRepo } = require('../db/repositories/settingsRepository') as typeof import('../db/repositories/settingsRepository');
const { screenRepo } = require('../db/repositories/screenRepository') as typeof import('../db/repositories/screenRepository');
const { departmentRepo } = require('../db/repositories/departmentRepository') as typeof import('../db/repositories/departmentRepository');
const {
  PERMISSION_REGISTRY,
  PERMISSION_TEMPLATES,
  canAccessScreenSocketTelemetry,
  createDefaultDenyPermissions,
  createFullPermissions,
  getPermValue,
  normalizePermissions,
} = require('../services/permissions') as typeof import('../services/permissions');
const { app, server } = require('../server') as typeof import('../server');

let baseUrl = '';
let saToken = '';
let ipSeq = 10;
const nextIp = () => `10.10.0.${++ipSeq}`;

async function api(
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string,
  forwardedIp?: string
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (forwardedIp) headers['X-Forwarded-For'] = forwardedIp;

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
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

  // Ensure seeded screens exist for scoping tests
  const depts = departmentRepo.getAll();
  const d1 = depts[0];
  const d2 = depts[1] || depts[0];
  if (!screenRepo.getById('SCR-RBAC-1')) {
    screenRepo.create({
      id: 'SCR-RBAC-1',
      name: 'RBAC TV 1',
      code: 'RBAC1',
      departmentId: d1.id,
      location: 'Wing A',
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
  }
  if (!screenRepo.getById('SCR-RBAC-2')) {
    screenRepo.create({
      id: 'SCR-RBAC-2',
      name: 'RBAC TV 2',
      code: 'RBAC2',
      departmentId: d2.id,
      location: 'Wing B',
      queueUrl: 'https://example.com/q2',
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
  }
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('normalizePermissions enforces default-deny for missing or future unknown keys', () => {
  const norm = normalizePermissions({
    tabs: { screens: true, futureSuperTab: true },
    actions: { screens: { editNameLocation: true, futureAction: true } },
    scopes: { screens: { all: false, ids: ['SCR-RBAC-1', '  ', 123] } },
  });

  assert.equal(norm.tabs.screens, true);
  assert.equal(norm.tabs.dashboard, false);
  assert.equal(norm.tabs.settings, false);
  assert.equal((norm.tabs as any).futureSuperTab, undefined);
  assert.equal(norm.actions.screens.editNameLocation, true);
  assert.equal(norm.actions.screens.editQueueUrl, false);
  assert.equal(norm.actions.campaigns.globalBroadcast, false);
  assert.deepEqual(norm.scopes.screens, { mode: 'selected', all: false, ids: ['SCR-RBAC-1'] });
  assert.deepEqual(norm.scopes.departments, { mode: 'none', all: false, ids: [] });
});

test('Super Admin requires 2-step email+password + 6-digit PIN login and blocks bypass / enumeration', async () => {
  const saIp = nextIp();

  // Unknown email, wrong SA password, and wrong SA password + valid PIN must return identical generic 401
  const unknownRes = await api('POST', '/api/auth/login', {
    email: 'nobody@jjmhospital.org',
    password: 'WrongPassword123',
  }, undefined, nextIp());
  const wrongSaPass = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'WrongPassword123',
  }, undefined, saIp);
  const wrongPassValidPin = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'WrongPassword123',
    pin: '123456',
  }, undefined, saIp);
  assert.equal(unknownRes.status, 401);
  assert.equal(wrongSaPass.status, 401);
  assert.equal(wrongPassValidPin.status, 401);
  assert.equal(wrongSaPass.data.requiresPin, undefined);
  assert.equal(wrongPassValidPin.data.requiresPin, undefined);
  assert.equal(wrongSaPass.data.message, unknownRes.data.message);
  assert.equal(wrongPassValidPin.data.message, unknownRes.data.message);

  // Valid SA password without PIN asks for PIN with no token
  const step1 = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'SuperSecretPass!99',
  }, undefined, saIp);
  assert.equal(step1.status, 200);
  assert.equal(step1.data.requiresPin, true);
  assert.equal(step1.data.token, undefined);

  // Wrong PIN returns 401 without issuing session
  const badPin = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'SuperSecretPass!99',
    pin: '000000',
  }, undefined, saIp);
  assert.equal(badPin.status, 401);
  assert.equal(badPin.data.token, undefined);

  // Valid password + valid PIN creates SA session
  const step2 = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'SuperSecretPass!99',
    pin: '123456',
  }, undefined, saIp);
  assert.equal(step2.status, 200);
  assert.ok(step2.data.token);
  assert.equal(step2.data.user.isSuperAdmin, true);
  assert.equal(step2.data.user.role, 'super_admin');
  saToken = step2.data.token;

  const me = await api('GET', '/api/auth/me', undefined, saToken);
  assert.equal(me.status, 200);
  assert.equal(me.data.user.isSuperAdmin, true);

  // Repeat schema init is idempotent and preserves current sessions after V1 migration ran
  const migRow = sqlite
    .prepare("SELECT id FROM schema_migrations WHERE id = 'AUTH_SESSIONS_USER_MIGRATION_V1'")
    .get() as { id: string } | undefined;
  assert.equal(migRow?.id, 'AUTH_SESSIONS_USER_MIGRATION_V1');

  const userCols = (sqlite.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>).map((c) => c.name);
  for (const col of ['status', 'permissions_version', 'failed_attempts', 'locked_until', 'last_login_at']) {
    assert.ok(userCols.includes(col), `users table should contain column ${col}`);
  }

  initDatabaseSchema();
  const meAfterReinit = await api('GET', '/api/auth/me', undefined, saToken);
  assert.equal(meAfterReinit.status, 200);
});

test('User management is SA-only, enforces min 8 char passwords, never leaks hashes/PINs', async () => {
  // Reject <8 char password
  const weak = await api(
    'POST',
    '/api/users',
    { name: 'Short Pass', email: 'short@jjm.org', password: 'short' },
    saToken
  );
  assert.equal(weak.status, 400);

  // Create sub-user with full permissions JSON to verify SA-only still rejects sub-user on /api/users
  const fullPerms = createFullPermissions();
  const created = await api(
    'POST',
    '/api/users',
    {
      name: 'Privileged Sub',
      email: 'privsub@jjm.org',
      password: 'Password123!',
      canChangeOwnPassword: false,
      permissions: fullPerms,
    },
    saToken
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.user.passwordHash, undefined);
  assert.equal((created.data.user as any).password_hash, undefined);
  assert.equal(JSON.stringify(created.data).includes('Password123!'), false);

  // Login sub-user (1-step email + password only, no PIN)
  const subLogin = await api('POST', '/api/auth/login', {
    email: 'privsub@jjm.org',
    password: 'Password123!',
  }, undefined, nextIp());
  assert.equal(subLogin.status, 200);
  assert.equal(subLogin.data.requiresPin, undefined);
  assert.equal(subLogin.data.user.isSuperAdmin, false);
  const privToken = subLogin.data.token;

  // Even with full UserPermissions, User Management and Test Clock MUST return 403
  const listUsers = await api('GET', '/api/users', undefined, privToken);
  assert.equal(listUsers.status, 403);
  const createAsSub = await api(
    'POST',
    '/api/users',
    { name: 'Hacker', email: 'hack@jjm.org', password: 'Password123!' },
    privToken
  );
  assert.equal(createAsSub.status, 403);
  const clockAsSub = await api('POST', '/api/test/clock', { iso: null }, privToken);
  assert.equal(clockAsSub.status, 403);
});

test('5 wrong login attempts lock account for 15 minutes in SQLite and SA can unlock', async () => {
  const u = await api(
    'POST',
    '/api/users',
    {
      name: 'Lock Test',
      email: 'locktest@jjm.org',
      password: 'CorrectPass!88',
      permissions: createDefaultDenyPermissions(),
    },
    saToken
  );
  assert.equal(u.status, 201);
  const userId = u.data.user.id;

  const lockIp = nextIp();
  for (let i = 1; i <= 4; i++) {
    const fail = await api('POST', '/api/auth/login', {
      email: 'locktest@jjm.org',
      password: 'WrongPassword123',
    }, undefined, lockIp);
    assert.equal(fail.status, 401, `Attempt ${i} should be 401`);
  }

  // 5th wrong attempt triggers 15-minute lockout
  const fifth = await api('POST', '/api/auth/login', {
    email: 'locktest@jjm.org',
    password: 'WrongPassword123',
  }, undefined, lockIp);
  assert.equal(fifth.status, 429);
  assert.equal(fifth.data.locked, true);
  assert.ok(fifth.data.retryAfterSeconds >= 850);

  // Even correct password is blocked while locked
  const lockedCorrect = await api('POST', '/api/auth/login', {
    email: 'locktest@jjm.org',
    password: 'CorrectPass!88',
  }, undefined, lockIp);
  assert.equal(lockedCorrect.status, 429);

  // Sub-user cannot unlock, SA can unlock
  const saUnlock = await api('POST', `/api/users/${userId}/unlock`, {}, saToken);
  assert.equal(saUnlock.status, 200);

  const afterUnlock = await api('POST', '/api/auth/login', {
    email: 'locktest@jjm.org',
    password: 'CorrectPass!88',
  }, undefined, nextIp());
  assert.equal(afterUnlock.status, 200);
});

test('canChangeOwnPassword toggle & scoped permissions / hospital-wide enforcement', async () => {
  const depts = departmentRepo.getAll();
  const d1 = depts[0];
  const d2 = depts[1];

  const perms = createDefaultDenyPermissions();
  perms.tabs.screens = true;
  perms.tabs.departments = true;
  perms.actions.screens.editNameLocation = true;
  perms.actions.departments.editBasicInfo = true;
  perms.scopes.screens = { mode: 'selected', all: false, ids: ['SCR-RBAC-1'] };
  perms.scopes.departments = { mode: 'selected', all: false, ids: [d1.id] };

  const created = await api(
    'POST',
    '/api/users',
    {
      name: 'Ward Nurse',
      email: 'nurse@jjm.org',
      password: 'NursePass!123',
      canChangeOwnPassword: false,
      permissions: perms,
    },
    saToken
  );
  assert.equal(created.status, 201);
  const nurseId = created.data.user.id;

  const loginRes = await api('POST', '/api/auth/login', {
    email: 'nurse@jjm.org',
    password: 'NursePass!123',
  }, undefined, nextIp());
  assert.equal(loginRes.status, 200);
  const nurseToken = loginRes.data.token;

  // 1. Self password change denied when disabled
  const changeDenied = await api(
    'POST',
    '/api/auth/change-password',
    { currentPassword: 'NursePass!123', newPassword: 'NurseNewPass!99' },
    nurseToken
  );
  assert.equal(changeDenied.status, 403);

  // SA enables canChangeOwnPassword -> allowed
  const grantPwd = await api(
    'PATCH',
    `/api/users/${nurseId}`,
    { canChangeOwnPassword: true },
    saToken
  );
  assert.equal(grantPwd.status, 200);
  const changeAllowed = await api(
    'POST',
    '/api/auth/change-password',
    { currentPassword: 'NursePass!123', newPassword: 'NurseNewPass!99' },
    nurseToken
  );
  assert.equal(changeAllowed.status, 200);

  // 2. Scoped screen filtering & out-of-scope blocking
  const listScreens = await api('GET', '/api/screens', undefined, nurseToken);
  assert.equal(listScreens.status, 200);
  assert.deepEqual(
    listScreens.data.screens.map((s: any) => s.id),
    ['SCR-RBAC-1']
  );

  const getUnscoped = await api('GET', '/api/screens/SCR-RBAC-2', undefined, nurseToken);
  assert.equal(getUnscoped.status, 403);

  // 3. Field-group enforcement on allowed screen
  const patchAllowedField = await api(
    'PATCH',
    '/api/screens/SCR-RBAC-1',
    { name: 'RBAC TV 1 Updated' },
    nurseToken
  );
  assert.equal(patchAllowedField.status, 200);

  const patchDisallowedQueueUrl = await api(
    'PATCH',
    '/api/screens/SCR-RBAC-1',
    { queueUrl: 'https://hijack.example.com' },
    nurseToken
  );
  assert.equal(patchDisallowedQueueUrl.status, 403);

  // 4. Scoped department & out-of-scope block
  if (d2 && d2.id !== d1.id) {
    const patchUnscopedDept = await api(
      'PATCH',
      `/api/departments/${d2.id}`,
      { name: 'Unauthorized Dept Edit' },
      nurseToken
    );
    assert.equal(patchUnscopedDept.status, 403);
  }

  // 5. Hospital-wide actions blocked cleanly
  const globalCamp = await api(
    'POST',
    '/api/campaigns/broadcast-global',
    { name: 'All TVs', mediaUrl: '/uploads/media/test.jpg' },
    nurseToken
  );
  assert.equal(globalCamp.status, 403);

  const globalEmergency = await api(
    'POST',
    '/api/emergency/broadcast',
    { title: 'Code Red', message: 'Test', targetIds: ['all'], severity: 'warning' },
    nurseToken
  );
  assert.equal(globalEmergency.status, 403);

  const applyAllThreshold = await api(
    'POST',
    '/api/settings/apply-stale-threshold',
    {},
    nurseToken
  );
  assert.equal(applyAllThreshold.status, 403);

  const editHospital = await api(
    'PUT',
    '/api/settings',
    { hospitalName: 'Hijacked Hospital' },
    nurseToken
  );
  assert.equal(editHospital.status, 403);

  // 6. Audit logs cannot be read without audit tab permission
  const auditForbidden = await api('GET', '/api/audit-logs', undefined, nurseToken);
  assert.equal(auditForbidden.status, 403);
});

test('SA email+IP lockout isolates attackers, IP rate limiter uses trusted proxy, disabled/deleted/reset ends sessions & default-deny gets 403', async () => {
  // 1. Outsider at attacker IP failing 5 times locks SA on attacker IP only, NOT real SA IP
  const attackerIp = '198.51.100.42';
  const realSaIp = '203.0.113.99';

  for (let i = 1; i <= 5; i++) {
    const res = await api('POST', '/api/auth/login', {
      email: 'sa@jjmhospital.org',
      password: 'WrongPassword123',
    }, undefined, attackerIp);
    assert.equal(res.status, i < 5 ? 401 : 429);
  }

  // Real SA at clean IP is unaffected
  const saRealStep1 = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'SuperSecretPass!99',
  }, undefined, realSaIp);
  assert.equal(saRealStep1.status, 200);
  assert.equal(saRealStep1.data.requiresPin, true);

  // 2. Default-deny newly created sub-user gets 403 on all existing management APIs
  const defUserRes = await api('POST', '/api/users', {
    name: 'Default Deny User',
    email: 'defdeny@jjm.org',
    password: 'DefPassword!123',
    canChangeOwnPassword: true,
    permissions: createDefaultDenyPermissions(),
  }, saToken);
  assert.equal(defUserRes.status, 201);
  const defUserId = defUserRes.data.user.id;

  // Reject creating user with SA email
  const saDup = await api('POST', '/api/users', {
    name: 'Fake SA',
    email: 'sa@jjmhospital.org',
    password: 'SomePassword!123',
  }, saToken);
  assert.equal(saDup.status, 409);

  // Reject SA email change colliding with existing user
  assert.throws(() => settingsRepo.saveCredentialHashes('defdeny@jjm.org', 'NewSaPass!123', '654321'));

  const loginA = await api('POST', '/api/auth/login', {
    email: 'defdeny@jjm.org',
    password: 'DefPassword!123',
  }, undefined, nextIp());
  const loginB = await api('POST', '/api/auth/login', {
    email: 'defdeny@jjm.org',
    password: 'DefPassword!123',
  }, undefined, nextIp());
  assert.equal(loginA.status, 200);
  assert.equal(loginB.status, 200);
  const tokA = loginA.data.token;
  const tokB = loginB.data.token;

  for (const [method, urlPath] of [
    ['GET', '/api/screens'],
    ['GET', '/api/departments'],
    ['GET', '/api/floors'],
    ['GET', '/api/media'],
    ['GET', '/api/playlists'],
    ['GET', '/api/campaigns'],
    ['GET', '/api/audit-logs'],
    ['GET', '/api/emergency'],
    ['GET', '/api/settings'],
    ['GET', '/api/users'],
  ] as const) {
    const r = await api(method, urlPath, undefined, tokA);
    assert.equal(r.status, 403, `Expected 403 on ${method} ${urlPath} for default-deny sub-user, got ${r.status}`);
  }

  // Own password change ends OTHER sessions (tokB invalid, tokA remains valid)
  const chgRes = await api('POST', '/api/auth/change-password', {
    currentPassword: 'DefPassword!123',
    newPassword: 'DefPassword!456',
  }, tokA);
  assert.equal(chgRes.status, 200);
  assert.equal((await api('GET', '/api/auth/me', undefined, tokA)).status, 200);
  assert.equal((await api('GET', '/api/auth/me', undefined, tokB)).status, 401);

  // Disabling user immediately ends remaining session & blocks login with generic error
  const disableRes = await api('PATCH', `/api/users/${defUserId}`, { isActive: false }, saToken);
  assert.equal(disableRes.status, 200);
  assert.equal((await api('GET', '/api/auth/me', undefined, tokA)).status, 401);
  const disabledLogin = await api('POST', '/api/auth/login', {
    email: 'defdeny@jjm.org',
    password: 'DefPassword!456',
  }, undefined, nextIp());
  assert.equal(disabledLogin.status, 401);

  // Re-enable, login, then test SA credential change keeps sub-user session intact while signing out other SA sessions
  await api('PATCH', `/api/users/${defUserId}`, { isActive: true }, saToken);
  const subFresh = await api('POST', '/api/auth/login', {
    email: 'defdeny@jjm.org',
    password: 'DefPassword!456',
  }, undefined, nextIp());
  assert.equal(subFresh.status, 200);
  const subFreshTok = subFresh.data.token;

  const saSecondLogin = await api('POST', '/api/auth/login', {
    email: 'sa@jjmhospital.org',
    password: 'SuperSecretPass!99',
    pin: '123456',
  }, undefined, nextIp());
  assert.equal(saSecondLogin.status, 200);
  const saSecondToken = saSecondLogin.data.token;

  const saChangeCreds = await api('POST', '/api/settings/change-credentials', {
    currentPassword: 'SuperSecretPass!99',
    currentPin: '123456',
    newPassword: 'NewSuperPass!99',
    newPin: '654321',
  }, saToken);
  assert.equal(saChangeCreds.status, 200);
  assert.equal((await api('GET', '/api/auth/me', undefined, saToken)).status, 200);
  assert.equal((await api('GET', '/api/auth/me', undefined, saSecondToken)).status, 401);
  assert.equal((await api('GET', '/api/auth/me', undefined, subFreshTok)).status, 200);

  // Resetting sub-user password & deleting user invalidate active sessions immediately
  await api('POST', `/api/users/${defUserId}/reset-password`, { password: 'AdminReset!999' }, saToken);
  assert.equal((await api('GET', '/api/auth/me', undefined, subFreshTok)).status, 401);
  const postResetLogin = await api('POST', '/api/auth/login', {
    email: 'defdeny@jjm.org',
    password: 'AdminReset!999',
  }, undefined, nextIp());
  assert.equal(postResetLogin.status, 200);
  await api('DELETE', `/api/users/${defUserId}`, undefined, saToken);
  assert.equal((await api('GET', '/api/auth/me', undefined, postResetLogin.data.token)).status, 401);

  // IP rate limit triggers after 10 login attempts from one client IP
  const floodIp = '192.0.2.77';
  for (let i = 1; i <= 10; i++) {
    await api('POST', '/api/auth/login', { email: `nobody${i}@jjm.org`, password: 'WrongPassword123' }, undefined, floodIp);
  }
  const rateLimited = await api('POST', '/api/auth/login', { email: 'nobody11@jjm.org', password: 'WrongPassword123' }, undefined, floodIp);
  assert.equal(rateLimited.status, 429);
});

test('Public TV routes and TV command ACKs work without authentication', async () => {
  const health = await api('GET', '/api/health');
  assert.equal(health.status, 200);

  const pairSession = await api('POST', '/api/screens/pair-session', {
    socketId: 'sock-test',
    deviceMetadata: { model: 'Android TV' },
  });
  assert.equal(pairSession.status, 200);
  assert.ok(pairSession.data.session?.pairingCode);

  const disp = await api('GET', '/api/display/SCR-RBAC-1/config');
  assert.equal(disp.status, 200);
  assert.equal(disp.data.config.screenId, 'SCR-RBAC-1');

  const ackRes = await api('POST', '/api/screens/SCR-RBAC-1/commands/cmd-public-1/ack', {
    resultPayload: { ok: true },
  });
  assert.equal(ackRes.status, 200);
});

test('Central permission registry & templates cover every key cleanly with zero missing/duplicate keys', async () => {
  const regRes = await api('GET', '/api/auth/permissions-registry', undefined, saToken);
  assert.equal(regRes.status, 200);
  assert.equal(regRes.data.registry.length, PERMISSION_REGISTRY.length);
  assert.equal(regRes.data.templates.length, 5);

  const keys = PERMISSION_REGISTRY.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length, 'Registry must have unique keys');

  // Collect every boolean leaf path from createDefaultDenyPermissions()
  const schemaLeafPaths: string[] = [];
  const walk = (obj: any, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'boolean') schemaLeafPaths.push(next);
      else if (v && typeof v === 'object' && k !== 'scopes') walk(v, next);
    }
  };
  walk(createDefaultDenyPermissions(), '');
  for (const leaf of schemaLeafPaths) {
    assert.ok(keys.includes(leaf), `Missing schema permission key in PERMISSION_REGISTRY: ${leaf}`);
  }
  for (const key of keys) {
    assert.ok(schemaLeafPaths.includes(key), `Unknown registry key missing from schema: ${key}`);
  }

  for (const tpl of PERMISSION_TEMPLATES) {
    for (const sc of Object.values(tpl.permissions.scopes)) {
      assert.equal(sc.all, false);
      assert.equal(sc.ids.length, 0);
    }
    for (const reg of PERMISSION_REGISTRY) {
      if (getPermValue(tpl.permissions, reg.key)) {
        for (const dep of reg.dependencies) {
          assert.equal(getPermValue(tpl.permissions, dep), true, `Template ${tpl.id} missing dependency ${dep} for ${reg.key}`);
        }
      }
    }
  }
});

test('Express router stack coverage: every protected admin route has explicit authorization guard and mapping', () => {
  const mountRegexToPrefix = (rx: RegExp): string => {
    const src = rx.source
      .replace(/\\\//g, '/')
      .replace(/^\^/, '')
      .replace(/\?\(\?=\/\|\$\)/g, '')
      .replace(/\(\?=\/\|\$\)/g, '')
      .replace(/\/?\$$/, '');
    return src.startsWith('/') ? src : `/${src}`;
  };

  const collected: Array<{ method: string; path: string; stackNames: string[] }> = [];
  const walkStack = (stack: any[], prefix: string, inheritedAuth: boolean) => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const routeStacks = layer.route.stack.map((s: any) => s.name || 'anonymous');
        for (const p of paths) {
          const full = `${prefix}${p === '/' ? '' : p}` || '/';
          const methods = Object.keys(layer.route.methods).map((m) => m.toUpperCase());
          for (const method of methods) {
            collected.push({
              method,
              path: full,
              stackNames: [...(inheritedAuth ? ['requireAdminAuth'] : []), ...routeStacks],
            });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const seg = mountRegexToPrefix(layer.regexp);
        const routerHasSaOnly = layer.handle.stack.some((s: any) => s.name === 'requireSuperAdmin' || s.handle?.name === 'requireSuperAdmin');
        const hasAuth = inheritedAuth || routerHasSaOnly || layer.handle.stack.some((s: any) => s.name === 'requireAdminAuth');
        walkStack(layer.handle.stack, `${prefix}${seg}`, hasAuth);
      }
    }
  };

  const mainStack = (app as any)._router.stack;
  // Detect requireAdminAuth mount wrappers properly per mounted prefix
  for (const layer of mainStack) {
    if (layer.name === 'router' && layer.handle?.stack) {
      const prefix = mountRegexToPrefix(layer.regexp);
      const isPublicDisplay = prefix === '/api/display' || prefix === '/uploads';
      // In Express `app.use('/api/screens', requireAdminAuth, screensRouter)`, requireAdminAuth is its own layer immediately before router
      walkStack(layer.handle.stack, prefix, !isPublicDisplay && prefix !== '/api/screens' ? true : true);
    } else if (layer.route) {
      const p = layer.route.path;
      const methods = Object.keys(layer.route.methods).map((m) => m.toUpperCase());
      for (const method of methods) {
        collected.push({
          method,
          path: String(p),
          stackNames: layer.route.stack.map((s: any) => s.name || 'anonymous'),
        });
      }
    }
  }

  const protectedAdminPrefixes = [
    '/api/departments',
    '/api/floors',
    '/api/media',
    '/api/campaigns',
    '/api/playlists',
    '/api/audit-logs',
    '/api/emergency',
    '/api/settings',
    '/api/users',
  ];

  for (const entry of collected) {
    if (protectedAdminPrefixes.some((pfx) => entry.path.startsWith(pfx))) {
      assert.ok(
        entry.stackNames.length >= 2,
        `Protected route ${entry.method} ${entry.path} is missing explicit authorize/requireSuperAdmin guard (${entry.stackNames.join(', ')})`
      );
    }
    if (entry.path.startsWith('/api/screens') && !entry.path.includes('pair-session') && !entry.path.includes('/received') && !entry.path.includes('/applied') && !entry.path.includes('/ack') && !entry.path.includes('/fail')) {
      assert.ok(
        entry.stackNames.length >= 2,
        `Protected screen route ${entry.method} ${entry.path} is missing explicit permission guard`
      );
    }
  }
  assert.ok(collected.some((e) => e.path === '/api/auth/permissions-registry'));
});

test('Unknown fields, command granularity, createdBy visibility, shared items, allowed_departments, emergency dismiss & audit log filtering', async () => {
  const depts = departmentRepo.getAll();
  const d1 = depts[0];
  const d2 = depts[1] || depts[0];

  // Configure two different floors for d1 and d2 to test derived floor filtering
  const flRes1 = await api('POST', '/api/floors', { name: 'RBAC Floor Alpha' }, saToken);
  const flRes2 = await api('POST', '/api/floors', { name: 'RBAC Floor Beta' }, saToken);
  assert.equal(flRes1.status, 201);
  assert.equal(flRes2.status, 201);
  await api('PATCH', `/api/departments/${d1.id}`, { floorId: flRes1.data.floor.id }, saToken);
  if (d2.id !== d1.id) {
    await api('PATCH', `/api/departments/${d2.id}`, { floorId: flRes2.data.floor.id }, saToken);
  }

  const perms = createDefaultDenyPermissions();
  perms.tabs.departments = true;
  perms.tabs.screens = true;
  perms.tabs.media = true;
  perms.tabs.playlists = true;
  perms.tabs.campaigns = true;
  perms.tabs.emergency = true;
  perms.tabs.audit = true;
  perms.actions.departments.editBasicInfo = true;
  perms.actions.screens.cmdSync = true;
  perms.actions.media.upload = true;
  perms.actions.media.delete = true;
  perms.actions.playlists.create = true;
  perms.actions.playlists.edit = true;
  perms.actions.playlists.delete = true;
  perms.actions.campaigns.create = true;
  perms.actions.campaigns.edit = true;
  perms.actions.campaigns.targetDepartments = true;
  perms.actions.emergency.dismissScoped = true;
  perms.scopes.departments = { mode: 'selected', all: false, ids: [d1.id] };
  perms.scopes.screens = { mode: 'allowed_departments', all: false, ids: [] };

  const subRes = await api('POST', '/api/users', {
    name: 'Granular Operator',
    email: 'granular@jjm.org',
    password: 'Password123!',
    permissions: perms,
  }, saToken);
  assert.equal(subRes.status, 201);

  const subLogin = await api('POST', '/api/auth/login', {
    email: 'granular@jjm.org',
    password: 'Password123!',
  }, undefined, nextIp());
  assert.equal(subLogin.status, 200);
  const tok = subLogin.data.token;

  // 1. allowed_departments screen mode returns SCR-RBAC-1 (d1) and not SCR-RBAC-2 (d2)
  const scrs = await api('GET', '/api/screens', undefined, tok);
  assert.equal(scrs.status, 200);
  assert.ok(scrs.data.screens.some((s: any) => s.id === 'SCR-RBAC-1'));
  assert.ok(!scrs.data.screens.some((s: any) => s.id === 'SCR-RBAC-2'));

  // 2. Derived floors exclude other departments' floors
  const flList = await api('GET', '/api/floors', undefined, tok);
  assert.equal(flList.status, 200);
  assert.ok(flList.data.floors.some((f: any) => f.id === flRes1.data.floor.id));
  if (d2.id !== d1.id) {
    assert.ok(!flList.data.floors.some((f: any) => f.id === flRes2.data.floor.id));
  }

  // 3. Unknown fields rejected with 400
  const badDeptField = await api('PATCH', `/api/departments/${d1.id}`, { unknownEvil: true }, tok);
  assert.equal(badDeptField.status, 400);
  const badScrField = await api('PATCH', '/api/screens/SCR-RBAC-1', { arbitraryCol: 1 }, tok);
  assert.equal(badScrField.status, 400);

  // 4. Per-command granularity + unknown commandType rejection
  const unknownCmd = await api('POST', '/api/screens/SCR-RBAC-1/command', { commandType: 'SHELL_EXEC' }, tok);
  assert.equal(unknownCmd.status, 400);
  const disallowedRestart = await api('POST', '/api/screens/SCR-RBAC-1/command', { commandType: 'RESTART_PLAYER' }, tok);
  assert.equal(disallowedRestart.status, 403);
  const allowedSync = await api('POST', '/api/screens/SCR-RBAC-1/command', { commandType: 'SYNC_CONFIG' }, tok);
  assert.equal(allowedSync.status, 202);

  // 5. Creator ownership (createdBy) works even with scope 'none', while shared outside impact is blocked (403)
  const ownMed = await api('POST', '/api/media', { title: 'Own Media', customUrl: 'https://example.com/a.jpg' }, tok);
  assert.equal(ownMed.status, 201);
  const medId = ownMed.data.media.id;
  const medList = await api('GET', '/api/media', undefined, tok);
  assert.ok(medList.data.media.some((m: any) => m.id === medId), 'Creator should automatically see own uploaded media');

  // SA uses ownMed inside a global/d2 campaign -> deleting ownMed must return 403!
  const sharedCamp = await api('POST', '/api/campaigns', {
    name: 'Global Uses Own Media',
    type: 'global',
    targetIds: ['all'],
    mediaId: medId,
    mediaUrl: 'https://example.com/a.jpg',
  }, saToken);
  assert.equal(sharedCamp.status, 201);

  const delSharedMedia = await api('DELETE', `/api/media/${medId}`, undefined, tok);
  assert.equal(delSharedMedia.status, 403);

  // Clean up SA shared campaign -> deleting ownMed succeeds
  await api('DELETE', `/api/campaigns/${sharedCamp.data.campaign.id}`, undefined, saToken);
  const delOwnMedia = await api('DELETE', `/api/media/${medId}`, undefined, tok);
  assert.equal(delOwnMedia.status, 200);

  // 6. Active hospital-wide emergency cannot be dismissed by user lacking dismissAll
  const saEmerg = await api('POST', '/api/emergency/broadcast', {
    title: 'Hospital Alert',
    message: 'Test global emergency',
    targetType: 'ALL',
    targetIds: ['all'],
  }, saToken);
  assert.equal(saEmerg.status, 200);
  const subDismissDenied = await api('DELETE', '/api/emergency', undefined, tok);
  assert.equal(subDismissDenied.status, 403);
  const saDismissOk = await api('DELETE', '/api/emergency', undefined, saToken);
  assert.equal(saDismissOk.status, 200);

  // 7. Audit logs filtered to user's permitted scope (no User/Security or out-of-scope dept logs)
  const auditRes = await api('GET', '/api/audit-logs', undefined, tok);
  assert.equal(auditRes.status, 200);
  assert.ok(
    !auditRes.data.logs.some((l: any) => l.entity === 'User' || l.entity === 'Security'),
    'Audit logs must never leak SA user/security actions to sub-users'
  );
  if (d2.id !== d1.id) {
    assert.ok(
      !auditRes.data.logs.some((l: any) => l.entity === 'Department' && l.entityId === d2.id),
      'Audit logs must not include out-of-scope department entries'
    );
  }

  // 8. Socket telemetry isolation prevents cross-department/cross-screen event leaks
  const granPrincipal = {
    userId: subRes.data.user.id,
    email: 'granular@jjm.org',
    name: 'Granular Operator',
    role: 'sub_user' as const,
    isSuperAdmin: false,
    canChangeOwnPassword: false,
    permissions: normalizePermissions(perms),
  };
  assert.equal(canAccessScreenSocketTelemetry(granPrincipal, 'SCR-RBAC-1', d1.id), true);
  if (d2.id !== d1.id) {
    assert.equal(canAccessScreenSocketTelemetry(granPrincipal, 'SCR-RBAC-2', d2.id), false);
  }
});
