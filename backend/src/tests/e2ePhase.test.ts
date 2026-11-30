import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jjm-e2e-phase-'));
const tempDbPath = path.join(tempDir, 'e2e-phase.db');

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
const { emergencyRepo } = require('../db/repositories/emergencyRepository') as typeof import('../db/repositories/emergencyRepository');
const {
  PERMISSION_REGISTRY,
  PERMISSION_TEMPLATES,
  applyPermissionToggleWithDependencies,
  createDefaultDenyPermissions,
  enforcePermissionDependencies,
  getPermValue,
  setPermValue,
} = require('../services/permissions') as typeof import('../services/permissions');
const { createSession } = require('../services/authService') as typeof import('../services/authService');
const { app, server } = require('../server') as typeof import('../server');

const socketIoClientPath = path.resolve(__dirname, '../../../Admin_Website/node_modules/socket.io-client');
const { io: ioClient } = require(socketIoClientPath) as {
  io: (url: string, opts?: Record<string, unknown>) => any;
};

let baseUrl = '';
let floor1Id = '';
let floor2Id = '';
let deptAId = '';
let deptBId = '';
let deptUnassignedId = '';
let screenOnlineId = '';
let screenOfflineId = '';
let screenFixedId = '';
let screenUnassignedId = '';
let saToken = '';

const activeSockets: any[] = [];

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

function connectSocket(authToken?: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: authToken ? { token: authToken } : undefined,
    });
    activeSockets.push(client);
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 4000);
    client.on('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.on('connect_error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForEvent<T = any>(
  socket: any,
  event: string,
  predicate?: (data: T) => boolean,
  timeoutMs = 4000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (!predicate || predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

function makeScreenInput(params: { id: string; name: string; code: string; departmentId: string; deviceToken: string; connectionStatus?: 'online' | 'offline' }) {
  return {
    id: params.id,
    name: params.name,
    code: params.code,
    departmentId: params.departmentId,
    location: 'OPD Wing',
    queueUrl: 'https://jjmhospital.com/queue',
    staleThresholdSeconds: 60,
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active' as const,
    connectionStatus: params.connectionStatus || ('online' as const),
    healthStatus: params.connectionStatus === 'offline' ? ('OFFLINE' as const) : ('ONLINE' as const),
    currentContent: 'queue' as const,
    currentCampaignId: null,
    playlistId: 'PL-DEFAULT',
    deviceToken: params.deviceToken,
    playerVersion: '2.1.0',
    lastHeartbeat: null,
  };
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

  const fl1 = floorRepo.create('E2E Block A Floor');
  const fl2 = floorRepo.create('E2E Block B Floor');
  floor1Id = fl1.id;
  floor2Id = fl2.id;

  const deptA = departmentRepo.create({
    name: 'Cardiology E2E OPD',
    code: 'CARD_E2E',
    floorId: floor1Id,
    floor: fl1.name,
    status: 'active',
    description: '',
    doctorName: 'Dr. A. Sharma',
    defaultQueueUrl: 'https://jjmhospital.com/queue?dept=card',
    scheduleEnabled: true,
    visitingDays: [1, 2, 3, 4, 5, 6],
    visitingSlots: [{ start: '09:00', end: '13:00' }],
    offHoursTitle: 'Doctor Not Available',
    offHoursMessage: 'Visiting hours are over.',
    leaveEnabled: true,
    leaveFrom: '2026-11-01',
    leaveTill: '2026-12-31',
    leaveTitle: 'Doctor On Leave',
    leaveMessage: 'Attending medical conference.',
  });
  const deptB = departmentRepo.create({
    name: 'Orthopedics E2E OPD',
    code: 'ORTH_E2E',
    floorId: floor2Id,
    floor: fl2.name,
    status: 'active',
    description: '',
    doctorName: 'Dr. B. Verma',
    defaultQueueUrl: 'https://jjmhospital.com/queue?dept=orth',
    scheduleEnabled: true,
    visitingDays: [1, 2, 3, 4, 5, 6],
    visitingSlots: [{ start: '10:00', end: '14:00' }],
    leaveEnabled: true,
    leaveFrom: '2026-11-01',
    leaveTill: '2026-12-31',
    leaveMessage: 'Out of station.',
  });
  const deptU = departmentRepo.create({
    name: 'Emergency E2E Triage',
    code: 'TRIG_E2E',
    floorId: null,
    floor: 'Unassigned',
    status: 'active',
    description: '',
    doctorName: 'Dr. C. Rao',
    defaultQueueUrl: 'https://jjmhospital.com/queue?dept=triage',
    scheduleEnabled: true,
    visitingDays: [1, 2, 3, 4, 5, 6],
    visitingSlots: [{ start: '09:00', end: '12:00' }],
    leaveEnabled: true,
    leaveFrom: '2026-11-01',
    leaveTill: '2026-12-31',
    leaveMessage: 'On duty elsewhere.',
  });
  deptAId = deptA.id;
  deptBId = deptB.id;
  deptUnassignedId = deptU.id;

  const s1 = screenRepo.create(makeScreenInput({ id: 'SCR-E2E-1', name: 'Cardio TV 1', code: 'E2E1', departmentId: deptAId, deviceToken: 'tok-s1', connectionStatus: 'online' }));
  const s2 = screenRepo.create(makeScreenInput({ id: 'SCR-E2E-2', name: 'Cardio TV 2 Offline', code: 'E2E2', departmentId: deptAId, deviceToken: 'tok-s2', connectionStatus: 'offline' }));
  const s3 = screenRepo.create(makeScreenInput({ id: 'SCR-E2E-3', name: 'Ortho TV Fixed', code: 'E2E3', departmentId: deptBId, deviceToken: 'tok-s3', connectionStatus: 'online' }));
  const s4 = screenRepo.create(makeScreenInput({ id: 'SCR-E2E-4', name: 'Unassigned Triage TV', code: 'E2E4', departmentId: deptUnassignedId, deviceToken: 'tok-s4', connectionStatus: 'online' }));

  screenOnlineId = s1.id;
  screenOfflineId = s2.id;
  screenFixedId = s3.id;
  screenUnassignedId = s4.id;

  // Fix clock during leave window so leave evaluation is consistent
  await api('POST', '/api/test/clock', { iso: '2026-11-15T11:00:00+05:30' }, saToken);
});

after(async () => {
  for (const s of activeSockets) {
    try {
      s.disconnect();
    } catch {}
  }
  await api('POST', '/api/test/clock', { iso: null }, saToken);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// =========================================================================
// 1. PERMISSIONS, SCOPES & LIVE SOCKET PERMISSION UPDATE E2E
// =========================================================================
test('E2E Permissions: new sound, voice, and emergency-voice single permissions, 403 out-of-scope, template preservation & live socket update', async () => {
  const newPermKeys = [
    'actions.screens.controlSound',
    'actions.screens.controlSoundAllTvs',
    'actions.screens.speakTemplate',
    'actions.screens.makeAnnouncement',
    'actions.screens.manageAutoSpeak',
    'actions.screens.announceAllTvs',
    'actions.emergency.broadcastScoped',
    'actions.emergency.broadcastAllTvs',
    'actions.emergency.speakStopVoice',
    'actions.emergency.audioControls',
  ];

  for (const key of newPermKeys) {
    const entry = PERMISSION_REGISTRY.find((p) => p.key === key);
    assert.ok(entry, `Registry must include ${key}`);
    const resPerms = applyPermissionToggleWithDependencies(createDefaultDenyPermissions(), key, true);
    assert.equal(getPermValue(resPerms, key), true, `${key} should toggle on`);
    const enforced = enforcePermissionDependencies(resPerms);
    assert.equal(getPermValue(enforced, key), true, `${key} must survive dependency enforcement`);
  }

  // Create a sibling department on floor1Id (outside voiceUser's scope) to test scoped floor bulk actions
  const siblingDept = departmentRepo.create({
    name: 'ENT Floor1 Sibling',
    code: 'ENT_SIB',
    floorId: floor1Id,
    floor: 'E2E Block A Floor',
    status: 'active',
    description: '',
    doctorName: 'Dr. D. Gupta',
    defaultQueueUrl: 'https://jjmhospital.com/queue?dept=ent',
  });
  const siblingScreen = screenRepo.create(
    makeScreenInput({ id: 'SCR-E2E-SIB', name: 'ENT Sibling TV', code: 'E2ES', departmentId: siblingDept.id, deviceToken: 'tok-sib', connectionStatus: 'online' })
  );

  // Create a user with ONLY voice permission scoped to deptA + allowed_departments screens
  const basePerms = applyPermissionToggleWithDependencies(createDefaultDenyPermissions(), 'actions.screens.speakTemplate', true);
  basePerms.scopes = {
    departments: { mode: 'selected', all: false, ids: [deptAId] },
    screens: { mode: 'allowed_departments', all: false, ids: [] },
    media: { mode: 'none', all: false, ids: [] },
    playlists: { mode: 'none', all: false, ids: [] },
    campaigns: { mode: 'none', all: false, ids: [] },
  };
  const voiceUser = userRepo.create({
    name: 'Scoped Voice Operator',
    email: 'scoped.voice@jjmhospital.org',
    password: 'Password!123',
    permissions: basePerms,
  });
  const voiceToken = createSession(voiceUser.id, 'sub_user');

  // Connect sub-user admin socket to test live permission push
  const resolvedAdminSock = await connectSocket(voiceToken);

  // Missing permission: controlSound -> 403 on own screen, makeAnnouncement -> 403
  const soundForbidden = await api('POST', `/api/screens/${screenOnlineId}/sound`, { volume: 50 }, voiceToken);
  assert.equal(soundForbidden.status, 403);
  const annForbidden = await api(
    'POST',
    '/api/screens/announcements',
    { targetType: 'screens', targetIds: [screenOnlineId], language: 'en', textEnglish: 'Test announcement' },
    voiceToken
  );
  assert.equal(annForbidden.status, 403);

  // Allowed department notice speech -> 200; other department -> 403
  const ownDeptRes = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, voiceToken);
  assert.equal(ownDeptRes.status, 200);
  const otherDeptRes = await api('GET', `/api/departments/${deptBId}/notice-speech`, undefined, voiceToken);
  assert.equal(otherDeptRes.status, 403);

  // Grant scoped controlSound (WITHOUT controlSoundAllTvs) and verify live socket auth:permissions_updated
  const soundScopedPerms = applyPermissionToggleWithDependencies(basePerms, 'actions.screens.controlSound', true);
  soundScopedPerms.scopes = basePerms.scopes;

  const permUpdateWait = waitForEvent(resolvedAdminSock, 'auth:permissions_updated');
  const patchUserRes = await api(
    'PATCH',
    `/api/users/${voiceUser.id}`,
    { permissions: soundScopedPerms },
    saToken
  );
  assert.equal(patchUserRes.status, 200);
  await permUpdateWait;

  const refreshedMe = await api('GET', '/api/auth/me', undefined, voiceToken);
  assert.equal(refreshedMe.status, 200);
  assert.equal(getPermValue(refreshedMe.data.user.permissions, 'actions.screens.controlSound'), true);

  // Scoped user WITHOUT controlSoundAllTvs gets 403 on hospital-wide /bulk/sound
  const bulkDenied = await api(
    'POST',
    '/api/screens/bulk/sound',
    { volume: 55, muted: false },
    voiceToken
  );
  assert.equal(bulkDenied.status, 403);

  // Scoped user's Floor 1 bulk sound must touch ONLY allowed deptA screens, NEVER siblingDept or out-of-scope TVs!
  const floorBulkRes = await api(
    'POST',
    `/api/floors/${floor1Id}/sound`,
    { volume: 55, muted: false },
    voiceToken
  );
  assert.equal(floorBulkRes.status, 200);
  assert.equal(floorBulkRes.data.summary.total, 2, 'Scoped floor bulk sound must touch ONLY the 2 screens inside allowed deptA');
  const touchedIds = new Set((floorBulkRes.data.results as any[]).map((r) => r.screenId));
  assert.equal(touchedIds.has(screenOnlineId), true);
  assert.equal(touchedIds.has(screenOfflineId), true);
  assert.equal(touchedIds.has(siblingScreen.id), false, 'Same-floor out-of-scope siblingScreen must not be touched');
  assert.equal(screenRepo.getById(siblingScreen.id)?.desiredVolume, null);
  assert.equal(screenRepo.getById(screenFixedId)?.desiredVolume, null, 'Out-of-scope screenFixedId must stay untouched');

  // Cleanup temp sibling entities so later tests have clean floor counts
  screenRepo.delete(siblingScreen.id);
  departmentRepo.delete(siblingDept.id);
  screenRepo.update(screenOnlineId, { desiredVolume: null, desiredMuted: false });
  screenRepo.update(screenOfflineId, { desiredVolume: null, desiredMuted: false });

  assert.ok(PERMISSION_TEMPLATES.some((t) => t.id === 'reception'));
  userRepo.delete(voiceUser.id);
});

// =========================================================================
// 2. REMOTE SOUND CONTROL: SINGLE, DEPT, FLOOR, ALL, OFFLINE, FIXED, REBOOT
// =========================================================================
test('E2E Sound: initial null, online ACK handshake, fixed-volume report, offline queueing & config reconcile, dept/floor/all bulk', async () => {
  const tvOnlineSocket = await connectSocket();
  tvOnlineSocket.emit('screen:register', { screenId: screenOnlineId, deviceToken: 'tok-s1', appVersion: '2.1.0' });
  await new Promise((r) => setTimeout(r, 80));

  const tvFixedSocket = await connectSocket();
  tvFixedSocket.emit('screen:register', { screenId: screenFixedId, deviceToken: 'tok-s3', appVersion: '2.1.0' });
  await new Promise((r) => setTimeout(r, 80));

  // Initial fresh screen config checks
  const initialConf = await api('GET', `/api/display/${screenFixedId}/config`);
  assert.equal(initialConf.status, 200);
  assert.equal(initialConf.data.config.settings.sound.volume, null);
  assert.equal(initialConf.data.config.settings.sound.muted, false);

  tvOnlineSocket.on('device:command', (cmd: any) => {
    tvOnlineSocket.emit('command:received', { commandId: cmd.commandId, screenId: screenOnlineId });
    tvOnlineSocket.emit('command:applied', { commandId: cmd.commandId, screenId: screenOnlineId });
    if (cmd.commandType === 'SET_VOLUME') {
      tvOnlineSocket.emit('command:ack', {
        commandId: cmd.commandId,
        screenId: screenOnlineId,
        resultPayload: {
          actualVolume: cmd.payload.volume ?? 70,
          actualMuted: Boolean(cmd.payload.muted),
          isVolumeFixed: false,
          systemVolumeLocked: false,
        },
      });
    }
  });

  tvFixedSocket.on('device:command', (cmd: any) => {
    tvFixedSocket.emit('command:received', { commandId: cmd.commandId, screenId: screenFixedId });
    tvFixedSocket.emit('command:applied', { commandId: cmd.commandId, screenId: screenFixedId });
    if (cmd.commandType === 'SET_VOLUME') {
      tvFixedSocket.emit('command:ack', {
        commandId: cmd.commandId,
        screenId: screenFixedId,
        resultPayload: {
          actualVolume: 100,
          actualMuted: false,
          isVolumeFixed: true,
          systemVolumeLocked: true,
        },
      });
    }
  });

  // Single TV sound control
  const singleCmdWait = waitForEvent(tvOnlineSocket, 'device:command', (d) => d.commandType === 'SET_VOLUME');
  const singleRes = await api('POST', `/api/screens/${screenOnlineId}/sound`, { volume: 65, muted: false }, saToken);
  assert.equal(singleRes.status, 200);
  const singleCmd = await singleCmdWait;
  assert.equal(singleCmd.payload.volume, 65);
  await new Promise((r) => setTimeout(r, 120));

  const updatedOnline = screenRepo.getById(screenOnlineId)!;
  assert.equal(updatedOnline.desiredVolume, 65);
  assert.equal(updatedOnline.actualVolume, 65);
  assert.equal(updatedOnline.actualMuted, false);
  assert.equal(updatedOnline.isVolumeFixed, false);
  assert.equal(updatedOnline.soundErrorMessage, null);

  // Department bulk sound (deptA has 1 online + 1 offline TV)
  screenRepo.update(screenOfflineId, { connectionStatus: 'offline', healthStatus: 'OFFLINE' });
  const deptSoundRes = await api('POST', `/api/departments/${deptAId}/sound`, { volume: 40, muted: true }, saToken);
  assert.equal(deptSoundRes.status, 200);
  assert.equal(deptSoundRes.data.summary.applied, 1);
  assert.equal(deptSoundRes.data.summary.pendingOffline, 1);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(screenRepo.getById(screenOnlineId)?.actualMuted, true);

  // Offline TV reconnects & reconciles -> gets persisted DB sound state
  const offlineReconcile = await api('POST', `/api/display/${screenOfflineId}/reconcile`, { appliedConfigVersion: 1 });
  assert.equal(offlineReconcile.status, 200);
  assert.equal(offlineReconcile.data.config.settings.sound.volume, 40);
  assert.equal(offlineReconcile.data.config.settings.sound.muted, true);
  screenRepo.update(screenOfflineId, { connectionStatus: 'offline', healthStatus: 'OFFLINE' });

  // Floor bulk sound on Floor 2 (Fixed TV)
  const floor2Res = await api('POST', `/api/floors/${floor2Id}/sound`, { volume: 35, muted: false }, saToken);
  assert.equal(floor2Res.status, 200);
  assert.equal(floor2Res.data.summary.applied, 1);
  await new Promise((r) => setTimeout(r, 120));
  const fixedAfter = screenRepo.getById(screenFixedId)!;
  assert.equal(fixedAfter.desiredVolume, 35);
  assert.equal(fixedAfter.isVolumeFixed, true);
  assert.equal(fixedAfter.soundErrorMessage, null);

  // Unassigned floor bulk sound
  const unSoundRes = await api('POST', '/api/floors/UNASSIGNED/sound', { volume: 75, muted: false }, saToken);
  assert.equal(unSoundRes.status, 200);
  assert.equal(unSoundRes.data.summary.total, 1);
  assert.equal(screenRepo.getById(screenUnassignedId)?.desiredVolume, 75);

  await api('POST', `/api/screens/${screenOnlineId}/sound`, { volume: 80, muted: false }, saToken);
  tvOnlineSocket.disconnect();
  tvFixedSocket.disconnect();
});

// =========================================================================
// 3. TV VOICE, TEMPLATES, CUSTOM SPEECH RESET, MISSING VOICE, OFFLINE SKIP
// =========================================================================
test('E2E Voice: Hindi/English/Both, missing voice warning, muted warning, custom edit & auto-reset on leave/schedule edit, auto-speak, offline no late speech', async () => {
  const tvSocket = await connectSocket();
  tvSocket.emit('screen:register', { screenId: screenOnlineId, deviceToken: 'tok-s1', appVersion: '2.1.0' });
  await new Promise((r) => setTimeout(r, 80));

  // Default auto-speak values
  const freshScreen = screenRepo.getById(screenUnassignedId)!;
  assert.equal(freshScreen.autoSpeakEnabled, true);
  assert.equal(freshScreen.autoSpeakIntervalMinutes, 5);
  assert.equal(freshScreen.autoSpeakLanguage, 'both');

  // Heartbeat reporting missing Hindi voice
  tvSocket.emit('screen:heartbeat', {
    screenId: screenOnlineId,
    currentContent: 'notice',
    doctorStatus: 'ON_LEAVE',
    ttsHindiAvailable: false,
    ttsEnglishAvailable: true,
    actualVolume: 80,
    actualMuted: false,
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(screenRepo.getById(screenOnlineId)?.ttsHindiAvailable, false);
  assert.equal(screenRepo.getById(screenOnlineId)?.ttsEnglishAvailable, true);

  // Auto-generated notice speech contains no HTML/URL/emoji
  const initNotice = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, saToken);
  assert.equal(initNotice.status, 200);
  assert.equal(initNotice.data.isCustom, false);
  assert.ok(initNotice.data.speechTextHindi.length > 10);
  assert.ok(initNotice.data.speechTextEnglish.length > 10);
  assert.doesNotMatch(initNotice.data.speechTextHindi + initNotice.data.speechTextEnglish, /https?:|<[^>]+>/);

  // Edit custom notice speech text
  const customHi = 'कृपया ध्यान दें, डॉक्टर आज अवकाश पर हैं।';
  const customEn = 'Attention please, doctor is on leave today.';
  const editRes = await api(
    'POST',
    `/api/departments/${deptAId}/notice-speech`,
    { textHindi: customHi, textEnglish: customEn },
    saToken
  );
  assert.equal(editRes.status, 200);
  assert.equal(editRes.data.isCustom, true);

  const checkEdited = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, saToken);
  assert.equal(checkEdited.data.speechTextHindi, customHi);
  assert.equal(checkEdited.data.speechTextEnglish, customEn);

  // Editing unrelated field preserves custom text
  const renameDescPatch = await api('PATCH', `/api/departments/${deptAId}`, { description: 'Updated desc only' }, saToken);
  assert.equal(renameDescPatch.status, 200);
  const checkPreserved = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, saToken);
  assert.equal(checkPreserved.data.isCustom, true);

  // Changing leave details automatically resets custom speech text back to auto text
  const changeLeavePatch = await api(
    'PATCH',
    `/api/departments/${deptAId}`,
    { leaveMessage: 'Emergency leave extended till evening.' },
    saToken
  );
  assert.equal(changeLeavePatch.status, 200);
  assert.equal(changeLeavePatch.data.department.customSpeechTextHindi, null);
  assert.equal(changeLeavePatch.data.department.customSpeechTextEnglish, null);
  const afterReset = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, saToken);
  assert.equal(afterReset.data.isCustom, false);
  assert.match(afterReset.data.speechTextEnglish, /Emergency leave extended/i);

  // Explicit resetToAuto + visiting schedule edit auto-reset
  await api('POST', `/api/departments/${deptAId}/notice-speech`, { textHindi: customHi, textEnglish: customEn }, saToken);
  const explicitReset = await api('POST', `/api/departments/${deptAId}/notice-speech`, { resetToAuto: true }, saToken);
  assert.equal(explicitReset.data.isCustom, false);

  await api('POST', `/api/departments/${deptAId}/notice-speech`, { textHindi: customHi, textEnglish: customEn }, saToken);
  await api('PATCH', `/api/departments/${deptAId}`, { visitingSlots: [{ start: '09:30', end: '13:30' }] }, saToken);
  const afterSchedReset = await api('GET', `/api/departments/${deptAId}/notice-speech`, undefined, saToken);
  assert.equal(afterSchedReset.data.isCustom, false, 'Schedule change must auto-reset custom speech text');

  // Speak notice triggers missing Hindi voice warning when Hindi is requested
  const deptSpeakWait = waitForEvent(tvSocket, 'device:command', (d) => d.commandType === 'SPEAK_TEXT');
  const deptSpeakRes = await api(
    'POST',
    `/api/departments/${deptAId}/speak-notice`,
    { language: 'hi', repeatCount: 1 },
    saToken
  );
  assert.equal(deptSpeakRes.status, 200);
  const onlineSpeakResult = deptSpeakRes.data.results.find((r: any) => r.screenId === screenOnlineId);
  assert.equal(onlineSpeakResult.status, 'applied');
  assert.match(onlineSpeakResult.voiceWarning || '', /Hindi voice not installed/i);
  await deptSpeakWait;

  // Test floor speak-notice on UNASSIGNED (both cases!)
  const unSpeakHi = await api('POST', '/api/floors/UNASSIGNED/speak-notice', { language: 'en' }, saToken);
  assert.equal(unSpeakHi.status, 200);
  const unStopLo = await api('POST', '/api/floors/unassigned/stop-notice', {}, saToken);
  assert.equal(unStopLo.status, 200);

  // Offline TV must NOT get late queued SPEAK_TEXT commands on reconnect
  sqlite.prepare('DELETE FROM device_commands WHERE screen_id = ?').run(screenOfflineId);
  screenRepo.update(screenOfflineId, { connectionStatus: 'offline', healthStatus: 'OFFLINE', desiredMuted: false, actualMuted: false });

  await api('POST', `/api/screens/${screenOnlineId}/sound`, { volume: 70, muted: true }, saToken);
  const liveAnnCmdWait = waitForEvent(tvSocket, 'device:command', (d) => d.commandType === 'SPEAK_TEXT');
  const liveAnnRes = await api(
    'POST',
    '/api/screens/announcements',
    {
      targetType: 'department',
      targetId: deptAId,
      language: 'both',
      textHindi: 'नमस्ते, काउंटर २ पर आएं।',
      textEnglish: 'Hello, please come to counter 2.',
      repeatCount: 2,
    },
    saToken
  );
  assert.equal(liveAnnRes.status, 200);
  assert.equal(liveAnnRes.data.summary.applied, 1);
  assert.equal(liveAnnRes.data.summary.pendingOffline, 1);
  assert.equal(liveAnnRes.data.summary.mutedCount, 1);
  assert.match(liveAnnRes.data.warning || '', /muted/i);
  const liveAnnCmd = await liveAnnCmdWait;
  assert.ok(liveAnnCmd.payload.expiresAt > Date.now(), 'Live SPEAK_TEXT must include future expiresAt');
  assert.equal(liveAnnCmd.payload.repeatCount, 2);

  // Offline TV reconciles: zero late SPEAK_TEXT commands!
  const offlineReconAfterAnn = await api('POST', `/api/display/${screenOfflineId}/reconcile`, { appliedConfigVersion: 1 });
  assert.equal(offlineReconAfterAnn.status, 200);
  const queuedSpeakCmds = (offlineReconAfterAnn.data.pendingCommands as any[]).filter((c) => c.command_type === 'SPEAK_TEXT');
  assert.equal(queuedSpeakCmds.length, 0, 'Offline TV must NOT receive late queued SPEAK_TEXT announcements');
  screenRepo.update(screenOfflineId, { connectionStatus: 'offline', healthStatus: 'OFFLINE' });

  // Per-TV custom auto-speak setting
  const autoCmdWait = waitForEvent(tvSocket, 'device:command', (d) => d.commandType === 'SET_AUTO_SPEAK');
  const autoRes = await api(
    'POST',
    `/api/screens/${screenOnlineId}/auto-speak`,
    { enabled: true, intervalMinutes: 12, language: 'en' },
    saToken
  );
  assert.equal(autoRes.status, 200);
  const autoCmd = await autoCmdWait;
  assert.equal(autoCmd.payload.intervalMinutes, 12);
  assert.equal(autoCmd.payload.language, 'en');
  assert.equal(screenRepo.getById(screenOnlineId)?.autoSpeakIntervalMinutes, 12);

  await api('POST', `/api/screens/${screenOnlineId}/sound`, { volume: 80, muted: false }, saToken);
  tvSocket.disconnect();
});

// =========================================================================
// 4. EMERGENCY SPEECH CONTROL E2E + UNKNOWN PAIRING RECONCILE/SOCKET
// =========================================================================
test('E2E Emergency Voice: scoped isolation, audioControls gating, voice controls, replacement without resurrection & unknown pairing', async () => {
  const tvDeptA = await connectSocket();
  tvDeptA.emit('screen:register', { screenId: screenOnlineId, deviceToken: 'tok-s1', appVersion: '2.1.0' });
  const tvDeptB = await connectSocket();
  tvDeptB.emit('screen:register', { screenId: screenFixedId, deviceToken: 'tok-s3', appVersion: '2.1.0' });
  await new Promise((r) => setTimeout(r, 80));

  let ePerms = applyPermissionToggleWithDependencies(createDefaultDenyPermissions(), 'actions.emergency.broadcastScoped', true);
  ePerms = applyPermissionToggleWithDependencies(ePerms, 'actions.emergency.speakStopVoice', true);
  ePerms = applyPermissionToggleWithDependencies(ePerms, 'actions.emergency.dismissScoped', true);
  ePerms.scopes = {
    departments: { mode: 'selected', all: false, ids: [deptAId] },
    screens: { mode: 'none', all: false, ids: [] },
    media: { mode: 'none', all: false, ids: [] },
    playlists: { mode: 'none', all: false, ids: [] },
    campaigns: { mode: 'none', all: false, ids: [] },
  };
  const emergUser = userRepo.create({
    name: 'Scoped Emergency No Audio Perms',
    email: 'emerg.scoped@jjmhospital.org',
    password: 'Password!123',
    permissions: ePerms,
  });
  const emergToken = createSession(emergUser.id, 'sub_user');

  // Scoped user cannot target ALL TVs -> 403
  const forbiddenAll = await api(
    'POST',
    '/api/emergency/broadcast',
    { title: 'Code Blue', message: 'ICU', targetType: 'ALL' },
    emergToken
  );
  assert.equal(forbiddenAll.status, 403);

  let nonTargetGotUpdate = false;
  tvDeptB.on('emergency:update', (d: any) => {
    if (d?.announcement) nonTargetGotUpdate = true;
  });

  const targetUpdateWait = waitForEvent(tvDeptA, 'emergency:update', (d) => Boolean(d?.announcement));
  const scopedRes = await api(
    'POST',
    '/api/emergency/broadcast',
    {
      title: 'Code Red Cardio',
      message: 'Please evacuate Cardiology.',
      targetType: 'DEPARTMENT',
      targetIds: [deptAId],
      language: 'both',
      textHindi: 'कृपया कार्डियोलॉजी से बाहर निकलें।',
      textEnglish: 'Please evacuate Cardiology.',
      repeatIntervalSeconds: 20,
      emergencyVolume: 10,
      playBeep: false,
      useTts: false,
    },
    emergToken
  );
  assert.equal(scopedRes.status, 200);
  const em1 = scopedRes.data.announcement;
  assert.equal(em1.emergencyVolume, 100, 'Without audioControls perm, emergencyVolume stays default 100');
  assert.equal(em1.repeatIntervalSeconds, 60, 'Without audioControls perm, repeatIntervalSeconds stays default 60');
  assert.equal(em1.playBeep, true);
  assert.equal(em1.useTts, true);

  await targetUpdateWait;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(nonTargetGotUpdate, false, 'Out-of-scope TV in deptB must NOT receive scoped emergency:update');

  // Test Speak Now, Stop Voice, Resume Voice, Repeat Interval
  const speakNowWait = waitForEvent(tvDeptA, 'emergency:voice_control', (d) => d.action === 'speak_now');
  const speakNowRes = await api('POST', '/api/emergency/speak-now', {}, emergToken);
  assert.equal(speakNowRes.status, 200);
  const snEvent = await speakNowWait;
  assert.equal(snEvent.emergencyId, em1.id);

  const stopWait = waitForEvent(tvDeptA, 'emergency:voice_control', (d) => d.action === 'stop_voice');
  const stopRes = await api('POST', '/api/emergency/stop-voice', {}, emergToken);
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.data.announcement.voiceStopped, true);
  await stopWait;

  const resumeWait = waitForEvent(tvDeptA, 'emergency:voice_control', (d) => d.action === 'resume_voice');
  const resumeRes = await api('POST', '/api/emergency/resume-voice', {}, emergToken);
  assert.equal(resumeRes.status, 200);
  assert.equal(resumeRes.data.announcement.voiceStopped, false);
  await resumeWait;

  const repWait = waitForEvent(tvDeptA, 'emergency:voice_control', (d) => d.action === 'update_repeat');
  const repRes = await api(
    'POST',
    '/api/emergency/repeat-interval',
    { repeatEnabled: true, repeatIntervalSeconds: 5 },
    emergToken
  );
  assert.equal(repRes.status, 200);
  assert.equal(repRes.data.announcement.repeatIntervalSeconds, 15, 'Repeat interval minimum 15s enforced');
  await repWait;

  // User WITHOUT speakStopVoice must get 403 on speak-now / stop-voice
  const viewOnlyPerms = enforcePermissionDependencies(setPermValue(createDefaultDenyPermissions(), 'tabs.emergency', true));
  const noVoiceUser = userRepo.create({
    name: 'No Voice Control',
    email: 'emerg.novoice@jjmhospital.org',
    password: 'Password!123',
    permissions: viewOnlyPerms,
  });
  const noVoiceToken = createSession(noVoiceUser.id, 'sub_user');
  assert.equal((await api('POST', '/api/emergency/stop-voice', {}, noVoiceToken)).status, 403);
  assert.equal((await api('POST', '/api/emergency/speak-now', {}, noVoiceToken)).status, 403);

  // SA broadcasts Replacement Emergency ALL while EMERG-1 was active
  const secondUpdateWait = waitForEvent(tvDeptB, 'emergency:update', (d) => Boolean(d?.announcement));
  const em2Res = await api(
    'POST',
    '/api/emergency/broadcast',
    {
      title: 'Code Blue ICU',
      message: 'All staff to ICU immediately.',
      targetType: 'ALL',
      language: 'en',
      repeatEnabled: true,
      repeatIntervalSeconds: 25,
      emergencyVolume: 90,
      durationSeconds: 300,
    },
    saToken
  );
  assert.equal(em2Res.status, 200);
  const em2 = em2Res.data.announcement;
  assert.notEqual(em2.id, em1.id);
  assert.equal(em2.emergencyVolume, 90);
  assert.equal(em2.repeatIntervalSeconds, 25);
  await secondUpdateWait;

  const oldRow = emergencyRepo.getById(em1.id);
  assert.equal(oldRow?.isActive, false, 'Replaced emergency EMERG-1 must be inactive in DB');

  // Dismiss ALL active emergency -> stops immediately and nothing active remains
  const dismissWaitA = waitForEvent(tvDeptA, 'emergency:dismiss');
  const dismissRes = await api('POST', '/api/emergency/dismiss', {}, saToken);
  assert.equal(dismissRes.status, 200);
  await dismissWaitA;
  assert.equal(emergencyRepo.getActive(), null);

  // Unknown pairing checks: REST /reconcile 404 + Socket screen:unpaired
  const unknownRecon = await api('POST', '/api/display/UNKNOWN-SCREEN-XYZ/reconcile', { appliedConfigVersion: 1 });
  assert.equal(unknownRecon.status, 404);
  assert.equal(unknownRecon.data.success, false);

  const orphanSock = await connectSocket();
  const unpairWait = waitForEvent(orphanSock, 'screen:unpaired');
  orphanSock.emit('screen:register', { screenId: 'UNKNOWN-SCREEN-XYZ', deviceToken: 'bad' });
  const unpairData = await unpairWait;
  assert.equal(unpairData.screenId, 'UNKNOWN-SCREEN-XYZ');

  userRepo.delete(emergUser.id);
  userRepo.delete(noVoiceUser.id);
  orphanSock.disconnect();
  tvDeptA.disconnect();
  tvDeptB.disconnect();
});
