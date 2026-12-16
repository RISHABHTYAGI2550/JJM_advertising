import {
  AuditLog,
  AuthPrincipal,
  Campaign,
  Department,
  EmergencyAnnouncement,
  Floor,
  MediaItem,
  PermissionRegistryEntry,
  PermissionTemplateEntry,
  Playlist,
  ResourceScope,
  ResourceScopeMode,
  Screen,
  UserPermissions,
} from '../types';

export function createEmptyScope(mode: ResourceScopeMode = 'none'): ResourceScope {
  return { mode, all: mode === 'all', ids: [] };
}

export function createDefaultDenyPermissions(): UserPermissions {
  return {
    tabs: {
      dashboard: false,
      floorOverview: false,
      emergency: false,
      screens: false,
      liveFeeds: false,
      reconciliation: false,
      departments: false,
      media: false,
      playlists: false,
      campaigns: false,
      audit: false,
      settings: false,
    },
    innerTabs: {
      floorOverview: {
        overview: false,
        manageFloors: false,
        editDepartments: false,
      },
      campaigns: {
        active: false,
        scheduled: false,
        paused: false,
        expired: false,
      },
      settings: {
        general: false,
        hospital: false,
        tv: false,
        queue: false,
        network: false,
        notifications: false,
      },
    },
    actions: {
      header: {
        tvStatusBadge: false,
        broadcastAllTvsBtn: false,
        pairNewTvBtn: false,
      },
      dashboard: {
        viewKpis: false,
        oneClickBroadcastBtn: false,
        pairNewTvBtn: false,
        broadcastWidget: false,
        broadcastAllTvsTarget: false,
        broadcastDeptTarget: false,
        broadcastScreenTarget: false,
        liveSystemStatusPanel: false,
        viewLiveFeedsLink: false,
        viewScreenOverview: false,
        quickControls: false,
        screenManageLink: false,
      },
      floors: {
        create: false,
        rename: false,
        reorder: false,
        delete: false,
        inlineChangeDepartmentFloor: false,
        editDepartmentBtn: false,
      },
      emergency: {
        broadcastAllTvs: false,
        broadcastScoped: false,
        dismissScoped: false,
        dismissAll: false,
        severityControls: false,
        targetScopeControls: false,
        durationAndLanguageControls: false,
        audioControls: false,
        speakStopVoice: false,
        viewHistory: false,
      },
      screens: {
        toggleViewMode: false,
        pairNew: false,
        viewDetail: false,
        editNameLocation: false,
        editDepartment: false,
        editQueueUrl: false,
        editRotation: false,
        editStaleThreshold: false,
        editPlaybackOverride: false,
        togglePause: false,
        togglePower: false,
        cmdSync: false,
        cmdReloadQueue: false,
        cmdPlayQueue: false,
        cmdPlayAd: false,
        cmdRestartPlayer: false,
        cmdClearCache: false,
        cmdSnapshot: false,
        cmdTestPacket: false,
        cmdMinimizeApp: false,
        cmdBringToFront: false,
        perScreenEmergency: false,
        controlSound: false,
        controlSoundAllTvs: false,
        speakTemplate: false,
        manageAutoSpeak: false,
        makeAnnouncement: false,
        announceAllTvs: false,
        viewCommandHistory: false,
        openPublicDisplayLink: false,
        openHmsLink: false,
        unpair: false,
        delete: false,
      },
      liveFeeds: {
        refresh: false,
        captureSnapshot: false,
        fullscreenPreview: false,
        controlScreen: false,
        openScreenDetail: false,
      },
      reconciliation: {
        checkTelemetry: false,
        syncSingleScreen: false,
        syncAllOutdated: false,
      },
      departments: {
        add: false,
        viewDetail: false,
        editBasicInfo: false,
        editDoctorName: false,
        editQueueUrl: false,
        changeFloor: false,
        editVisitingHours: false,
        createEditLeave: false,
        endLeave: false,
        delete: false,
        openQueueLink: false,
      },
      media: {
        preview: false,
        upload: false,
        delete: false,
      },
      playlists: {
        create: false,
        edit: false,
        delete: false,
        setDefault: false,
      },
      campaigns: {
        create: false,
        edit: false,
        togglePause: false,
        duplicate: false,
        delete: false,
        globalBroadcast: false,
        targetAllTvs: false,
        targetDepartments: false,
        targetScreens: false,
        scheduleAndPriorityFields: false,
      },
      audit: {
        filterAndSearch: false,
      },
      settings: {
        editGeneral: false,
        editHospitalInfo: false,
        editTvPolicy: false,
        editQueueThreshold: false,
        applyStaleThresholdToAll: false,
        testConnection: false,
        editNotifications: false,
      },
    },
    scopes: {
      departments: createEmptyScope('none'),
      screens: createEmptyScope('none'),
      media: createEmptyScope('none'),
      playlists: createEmptyScope('none'),
      campaigns: createEmptyScope('none'),
    },
  };
}

export function createFullPermissions(): UserPermissions {
  const fill = (obj: any): any => {
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      if ('all' in obj && 'ids' in obj) {
        return { mode: 'all', all: true, ids: [] };
      }
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(obj)) {
        out[k] = typeof v === 'boolean' ? true : fill(v);
      }
      return out;
    }
    return obj;
  };
  return fill(createDefaultDenyPermissions()) as UserPermissions;
}

function mergeBooleansStrict(template: Record<string, any>, raw: any): Record<string, any> {
  const out: Record<string, any> = {};
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  for (const [k, defVal] of Object.entries(template)) {
    if (typeof defVal === 'boolean') {
      out[k] = src[k] === true;
    } else if (defVal && typeof defVal === 'object') {
      out[k] = mergeBooleansStrict(defVal, src[k]);
    }
  }
  return out;
}

function normalizeScope(raw: any, allowDeptMode = false): ResourceScope {
  if (!raw || typeof raw !== 'object') return createEmptyScope('none');
  const ids: string[] = Array.isArray(raw.ids)
    ? Array.from(
        new Set<string>(
          raw.ids
            .filter((x: any): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x: string) => x.trim())
        )
      )
    : [];

  let mode: ResourceScopeMode = 'none';
  if (raw.mode === 'all' || raw.all === true) {
    mode = 'all';
  } else if (allowDeptMode && raw.mode === 'allowed_departments') {
    mode = 'allowed_departments';
  } else if (raw.mode === 'selected' || (!raw.mode && ids.length > 0)) {
    mode = 'selected';
  } else {
    mode = 'none';
  }

  return {
    mode,
    all: mode === 'all',
    ids: mode === 'selected' ? ids : [],
  };
}

/**
 * Strictly normalizes untrusted/stored permission JSON against the canonical schema.
 * Any missing or newly added key automatically stays OFF (default deny).
 */
export function normalizePermissions(raw: any): UserPermissions {
  const base = createDefaultDenyPermissions();
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  return {
    tabs: mergeBooleansStrict(base.tabs, src.tabs) as UserPermissions['tabs'],
    innerTabs: mergeBooleansStrict(base.innerTabs, src.innerTabs) as UserPermissions['innerTabs'],
    actions: mergeBooleansStrict(base.actions, src.actions) as UserPermissions['actions'],
    scopes: {
      departments: normalizeScope(src.scopes?.departments, false),
      screens: normalizeScope(src.scopes?.screens, true),
      media: normalizeScope(src.scopes?.media, false),
      playlists: normalizeScope(src.scopes?.playlists, false),
      campaigns: normalizeScope(src.scopes?.campaigns, false),
    },
  };
}

export function getPermValue(perms: UserPermissions, path: string): boolean {
  const parts = path.split('.');
  let cur: any = perms;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return false;
    cur = cur[part];
  }
  return cur === true;
}

export function setPermValue(perms: UserPermissions, path: string, value: boolean): UserPermissions {
  const clone: UserPermissions = JSON.parse(JSON.stringify(perms));
  const parts = path.split('.');
  let cur: any = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur[parts[i]];
    if (!cur || typeof cur !== 'object') return clone;
  }
  cur[parts[parts.length - 1]] = value;
  return clone;
}

function entry(
  key: string,
  group: string,
  groupLabel: string,
  section: string,
  kind: 'tab' | 'innerTab' | 'action',
  label: string,
  description: string,
  options: {
    dependencies?: string[];
    hospitalWide?: boolean;
    recommendedScope?: 'departments' | 'screens' | 'media' | 'playlists' | 'campaigns';
    apiRoutes?: string[];
  } = {}
): PermissionRegistryEntry {
  return {
    key,
    group,
    groupLabel,
    section,
    kind,
    label,
    description,
    dependencies: options.dependencies || [],
    hospitalWide: options.hospitalWide === true,
    recommendedScope: options.recommendedScope,
    apiRoutes: options.apiRoutes || [],
  };
}

/**
 * SINGLE CENTRAL PERMISSION REGISTRY (Single Source of Truth).
 * Delivered via GET /api/auth/permissions-registry and consumed dynamically by Admin_Website.
 */
export const PERMISSION_REGISTRY: PermissionRegistryEntry[] = [
  // Header
  entry('actions.header.tvStatusBadge', 'header', 'Header & Global Bar', 'Status & Quick Actions', 'action', 'Online TVs Badge', 'View the live connected TV count pill in the header.', { apiRoutes: ['GET /api/screens'] }),
  entry('actions.header.broadcastAllTvsBtn', 'header', 'Header & Global Bar', 'Status & Quick Actions', 'action', 'Broadcast to All TVs Button', 'Trigger an instant hospital-wide broadcast to every TV from the top header.', { hospitalWide: true, dependencies: ['actions.campaigns.globalBroadcast'], apiRoutes: ['POST /api/campaigns/broadcast-global'] }),
  entry('actions.header.pairNewTvBtn', 'header', 'Header & Global Bar', 'Status & Quick Actions', 'action', 'Pair New TV Button', 'Open the TV pairing dialog from the top header.', { apiRoutes: ['POST /api/screens/pair-claim'] }),

  // Dashboard
  entry('tabs.dashboard', 'dashboard', 'Dashboard', 'Page View', 'tab', 'View Dashboard Page', 'Access the main hospital operations dashboard.', { apiRoutes: ['GET /api/screens', 'GET /api/departments'] }),
  entry('actions.dashboard.viewKpis', 'dashboard', 'Dashboard', 'KPI Cards', 'action', 'View KPI Stat Blocks', 'View online TVs, active departments, active campaigns, and health KPIs.', { dependencies: ['tabs.dashboard'] }),
  entry('actions.dashboard.oneClickBroadcastBtn', 'dashboard', 'Dashboard', 'Hero Quick Actions', 'action', 'One-Click Global Broadcast', 'Open instant global broadcast from the dashboard hero.', { hospitalWide: true, dependencies: ['tabs.dashboard', 'actions.campaigns.globalBroadcast'], apiRoutes: ['POST /api/campaigns/broadcast-global'] }),
  entry('actions.dashboard.pairNewTvBtn', 'dashboard', 'Dashboard', 'Hero Quick Actions', 'action', 'Pair New TV Display', 'Launch TV pairing directly from the dashboard hero.', { dependencies: ['tabs.dashboard'], apiRoutes: ['POST /api/screens/pair-claim'] }),
  entry('actions.dashboard.broadcastWidget', 'dashboard', 'Dashboard', 'Quick Broadcast Card', 'action', 'Use Quick Broadcast Widget', 'Show the Quick Broadcast widget on the dashboard.', { dependencies: ['tabs.dashboard'], recommendedScope: 'media' }),
  entry('actions.dashboard.broadcastAllTvsTarget', 'dashboard', 'Dashboard', 'Quick Broadcast Card', 'action', 'Quick Broadcast: Target All TVs', 'Allow choosing All Connected TVs inside Dashboard Quick Broadcast.', { hospitalWide: true, dependencies: ['actions.dashboard.broadcastWidget'], apiRoutes: ['POST /api/campaigns/broadcast-global'] }),
  entry('actions.dashboard.broadcastDeptTarget', 'dashboard', 'Dashboard', 'Quick Broadcast Card', 'action', 'Quick Broadcast: Target Departments', 'Send a quick ad broadcast to permitted departments.', { dependencies: ['actions.dashboard.broadcastWidget'], recommendedScope: 'departments', apiRoutes: ['POST /api/campaigns'] }),
  entry('actions.dashboard.broadcastScreenTarget', 'dashboard', 'Dashboard', 'Quick Broadcast Card', 'action', 'Quick Broadcast: Target Single Screen', 'Send a quick ad broadcast to a permitted screen.', { dependencies: ['actions.dashboard.broadcastWidget'], recommendedScope: 'screens', apiRoutes: ['POST /api/campaigns'] }),
  entry('actions.dashboard.liveSystemStatusPanel', 'dashboard', 'Dashboard', 'Live System Status Panel', 'action', 'View Live System Status Card', 'See fleet sync rate, queue integration status, storage stats, and emergency note.', { dependencies: ['tabs.dashboard'] }),
  entry('actions.dashboard.viewLiveFeedsLink', 'dashboard', 'Dashboard', 'Live System Status Panel', 'action', 'View All Live Feeds Link', 'Navigate from Live System Status directly to Live Feeds.', { dependencies: ['actions.dashboard.liveSystemStatusPanel', 'tabs.liveFeeds'] }),
  entry('actions.dashboard.viewScreenOverview', 'dashboard', 'Dashboard', 'Live Screen Overview Grid', 'action', 'View Live Screen Overview Grid', 'Display the screen overview grid and status cards on the dashboard.', { dependencies: ['tabs.dashboard'], recommendedScope: 'screens' }),
  entry('actions.dashboard.quickControls', 'dashboard', 'Dashboard', 'Live Screen Overview Grid', 'action', 'Quick Pause/Resume & Power Controls', 'Pause, resume, or toggle power on screen cards from the dashboard.', { dependencies: ['actions.dashboard.viewScreenOverview'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/toggle-pause', 'POST /api/screens/:id/power'] }),
  entry('actions.dashboard.screenManageLink', 'dashboard', 'Dashboard', 'Live Screen Overview Grid', 'action', 'Screen Manage Link', 'Open Screen Detail modal directly from dashboard cards.', { dependencies: ['actions.dashboard.viewScreenOverview', 'actions.screens.viewDetail'], apiRoutes: ['GET /api/screens/:id'] }),

  // Floor Overview
  entry('tabs.floorOverview', 'floorOverview', 'Floor Overview', 'Page View', 'tab', 'View Floor Overview Page', 'Access the Hospital Floor Overview section (floors are derived from allowed departments unless floor management is enabled).', { apiRoutes: ['GET /api/floors'] }),
  entry('innerTabs.floorOverview.overview', 'floorOverview', 'Floor Overview', 'Inner Tabs', 'innerTab', 'Tab: Overview', 'View the floor-grouped hospital layout and TV status cards.', { dependencies: ['tabs.floorOverview'], recommendedScope: 'departments', apiRoutes: ['GET /api/floors', 'GET /api/departments', 'GET /api/screens'] }),
  entry('innerTabs.floorOverview.manageFloors', 'floorOverview', 'Floor Overview', 'Inner Tabs', 'innerTab', 'Tab: Manage Floors', 'Access the hospital floor management workspace.', { hospitalWide: true, dependencies: ['tabs.floorOverview'], apiRoutes: ['GET /api/floors'] }),
  entry('innerTabs.floorOverview.editDepartments', 'floorOverview', 'Floor Overview', 'Inner Tabs', 'innerTab', 'Tab: Edit Departments Floor', 'Bulk-review and reassign department floors.', { dependencies: ['tabs.floorOverview'], recommendedScope: 'departments', apiRoutes: ['GET /api/floors', 'GET /api/departments'] }),
  entry('actions.floors.create', 'floorOverview', 'Floor Overview', 'Floor Structure Actions', 'action', 'Add Floor', 'Create new hospital floors.', { hospitalWide: true, dependencies: ['innerTabs.floorOverview.manageFloors'], apiRoutes: ['POST /api/floors'] }),
  entry('actions.floors.rename', 'floorOverview', 'Floor Overview', 'Floor Structure Actions', 'action', 'Rename Floor', 'Rename existing hospital floors.', { hospitalWide: true, dependencies: ['innerTabs.floorOverview.manageFloors'], apiRoutes: ['PATCH /api/floors/:id'] }),
  entry('actions.floors.reorder', 'floorOverview', 'Floor Overview', 'Floor Structure Actions', 'action', 'Reorder Floors', 'Change the up/down sort order of hospital floors.', { hospitalWide: true, dependencies: ['innerTabs.floorOverview.manageFloors'], apiRoutes: ['PUT /api/floors/reorder'] }),
  entry('actions.floors.delete', 'floorOverview', 'Floor Overview', 'Floor Structure Actions', 'action', 'Delete Floor', 'Delete floors and optionally reassign departments across floors.', { hospitalWide: true, dependencies: ['innerTabs.floorOverview.manageFloors'], apiRoutes: ['DELETE /api/floors/:id'] }),
  entry('actions.floors.inlineChangeDepartmentFloor', 'floorOverview', 'Floor Overview', 'Department Assignment', 'action', 'Move Department to Another Floor', 'Change a department floor inline from the Edit Departments tab.', { dependencies: ['innerTabs.floorOverview.editDepartments', 'actions.departments.changeFloor'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.floors.editDepartmentBtn', 'floorOverview', 'Floor Overview', 'Department Assignment', 'action', 'Edit Department Modal Button', 'Open the full department form modal from Floor Overview.', { dependencies: ['innerTabs.floorOverview.editDepartments', 'actions.departments.editBasicInfo'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),

  // Emergency
  entry('tabs.emergency', 'emergency', 'Emergency Announcements', 'Page View', 'tab', 'View Emergency Page', 'Access the Emergency Broadcast Center.', { apiRoutes: ['GET /api/emergency'] }),
  entry('actions.emergency.broadcastAllTvs', 'emergency', 'Emergency Announcements', 'Broadcast Targets', 'action', 'Broadcast Emergency to ALL TVs', 'Override every TV screen across the entire hospital with a full-screen emergency alert.', { hospitalWide: true, dependencies: ['tabs.emergency'], apiRoutes: ['POST /api/emergency/broadcast'] }),
  entry('actions.emergency.broadcastScoped', 'emergency', 'Emergency Announcements', 'Broadcast Targets', 'action', 'Broadcast Scoped Emergency', 'Trigger an emergency alert restricted to permitted departments or screens.', { dependencies: ['tabs.emergency'], apiRoutes: ['POST /api/emergency/broadcast'] }),
  entry('actions.emergency.dismissScoped', 'emergency', 'Emergency Announcements', 'Dismiss Controls', 'action', 'Dismiss Scoped Emergency', 'Clear an active emergency that affects only permitted departments/screens.', { dependencies: ['tabs.emergency'], apiRoutes: ['DELETE /api/emergency', 'POST /api/emergency/dismiss'] }),
  entry('actions.emergency.dismissAll', 'emergency', 'Emergency Announcements', 'Dismiss Controls', 'action', 'Dismiss Hospital-Wide Emergency', 'Clear a hospital-wide (ALL TVs) or multi-department active emergency.', { hospitalWide: true, dependencies: ['tabs.emergency'], apiRoutes: ['DELETE /api/emergency', 'POST /api/emergency/dismiss'] }),
  entry('actions.emergency.severityControls', 'emergency', 'Emergency Announcements', 'Broadcast Form Controls', 'action', 'Severity & Display Mode Controls', 'Select Critical / Warning / Info severity and takeover mode.', { dependencies: ['tabs.emergency'] }),
  entry('actions.emergency.targetScopeControls', 'emergency', 'Emergency Announcements', 'Broadcast Form Controls', 'action', 'Target Scope Selector Controls', 'Choose and filter target departments or screens before broadcasting.', { dependencies: ['tabs.emergency'] }),
  entry('actions.emergency.durationAndLanguageControls', 'emergency', 'Emergency Announcements', 'Broadcast Form Controls', 'action', 'Message, Templates & Duration Controls', 'Customize Hindi/English title, message, quick templates, and expiry duration.', { dependencies: ['tabs.emergency'] }),
  entry('actions.emergency.audioControls', 'emergency', 'Emergency Announcements', 'Broadcast Form Controls', 'action', 'Emergency Siren / Audio Controls', 'Configure alert chime, TTS voice options, and emergency volume during broadcasts.', { dependencies: ['tabs.emergency'] }),
  entry('actions.emergency.speakStopVoice', 'emergency', 'Emergency Announcements', 'Voice Controls', 'action', 'Speak / Stop Emergency Voice', 'Trigger Speak Now, Stop Voice, Resume Voice, or adjust repeat interval on an active emergency.', { dependencies: ['tabs.emergency'], apiRoutes: ['POST /api/emergency/speak-now', 'POST /api/emergency/stop-voice', 'POST /api/emergency/resume-voice', 'POST /api/emergency/repeat-interval'] }),
  entry('actions.emergency.viewHistory', 'emergency', 'Emergency Announcements', 'History', 'action', 'View Scoped Emergency History', 'Inspect past emergency broadcasts touching accessible targets.', { dependencies: ['tabs.emergency'], apiRoutes: ['GET /api/emergency/history'] }),

  // Screens
  entry('tabs.screens', 'screens', 'Screens & TVs', 'Page View', 'tab', 'View Screens Page', 'Access the TV screens fleet page.', { recommendedScope: 'screens', apiRoutes: ['GET /api/screens'] }),
  entry('actions.screens.toggleViewMode', 'screens', 'Screens & TVs', 'View Controls', 'action', 'Switch Grid / Table View', 'Toggle between card grid and table view on the Screens page.', { dependencies: ['tabs.screens'] }),
  entry('actions.screens.pairNew', 'screens', 'Screens & TVs', 'Lifecycle & Pairing', 'action', 'Pair New TV', 'Claim a 6-digit pairing session for an allowed department.', { dependencies: ['tabs.screens'], recommendedScope: 'departments', apiRoutes: ['POST /api/screens/pair-claim'] }),
  entry('actions.screens.viewDetail', 'screens', 'Screens & TVs', 'Inspection', 'action', 'Open Screen Detail Modal', 'Inspect configuration, telemetry, and properties of permitted screens.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['GET /api/screens/:id'] }),
  entry('actions.screens.openPublicDisplayLink', 'screens', 'Screens & TVs', 'External Links', 'action', 'Open Public Display URL', 'Open the live web player URL (/display/:screenId) in a browser tab.', { dependencies: ['tabs.screens'], recommendedScope: 'screens' }),
  entry('actions.screens.openHmsLink', 'screens', 'Screens & TVs', 'External Links', 'action', 'Open HMS Queue Link', 'Open the doctor HMS queue URL configured on a screen.', { dependencies: ['tabs.screens'], recommendedScope: 'screens' }),
  entry('actions.screens.editNameLocation', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Edit Display Name & Location', 'Modify a screen display name or physical location.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.editDepartment', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Change Screen Department', 'Reassign a screen between permitted departments.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.editQueueUrl', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Edit Screen Queue URL', 'Change the HMS queue URL bound to a screen.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.editRotation', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Edit Screen Rotation', 'Change screen display orientation (0/90/180/270 deg).', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.editStaleThreshold', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Edit Offline / Stale Threshold', 'Change per-screen stale heartbeat threshold seconds.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.editPlaybackOverride', 'screens', 'Screens & TVs', 'Field Groups', 'action', 'Edit Playlist & Playback Override', 'Assign a playlist or force queue/ad playback override on a screen.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['PATCH /api/screens/:id'] }),
  entry('actions.screens.togglePause', 'screens', 'Screens & TVs', 'Playback Controls', 'action', 'Pause / Resume TV Playback', 'Temporarily pause or resume display playback.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/toggle-pause'] }),
  entry('actions.screens.togglePower', 'screens', 'Screens & TVs', 'Playback Controls', 'action', 'Power On / Off TV', 'Switch display standby power state.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/power'] }),
  entry('actions.screens.controlSound', 'screens', 'Screens & TVs', 'Playback Controls', 'action', 'Control TV Volume / Mute', 'Adjust volume slider and mute/unmute screens within assigned data scope.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/sound', 'POST /api/departments/:id/sound', 'POST /api/floors/:id/sound'] }),
  entry('actions.screens.controlSoundAllTvs', 'screens', 'Screens & TVs', 'Playback Controls', 'action', 'Control Sound on ALL TVs', 'Hospital-wide remote volume and mute control across all hospital TVs.', { hospitalWide: true, dependencies: ['tabs.screens', 'actions.screens.controlSound'], apiRoutes: ['POST /api/screens/bulk/sound'] }),
  entry('actions.screens.speakTemplate', 'screens', 'Screens & TVs', 'Voice & Announcements', 'action', 'Speak / Stop Notice Template', 'Live speak or stop doctor notice templates and preview/edit notice speech texts.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/speak', 'POST /api/screens/:id/stop-speech', 'POST /api/departments/:id/speak-notice', 'POST /api/departments/:id/stop-notice', 'POST /api/floors/:id/speak-notice', 'POST /api/floors/:id/stop-notice', 'GET /api/departments/:id/notice-speech', 'POST /api/departments/:id/notice-speech'] }),
  entry('actions.screens.manageAutoSpeak', 'screens', 'Screens & TVs', 'Voice & Announcements', 'action', 'Manage TV Auto-Speak Settings', 'Configure per-TV auto-speak repeat timer, ON/OFF status, and language.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/auto-speak', 'POST /api/screens/bulk/auto-speak'] }),
  entry('actions.screens.makeAnnouncement', 'screens', 'Screens & TVs', 'Voice & Announcements', 'action', 'Make Custom Announcement', 'Type and broadcast live custom voice announcements to permitted screens.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/announcements'] }),
  entry('actions.screens.announceAllTvs', 'screens', 'Screens & TVs', 'Voice & Announcements', 'action', 'Announce / Change Voice on ALL TVs', 'Hospital-wide permission required in addition to make announcement or change voice across all hospital TVs.', { hospitalWide: true, dependencies: ['tabs.screens', 'actions.screens.makeAnnouncement'], apiRoutes: ['POST /api/screens/announcements'] }),
  entry('actions.screens.cmdSync', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Sync Config', 'Push immediate config sync packet to a screen.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/sync', 'POST /api/screens/:id/refresh', 'POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdReloadQueue', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Reload Queue', 'Reload the doctor queue WebView on the TV.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/reload-queue', 'POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdPlayQueue', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Switch to Queue', 'Switch a TV immediately to its OPD queue.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdPlayAd', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Force Play Ad', 'Force a TV to play an advertisement item now.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdRestartPlayer', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Restart Player', 'Restart the Android TV / Web player process.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/restart-player', 'POST /api/screens/:id/restart', 'POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdClearCache', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Clear Cache', 'Clear downloaded media/webview cache on a TV.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/clear-cache', 'POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdSnapshot', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Capture Snapshot', 'Request a live screenshot frame from the TV.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/request-snapshot', 'POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdTestPacket', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Send Test Packet', 'Send a diagnostic test command packet to verify connectivity.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdMinimizeApp', 'screens', 'Screens & TVs', 'Remote App Control', 'action', 'Command: Minimize Player App', 'Minimize the JJM TV Player Android app.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.cmdBringToFront', 'screens', 'Screens & TVs', 'Remote App Control', 'action', 'Command: Bring App to Front', 'Bring the JJM TV Player app back to the foreground.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.perScreenEmergency', 'screens', 'Screens & TVs', 'Remote Commands', 'action', 'Command: Per-Screen Emergency', 'Trigger an emergency takeover directed at a single screen.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/command'] }),
  entry('actions.screens.viewCommandHistory', 'screens', 'Screens & TVs', 'Inspection', 'action', 'View Command History', 'Read sent/acknowledged command logs for permitted screens.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['GET /api/screens/:id/commands', 'GET /api/screens/:id/command/history'] }),
  entry('actions.screens.unpair', 'screens', 'Screens & TVs', 'Lifecycle & Pairing', 'action', 'Unpair TV Device', 'Revoke hardware device pairing token from a screen slot.', { dependencies: ['actions.screens.viewDetail'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/unpair'] }),
  entry('actions.screens.delete', 'screens', 'Screens & TVs', 'Lifecycle & Pairing', 'action', 'Delete Screen Record', 'Permanently delete a screen record.', { dependencies: ['tabs.screens'], recommendedScope: 'screens', apiRoutes: ['DELETE /api/screens/:id'] }),

  // Live Feeds
  entry('tabs.liveFeeds', 'liveFeeds', 'Live TV Feeds', 'Page View', 'tab', 'View Live Feeds Page', 'Monitor live snapshot previews of permitted TVs.', { recommendedScope: 'screens', apiRoutes: ['GET /api/screens'] }),
  entry('actions.liveFeeds.refresh', 'liveFeeds', 'Live TV Feeds', 'Monitoring Controls', 'action', 'Refresh All Live Feeds', 'Request fresh snapshots across visible screens.', { dependencies: ['tabs.liveFeeds', 'actions.liveFeeds.captureSnapshot'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/request-snapshot'] }),
  entry('actions.liveFeeds.captureSnapshot', 'liveFeeds', 'Live TV Feeds', 'Monitoring Controls', 'action', 'Capture Single Screen Snapshot', 'Capture a snapshot frame on an individual screen feed card.', { dependencies: ['tabs.liveFeeds'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/request-snapshot'] }),
  entry('actions.liveFeeds.fullscreenPreview', 'liveFeeds', 'Live TV Feeds', 'Monitoring Controls', 'action', 'Fullscreen Feed Modal', 'Expand a live feed preview to fullscreen.', { dependencies: ['tabs.liveFeeds'] }),
  entry('actions.liveFeeds.controlScreen', 'liveFeeds', 'Live TV Feeds', 'Remote Controls', 'action', 'Quick Remote Controls on Feed Cards', 'Allow Pause/Reload/Sync buttons directly inside Live Feeds (still enforces matching screen command key).', { dependencies: ['tabs.liveFeeds'], recommendedScope: 'screens' }),
  entry('actions.liveFeeds.openScreenDetail', 'liveFeeds', 'Live TV Feeds', 'Remote Controls', 'action', 'Open Screen Detail from Feed', 'Open full Screen Detail modal from a Live Feed card.', { dependencies: ['tabs.liveFeeds', 'actions.screens.viewDetail'], apiRoutes: ['GET /api/screens/:id'] }),

  // Reconciliation
  entry('tabs.reconciliation', 'reconciliation', 'Reconciliation', 'Page View', 'tab', 'View Reconciliation Page', 'Inspect config versions and sync drift across screens.', { recommendedScope: 'screens', apiRoutes: ['GET /api/screens'] }),
  entry('actions.reconciliation.checkTelemetry', 'reconciliation', 'Reconciliation', 'Telemetry & Sync', 'action', 'Check / Refresh Telemetry', 'Manually re-fetch version reconciliation state from the server.', { dependencies: ['tabs.reconciliation'], apiRoutes: ['GET /api/screens'] }),
  entry('actions.reconciliation.syncSingleScreen', 'reconciliation', 'Reconciliation', 'Telemetry & Sync', 'action', 'Sync Single Outdated Screen', 'Push sync command to an individual screen.', { dependencies: ['tabs.reconciliation'], recommendedScope: 'screens', apiRoutes: ['POST /api/screens/:id/sync'] }),
  entry('actions.reconciliation.syncAllOutdated', 'reconciliation', 'Reconciliation', 'Telemetry & Sync', 'action', 'Sync ALL Outdated Screens', 'Trigger bulk synchronization across all outdated TVs in the hospital fleet.', { hospitalWide: true, dependencies: ['tabs.reconciliation'], apiRoutes: ['POST /api/screens/:id/sync'] }),

  // Departments
  entry('tabs.departments', 'departments', 'Departments & Doctors', 'Page View', 'tab', 'View Departments Page', 'View permitted hospital departments, status badges, and assigned doctors.', { recommendedScope: 'departments', apiRoutes: ['GET /api/departments'] }),
  entry('actions.departments.add', 'departments', 'Departments & Doctors', 'Lifecycle', 'action', 'Add Department', 'Create a brand-new hospital department record.', { hospitalWide: true, dependencies: ['tabs.departments'], apiRoutes: ['POST /api/departments'] }),
  entry('actions.departments.viewDetail', 'departments', 'Departments & Doctors', 'Inspection & Links', 'action', 'View Department Details / Manage', 'Open department detail drawer and inspect schedules/screens.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['GET /api/departments/:id'] }),
  entry('actions.departments.openQueueLink', 'departments', 'Departments & Doctors', 'Inspection & Links', 'action', 'Visit HMS Queue Link', 'Open the doctor default queue URL in a new tab.', { dependencies: ['tabs.departments'], recommendedScope: 'departments' }),
  entry('actions.departments.editBasicInfo', 'departments', 'Departments & Doctors', 'Field Groups', 'action', 'Edit Basic Info (Name, Code, Description)', 'Edit department name, OPD code, description, or status.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.editDoctorName', 'departments', 'Departments & Doctors', 'Field Groups', 'action', 'Edit Doctor Name', 'Update the assigned doctor name shown on TV templates.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.editQueueUrl', 'departments', 'Departments & Doctors', 'Field Groups', 'action', 'Edit Default Queue URL', 'Change the default HMS queue URL and fallback playlist.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.changeFloor', 'departments', 'Departments & Doctors', 'Field Groups', 'action', 'Change Department Floor', 'Reassign which floor a department is located on.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.editVisitingHours', 'departments', 'Departments & Doctors', 'Schedules & Leave', 'action', 'Edit Visiting Hours & Off-Hours Notice', 'Configure visiting days/slots and the purple Off-Hours TV template.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.createEditLeave', 'departments', 'Departments & Doctors', 'Schedules & Leave', 'action', 'Mark / Edit Doctor Leave', 'Schedule or modify doctor leave dates and the light-red Leave TV template.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.endLeave', 'departments', 'Departments & Doctors', 'Schedules & Leave', 'action', 'End Doctor Leave Early', 'Clear active leave so TVs return to regular queue/schedule immediately.', { dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['PATCH /api/departments/:id'] }),
  entry('actions.departments.delete', 'departments', 'Departments & Doctors', 'Lifecycle', 'action', 'Delete Department', 'Delete a hospital department record.', { hospitalWide: true, dependencies: ['tabs.departments'], recommendedScope: 'departments', apiRoutes: ['DELETE /api/departments/:id'] }),

  // Media
  entry('tabs.media', 'media', 'Media Library', 'Page View', 'tab', 'View Media Library', 'Browse permitted media assets and assets uploaded by this user.', { recommendedScope: 'media', apiRoutes: ['GET /api/media'] }),
  entry('actions.media.preview', 'media', 'Media Library', 'Controls', 'action', 'Preview Media Asset', 'Open image/video preview dialog in Media Library.', { dependencies: ['tabs.media'], recommendedScope: 'media' }),
  entry('actions.media.upload', 'media', 'Media Library', 'Controls', 'action', 'Upload Media Asset', 'Upload new images/videos (automatically visible to creator).', { dependencies: ['tabs.media'], apiRoutes: ['POST /api/media'] }),
  entry('actions.media.delete', 'media', 'Media Library', 'Controls', 'action', 'Delete Media Asset', 'Delete accessible media assets (blocked if used on outside-scope screens).', { dependencies: ['tabs.media'], recommendedScope: 'media', apiRoutes: ['DELETE /api/media/:id'] }),

  // Playlists
  entry('tabs.playlists', 'playlists', 'Playlists', 'Page View', 'tab', 'View Playlists Page', 'View permitted display sequence playlists and user-created playlists.', { recommendedScope: 'playlists', apiRoutes: ['GET /api/playlists'] }),
  entry('actions.playlists.create', 'playlists', 'Playlists', 'Controls', 'action', 'Create Playlist', 'Build new media+queue playlists (visible to creator).', { dependencies: ['tabs.playlists'], apiRoutes: ['POST /api/playlists'] }),
  entry('actions.playlists.edit', 'playlists', 'Playlists', 'Controls', 'action', 'Edit Playlist', 'Edit playlist items/durations (blocked if used by outside-scope campaigns/depts).', { dependencies: ['tabs.playlists'], recommendedScope: 'playlists', apiRoutes: ['PATCH /api/playlists/:id'] }),
  entry('actions.playlists.delete', 'playlists', 'Playlists', 'Controls', 'action', 'Delete Playlist', 'Delete a playlist (blocked if referenced outside scope).', { dependencies: ['tabs.playlists'], recommendedScope: 'playlists', apiRoutes: ['DELETE /api/playlists/:id'] }),
  entry('actions.playlists.setDefault', 'playlists', 'Playlists', 'Controls', 'action', 'Set Hospital Default Playlist', 'Mark a playlist as the hospital-wide default.', { hospitalWide: true, dependencies: ['actions.playlists.edit'], apiRoutes: ['PATCH /api/playlists/:id'] }),

  // Campaigns
  entry('tabs.campaigns', 'campaigns', 'Campaigns & Ads', 'Page View', 'tab', 'View Campaigns Page', 'Access Campaigns & Advertisements.', { recommendedScope: 'campaigns', apiRoutes: ['GET /api/campaigns'] }),
  entry('innerTabs.campaigns.active', 'campaigns', 'Campaigns & Ads', 'Inner Tabs', 'innerTab', 'Tab: Active Campaigns', 'View active campaigns tab.', { dependencies: ['tabs.campaigns'] }),
  entry('innerTabs.campaigns.scheduled', 'campaigns', 'Campaigns & Ads', 'Inner Tabs', 'innerTab', 'Tab: Scheduled Campaigns', 'View scheduled campaigns tab.', { dependencies: ['tabs.campaigns'] }),
  entry('innerTabs.campaigns.paused', 'campaigns', 'Campaigns & Ads', 'Inner Tabs', 'innerTab', 'Tab: Paused Campaigns', 'View paused/draft campaigns tab.', { dependencies: ['tabs.campaigns'] }),
  entry('innerTabs.campaigns.expired', 'campaigns', 'Campaigns & Ads', 'Inner Tabs', 'innerTab', 'Tab: Expired Campaigns', 'View completed/expired campaigns tab.', { dependencies: ['tabs.campaigns'] }),
  entry('actions.campaigns.create', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Create Campaign', 'Create a new advertising campaign.', { dependencies: ['innerTabs.campaigns.active'], apiRoutes: ['POST /api/campaigns'] }),
  entry('actions.campaigns.edit', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Edit Campaign', 'Modify an accessible campaign (blocked if targeting outside scope).', { dependencies: ['innerTabs.campaigns.active'], recommendedScope: 'campaigns', apiRoutes: ['PATCH /api/campaigns/:id'] }),
  entry('actions.campaigns.togglePause', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Start / Pause Campaign', 'Toggle campaign active/paused status (blocked if targeting outside scope).', { dependencies: ['innerTabs.campaigns.active'], recommendedScope: 'campaigns', apiRoutes: ['PATCH /api/campaigns/:id'] }),
  entry('actions.campaigns.duplicate', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Duplicate Campaign', 'Clone an existing campaign into a new draft.', { dependencies: ['innerTabs.campaigns.active', 'actions.campaigns.create'], apiRoutes: ['POST /api/campaigns'] }),
  entry('actions.campaigns.delete', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Delete Campaign', 'Delete a campaign (blocked if targeting outside scope).', { dependencies: ['innerTabs.campaigns.active'], recommendedScope: 'campaigns', apiRoutes: ['DELETE /api/campaigns/:id'] }),
  entry('actions.campaigns.globalBroadcast', 'campaigns', 'Campaigns & Ads', 'Global / Target Scopes', 'action', 'Instant Broadcast (All TVs)', 'Immediately override all connected hospital screens with an ad.', { hospitalWide: true, dependencies: ['innerTabs.campaigns.active'], apiRoutes: ['POST /api/campaigns/broadcast-global'] }),
  entry('actions.campaigns.targetAllTvs', 'campaigns', 'Campaigns & Ads', 'Global / Target Scopes', 'action', 'Target Scope: All TVs Globally', 'Allow creating/editing campaigns whose target is global (All TVs).', { hospitalWide: true, dependencies: ['innerTabs.campaigns.active'], apiRoutes: ['POST /api/campaigns', 'PATCH /api/campaigns/:id'] }),
  entry('actions.campaigns.targetDepartments', 'campaigns', 'Campaigns & Ads', 'Global / Target Scopes', 'action', 'Target Scope: Permitted Departments', 'Allow targeting campaigns to allowed departments.', { dependencies: ['innerTabs.campaigns.active'], recommendedScope: 'departments' }),
  entry('actions.campaigns.targetScreens', 'campaigns', 'Campaigns & Ads', 'Global / Target Scopes', 'action', 'Target Scope: Permitted Screens', 'Allow targeting campaigns to allowed screens.', { dependencies: ['innerTabs.campaigns.active'], recommendedScope: 'screens' }),
  entry('actions.campaigns.scheduleAndPriorityFields', 'campaigns', 'Campaigns & Ads', 'Campaign Actions', 'action', 'Edit Duration, Interval & Priority', 'Adjust display duration, interval timing, and campaign priority.', { dependencies: ['innerTabs.campaigns.active'] }),

  // Audit Logs
  entry('tabs.audit', 'audit', 'Audit Logs', 'Page View', 'tab', 'View Audit Logs Page', 'View scoped audit history matching accessible hospital entities.', { apiRoutes: ['GET /api/audit-logs'] }),
  entry('actions.audit.filterAndSearch', 'audit', 'Audit Logs', 'Controls', 'action', 'Filter & Search Audit Logs', 'Use category filter and search controls on Audit Logs.', { dependencies: ['tabs.audit'] }),

  // Settings (Security and Users & Roles are NEVER in registry — strictly SA-only)
  entry('tabs.settings', 'settings', 'Settings', 'Page View', 'tab', 'View Settings Page', 'Access non-security platform settings tabs.', { apiRoutes: ['GET /api/settings'] }),
  entry('innerTabs.settings.general', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: General', 'View general platform configuration tab.', { dependencies: ['tabs.settings'] }),
  entry('innerTabs.settings.hospital', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: Hospital Info', 'View hospital name, branch, and helpline settings tab.', { dependencies: ['tabs.settings'] }),
  entry('innerTabs.settings.tv', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: TV Policy', 'View TV behavior policy tab.', { dependencies: ['tabs.settings'] }),
  entry('innerTabs.settings.queue', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: Queue & Threshold', 'View queue sync and offline threshold tab.', { dependencies: ['tabs.settings'] }),
  entry('innerTabs.settings.network', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: Network', 'View backend server connectivity tab.', { dependencies: ['tabs.settings'] }),
  entry('innerTabs.settings.notifications', 'settings', 'Settings', 'Inner Tabs', 'innerTab', 'Tab: Notifications', 'View notification preferences tab.', { dependencies: ['tabs.settings'] }),
  entry('actions.settings.editGeneral', 'settings', 'Settings', 'Edit Controls', 'action', 'Edit General Settings', 'Save timezone/general configuration defaults.', { dependencies: ['innerTabs.settings.general'], apiRoutes: ['PUT /api/settings'] }),
  entry('actions.settings.editHospitalInfo', 'settings', 'Settings', 'Edit Controls', 'action', 'Edit Hospital Name, Branch & Helpline', 'Modify hospital branding and helpline shown on ALL TVs.', { hospitalWide: true, dependencies: ['innerTabs.settings.hospital'], apiRoutes: ['PUT /api/settings'] }),
  entry('actions.settings.editTvPolicy', 'settings', 'Settings', 'Edit Controls', 'action', 'Edit Hospital-Wide TV Policy', 'Change global default ad duration, kiosk lock, or nightly restart policy.', { hospitalWide: true, dependencies: ['innerTabs.settings.tv'], apiRoutes: ['PUT /api/settings'] }),
  entry('actions.settings.editQueueThreshold', 'settings', 'Settings', 'Edit Controls', 'action', 'Edit Queue Heartbeat & Threshold', 'Modify default heartbeat interval and offline stale threshold.', { hospitalWide: true, dependencies: ['innerTabs.settings.queue'], apiRoutes: ['PUT /api/settings'] }),
  entry('actions.settings.applyStaleThresholdToAll', 'settings', 'Settings', 'Edit Controls', 'action', 'Apply Stale Threshold to ALL TVs', 'Overwrite stale threshold seconds across every TV in the hospital.', { hospitalWide: true, dependencies: ['innerTabs.settings.queue', 'actions.settings.editQueueThreshold'], apiRoutes: ['POST /api/settings/apply-stale-threshold'] }),
  entry('actions.settings.testConnection', 'settings', 'Settings', 'Edit Controls', 'action', 'Test Backend Server Connection', 'Run live latency/connectivity check from the Network tab.', { dependencies: ['innerTabs.settings.network'], apiRoutes: ['GET /api/health'] }),
  entry('actions.settings.editNotifications', 'settings', 'Settings', 'Edit Controls', 'action', 'Edit Emergency Sound Preferences', 'Toggle global alert sound notifications across the hospital.', { hospitalWide: true, dependencies: ['innerTabs.settings.notifications'], apiRoutes: ['PUT /api/settings'] }),
];

export const PERMISSION_KEY_SET = new Set(PERMISSION_REGISTRY.map((r) => r.key));
export const PERMISSION_MAP = new Map(PERMISSION_REGISTRY.map((r) => [r.key, r]));

/**
 * Resolves cascading dependency logic when applying or verifying permissions:
 * - If turning ON key X, turns ON its dependencies recursively.
 * - Ticking a page that has inner tabs, when none is on, also ticks the first inner tab.
 * - Ticking only the Dashboard page also ticks "View KPI Stat Blocks".
 * - If turning OFF key X, turns OFF any keys that depend on X recursively.
 * - If all inner tabs of a page are off, the page tab turns off.
 */
export function applyPermissionToggleWithDependencies(
  perms: UserPermissions,
  key: string,
  enabled: boolean
): UserPermissions {
  let next = setPermValue(perms, key, enabled);
  if (enabled) {
    const queue = [...(PERMISSION_MAP.get(key)?.dependencies || [])];
    const visited = new Set<string>([key]);
    while (queue.length > 0) {
      const depKey = queue.shift()!;
      if (visited.has(depKey)) continue;
      visited.add(depKey);
      next = setPermValue(next, depKey, true);
      for (const parentDep of PERMISSION_MAP.get(depKey)?.dependencies || []) {
        queue.push(parentDep);
      }
    }

    // Page-level essentials when enabling a page
    if (key === 'tabs.floorOverview') {
      const f = next.innerTabs.floorOverview;
      if (!f.overview && !f.manageFloors && !f.editDepartments) {
        next = setPermValue(next, 'innerTabs.floorOverview.overview', true);
      }
    } else if (key === 'tabs.campaigns') {
      const c = next.innerTabs.campaigns;
      if (!c.active && !c.scheduled && !c.paused && !c.expired) {
        next = setPermValue(next, 'innerTabs.campaigns.active', true);
      }
    } else if (key === 'tabs.settings') {
      const s = next.innerTabs.settings;
      if (!s.general && !s.hospital && !s.tv && !s.queue && !s.network && !s.notifications) {
        next = setPermValue(next, 'innerTabs.settings.general', true);
      }
    } else if (key === 'tabs.dashboard') {
      if (!next.actions.dashboard.viewKpis) {
        next = setPermValue(next, 'actions.dashboard.viewKpis', true);
      }
    }
  } else {
    let changed = true;
    while (changed) {
      changed = false;
      for (const entryItem of PERMISSION_REGISTRY) {
        if (getPermValue(next, entryItem.key)) {
          const broken = entryItem.dependencies.some((d) => !getPermValue(next, d));
          if (broken) {
            next = setPermValue(next, entryItem.key, false);
            changed = true;
          }
        }
      }

      // Untick page tab if all inner tabs or widgets were unticked
      if (next.tabs.floorOverview) {
        const f = next.innerTabs.floorOverview;
        if (!f.overview && !f.manageFloors && !f.editDepartments) {
          next = setPermValue(next, 'tabs.floorOverview', false);
          changed = true;
        }
      }
      if (next.tabs.campaigns) {
        const c = next.innerTabs.campaigns;
        if (!c.active && !c.scheduled && !c.paused && !c.expired) {
          next = setPermValue(next, 'tabs.campaigns', false);
          changed = true;
        }
      }
      if (next.tabs.settings) {
        const s = next.innerTabs.settings;
        if (!s.general && !s.hospital && !s.tv && !s.queue && !s.network && !s.notifications) {
          next = setPermValue(next, 'tabs.settings', false);
          changed = true;
        }
      }
      if (next.tabs.dashboard) {
        const anyDashAction = Object.values(next.actions.dashboard).some(Boolean);
        if (!anyDashAction) {
          next = setPermValue(next, 'tabs.dashboard', false);
          changed = true;
        }
      }
    }
  }
  return next;
}

/**
 * Enforces canonical dependency integrity across a complete UserPermissions object.
 * Used on user create, user update, and database backfill migrations.
 */
export function enforcePermissionDependencies(perms: UserPermissions): UserPermissions {
  let next = normalizePermissions(perms);

  // 1. Cascade dependencies for all enabled keys
  for (const entryItem of PERMISSION_REGISTRY) {
    if (getPermValue(next, entryItem.key)) {
      const queue = [...entryItem.dependencies];
      const visited = new Set<string>([entryItem.key]);
      while (queue.length > 0) {
        const depKey = queue.shift()!;
        if (visited.has(depKey)) continue;
        visited.add(depKey);
        next = setPermValue(next, depKey, true);
        for (const parentDep of PERMISSION_MAP.get(depKey)?.dependencies || []) {
          queue.push(parentDep);
        }
      }
    }
  }

  // 2. Page essentials
  if (next.tabs.floorOverview) {
    const f = next.innerTabs.floorOverview;
    if (!f.overview && !f.manageFloors && !f.editDepartments) {
      next.innerTabs.floorOverview.overview = true;
    }
  }
  if (next.tabs.campaigns) {
    const c = next.innerTabs.campaigns;
    if (!c.active && !c.scheduled && !c.paused && !c.expired) {
      next.innerTabs.campaigns.active = true;
    }
  }
  if (next.tabs.settings) {
    const s = next.innerTabs.settings;
    if (!s.general && !s.hospital && !s.tv && !s.queue && !s.network && !s.notifications) {
      next.innerTabs.settings.general = true;
    }
  }
  if (next.tabs.dashboard) {
    const anyDash = Object.values(next.actions.dashboard).some(Boolean);
    if (!anyDash || !next.actions.dashboard.viewKpis) {
      next.actions.dashboard.viewKpis = true;
    }
  }

  // 3. Untick broken dependants
  let changed = true;
  while (changed) {
    changed = false;
    for (const entryItem of PERMISSION_REGISTRY) {
      if (getPermValue(next, entryItem.key)) {
        const broken = entryItem.dependencies.some((d) => !getPermValue(next, d));
        if (broken) {
          next = setPermValue(next, entryItem.key, false);
          changed = true;
        }
      }
    }
    if (next.tabs.floorOverview && !next.innerTabs.floorOverview.overview && !next.innerTabs.floorOverview.manageFloors && !next.innerTabs.floorOverview.editDepartments) {
      next.tabs.floorOverview = false;
      changed = true;
    }
    if (next.tabs.campaigns && !next.innerTabs.campaigns.active && !next.innerTabs.campaigns.scheduled && !next.innerTabs.campaigns.paused && !next.innerTabs.campaigns.expired) {
      next.tabs.campaigns = false;
      changed = true;
    }
    if (next.tabs.settings && !next.innerTabs.settings.general && !next.innerTabs.settings.hospital && !next.innerTabs.settings.tv && !next.innerTabs.settings.queue && !next.innerTabs.settings.network && !next.innerTabs.settings.notifications) {
      next.tabs.settings = false;
      changed = true;
    }
    if (next.tabs.dashboard && !Object.values(next.actions.dashboard).some(Boolean)) {
      next.tabs.dashboard = false;
      changed = true;
    }
  }

  return next;
}

function buildTemplate(keys: string[]): UserPermissions {
  let perms = createDefaultDenyPermissions();
  for (const key of keys) {
    perms = applyPermissionToggleWithDependencies(perms, key, true);
  }
  // Templates NEVER grant item scopes; SA chooses departments/items explicitly
  return perms;
}

export const PERMISSION_TEMPLATES: PermissionTemplateEntry[] = [
  {
    id: 'reception',
    name: 'Reception',
    description: 'View Departments, edit visiting time, and create/edit/end doctor leave. No department add/info/delete.',
    permissions: buildTemplate([
      'tabs.departments',
      'actions.departments.viewDetail',
      'actions.departments.editVisitingHours',
      'actions.departments.createEditLeave',
      'actions.departments.endLeave',
    ]),
  },
  {
    id: 'reception_monitoring',
    name: 'Reception + Monitoring',
    description: 'All Reception permissions plus viewing Live Feeds and the Emergency Alerts page.',
    permissions: buildTemplate([
      'tabs.departments',
      'actions.departments.viewDetail',
      'actions.departments.editVisitingHours',
      'actions.departments.createEditLeave',
      'actions.departments.endLeave',
      'tabs.liveFeeds',
      'actions.liveFeeds.refresh',
      'actions.liveFeeds.fullscreenPreview',
      'tabs.emergency',
      'actions.emergency.viewHistory',
    ]),
  },
  {
    id: 'tv_technician',
    name: 'TV Technician',
    description: 'View Screens, Live Feeds & Reconciliation; run sync, reload queue, restart player, and snapshot.',
    permissions: buildTemplate([
      'tabs.screens',
      'actions.screens.toggleViewMode',
      'actions.screens.viewDetail',
      'actions.screens.cmdSync',
      'actions.screens.cmdReloadQueue',
      'actions.screens.cmdRestartPlayer',
      'actions.screens.cmdSnapshot',
      'actions.screens.viewCommandHistory',
      'tabs.liveFeeds',
      'actions.liveFeeds.refresh',
      'actions.liveFeeds.captureSnapshot',
      'actions.liveFeeds.fullscreenPreview',
      'actions.liveFeeds.openScreenDetail',
      'tabs.reconciliation',
      'actions.reconciliation.checkTelemetry',
      'actions.reconciliation.syncSingleScreen',
    ]),
  },
  {
    id: 'content_manager',
    name: 'Content Manager',
    description: 'View, create, and edit media, playlists, and campaigns. No delete and no hospital-wide actions.',
    permissions: buildTemplate([
      'tabs.media',
      'actions.media.preview',
      'actions.media.upload',
      'tabs.playlists',
      'actions.playlists.create',
      'actions.playlists.edit',
      'tabs.campaigns',
      'innerTabs.campaigns.active',
      'innerTabs.campaigns.scheduled',
      'innerTabs.campaigns.paused',
      'innerTabs.campaigns.expired',
      'actions.campaigns.create',
      'actions.campaigns.edit',
      'actions.campaigns.togglePause',
      'actions.campaigns.duplicate',
      'actions.campaigns.targetDepartments',
      'actions.campaigns.targetScreens',
      'actions.campaigns.scheduleAndPriorityFields',
    ]),
  },
  {
    id: 'view_only',
    name: 'View Only',
    description: 'Read-only visibility across hospital pages and inner tabs with zero modifications.',
    permissions: buildTemplate([
      'tabs.dashboard',
      'actions.dashboard.viewKpis',
      'actions.dashboard.liveSystemStatusPanel',
      'actions.dashboard.viewScreenOverview',
      'tabs.floorOverview',
      'innerTabs.floorOverview.overview',
      'tabs.emergency',
      'actions.emergency.viewHistory',
      'tabs.screens',
      'actions.screens.toggleViewMode',
      'actions.screens.viewDetail',
      'actions.screens.viewCommandHistory',
      'tabs.liveFeeds',
      'actions.liveFeeds.fullscreenPreview',
      'tabs.reconciliation',
      'actions.reconciliation.checkTelemetry',
      'tabs.departments',
      'actions.departments.viewDetail',
      'tabs.media',
      'actions.media.preview',
      'tabs.playlists',
      'tabs.campaigns',
      'innerTabs.campaigns.active',
      'innerTabs.campaigns.scheduled',
      'innerTabs.campaigns.paused',
      'innerTabs.campaigns.expired',
      'tabs.audit',
      'actions.audit.filterAndSearch',
      'tabs.settings',
      'innerTabs.settings.general',
      'innerTabs.settings.hospital',
      'innerTabs.settings.tv',
      'innerTabs.settings.queue',
      'innerTabs.settings.network',
      'innerTabs.settings.notifications',
    ]),
  },
];

export function createSuperAdminPrincipal(email: string): AuthPrincipal {
  return {
    userId: 'SUPER_ADMIN',
    email,
    name: 'Super Admin',
    role: 'super_admin',
    isSuperAdmin: true,
    canChangeOwnPassword: true,
    permissions: createFullPermissions(),
  };
}

export function getScopeMode(scope: ResourceScope | undefined): ResourceScopeMode {
  if (!scope) return 'none';
  if (scope.mode) return scope.mode;
  if (scope.all) return 'all';
  if (scope.ids && scope.ids.length > 0) return 'selected';
  return 'none';
}

export function hasDepartmentAccess(principal: AuthPrincipal, departmentId?: string | null): boolean {
  if (principal.isSuperAdmin) return true;
  if (!departmentId) return false;
  const sc = principal.permissions.scopes.departments;
  const mode = getScopeMode(sc);
  if (mode === 'all') return true;
  if (mode === 'selected') return sc.ids.includes(departmentId);
  return false;
}

export function hasScreenAccess(
  principal: AuthPrincipal,
  screen?: Pick<Screen, 'id' | 'departmentId'> | null,
  screenIdFallback?: string
): boolean {
  if (principal.isSuperAdmin) return true;
  const id = screen?.id || screenIdFallback;
  if (!id) return false;
  const sc = principal.permissions.scopes.screens;
  const mode = getScopeMode(sc);
  if (mode === 'all') return true;
  if (mode === 'allowed_departments') {
    return screen?.departmentId ? hasDepartmentAccess(principal, screen.departmentId) : false;
  }
  if (mode === 'selected') return sc.ids.includes(id);
  return false;
}

export function hasMediaAccess(principal: AuthPrincipal, item?: Pick<MediaItem, 'id' | 'createdBy'> | null): boolean {
  if (principal.isSuperAdmin) return true;
  if (!item) return false;
  if (item.createdBy && item.createdBy === principal.userId) return true;
  const sc = principal.permissions.scopes.media;
  const mode = getScopeMode(sc);
  if (mode === 'all') return true;
  if (mode === 'selected') return sc.ids.includes(item.id);
  return false;
}

export function hasPlaylistAccess(principal: AuthPrincipal, pl?: Pick<Playlist, 'id' | 'createdBy'> | null): boolean {
  if (principal.isSuperAdmin) return true;
  if (!pl) return false;
  if (pl.createdBy && pl.createdBy === principal.userId) return true;
  const sc = principal.permissions.scopes.playlists;
  const mode = getScopeMode(sc);
  if (mode === 'all') return true;
  if (mode === 'selected') return sc.ids.includes(pl.id);
  return false;
}

export function hasCampaignAccess(principal: AuthPrincipal, camp?: Pick<Campaign, 'id' | 'createdBy'> | null): boolean {
  if (principal.isSuperAdmin) return true;
  if (!camp) return false;
  if (camp.createdBy && camp.createdBy === principal.userId) return true;
  const sc = principal.permissions.scopes.campaigns;
  const mode = getScopeMode(sc);
  if (mode === 'all') return true;
  if (mode === 'selected') return sc.ids.includes(camp.id);
  return false;
}

export function hasScopeAccess(
  principal: AuthPrincipal,
  resource: keyof UserPermissions['scopes'],
  id?: string | null
): boolean {
  if (principal.isSuperAdmin) return true;
  if (!id) return false;
  const scope = principal.permissions.scopes[resource];
  const mode = getScopeMode(scope);
  if (mode === 'all') return true;
  if (mode === 'selected') return scope.ids.includes(id);
  return false;
}

export function canViewFloors(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(
    t.floorOverview ||
      t.departments ||
      t.screens ||
      p.permissions.actions.header.pairNewTvBtn ||
      p.permissions.actions.dashboard.pairNewTvBtn
  );
}

export function hasFloorManagementPerm(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const fl = p.permissions.actions.floors;
  return Boolean(
    p.permissions.innerTabs.floorOverview.manageFloors ||
      fl.create ||
      fl.rename ||
      fl.reorder ||
      fl.delete
  );
}

export function canViewDepartments(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(
    t.departments ||
      t.screens ||
      t.liveFeeds ||
      t.reconciliation ||
      t.dashboard ||
      t.campaigns ||
      p.permissions.actions.header.pairNewTvBtn ||
      (t.floorOverview && (p.permissions.innerTabs.floorOverview.overview || p.permissions.innerTabs.floorOverview.editDepartments)) ||
      (t.emergency && p.permissions.actions.emergency.broadcastScoped)
  );
}

export function canViewScreens(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(
    t.screens ||
      t.liveFeeds ||
      t.reconciliation ||
      t.dashboard ||
      t.campaigns ||
      p.permissions.actions.header.tvStatusBadge ||
      (t.floorOverview && p.permissions.innerTabs.floorOverview.overview) ||
      (t.emergency && p.permissions.actions.emergency.broadcastScoped)
  );
}

export function canViewMedia(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(
    t.media ||
      t.playlists ||
      t.campaigns ||
      p.permissions.actions.header.broadcastAllTvsBtn ||
      (t.dashboard && (p.permissions.actions.dashboard.broadcastWidget || p.permissions.actions.dashboard.oneClickBroadcastBtn))
  );
}

export function canViewPlaylists(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(t.playlists || t.campaigns || t.departments);
}

export function canViewCampaigns(p: AuthPrincipal): boolean {
  if (p.isSuperAdmin) return true;
  const t = p.permissions.tabs;
  return Boolean(t.campaigns || t.dashboard || t.screens);
}

export function filterFloorsForUser(p: AuthPrincipal, floors: Floor[], visibleDepartments: Department[]): Floor[] {
  if (p.isSuperAdmin || hasFloorManagementPerm(p)) return floors;
  const allowedFloorIds = new Set(
    visibleDepartments.map((d) => d.floorId).filter((fid): fid is string => Boolean(fid))
  );
  return floors.filter((fl) => allowedFloorIds.has(fl.id));
}

export function filterDepartmentsForUser(p: AuthPrincipal, list: Department[]): Department[] {
  if (p.isSuperAdmin) return list;
  return list.filter((d) => hasDepartmentAccess(p, d.id));
}

export function filterScreensForUser(p: AuthPrincipal, list: Screen[]): Screen[] {
  if (p.isSuperAdmin) return list;
  return list.filter((s) => hasScreenAccess(p, s));
}

export function filterMediaForUser(p: AuthPrincipal, list: MediaItem[]): MediaItem[] {
  if (p.isSuperAdmin) return list;
  return list.filter((m) => hasMediaAccess(p, m));
}

export function filterPlaylistsForUser(p: AuthPrincipal, list: Playlist[]): Playlist[] {
  if (p.isSuperAdmin) return list;
  return list.filter((pl) => hasPlaylistAccess(p, pl));
}

export function filterCampaignsForUser(p: AuthPrincipal, list: Campaign[]): Campaign[] {
  if (p.isSuperAdmin) return list;
  return list.filter((c) => hasCampaignAccess(p, c));
}

export function canAccessScreenSocketTelemetry(
  p: AuthPrincipal,
  screenOrId?: Pick<Screen, 'id' | 'departmentId'> | string | null,
  screenIdOrDeptId?: string
): boolean {
  if (p.isSuperAdmin) return true;
  if (!canViewScreens(p)) return false;
  if (typeof screenOrId === 'string') {
    return hasScreenAccess(
      p,
      screenIdOrDeptId ? { id: screenOrId, departmentId: screenIdOrDeptId } : null,
      screenOrId
    );
  }
  return hasScreenAccess(p, screenOrId, screenIdOrDeptId);
}

// ─── Shared-Impact & Emergency Scope Checks ───────────────────────────────────

export function isCampaignHospitalWide(campaign: Pick<Campaign, 'type' | 'targetIds'>): boolean {
  return (
    campaign.type === 'global' ||
    (Array.isArray(campaign.targetIds) && campaign.targetIds.some((t) => t.toLowerCase() === 'all'))
  );
}

/**
 * Returns null if the user is allowed to modify/delete this campaign without touching screens
 * or departments outside their access, or a clear reason string if blocked.
 */
export function findCampaignOutOfScopeReason(
  p: AuthPrincipal,
  campaign: Pick<Campaign, 'type' | 'targetIds'>,
  allScreens: Screen[],
  requireGlobalPerm = false
): string | null {
  if (p.isSuperAdmin) return null;

  if (isCampaignHospitalWide(campaign)) {
    if (!requireGlobalPerm || !p.permissions.actions.campaigns.targetAllTvs) {
      return 'This campaign targets ALL TVs hospital-wide, which is outside your permitted scope.';
    }
    return null;
  }

  const targets = campaign.targetIds || [];
  if (campaign.type === 'department') {
    const forbiddenDept = targets.find((did) => !hasDepartmentAccess(p, did));
    if (forbiddenDept) {
      return 'This campaign targets departments outside your access.';
    }
    return null;
  }

  if (campaign.type === 'screen') {
    const forbiddenScreen = targets.find((sid) => {
      const scr = allScreens.find((s) => s.id === sid) || null;
      return !hasScreenAccess(p, scr, sid);
    });
    if (forbiddenScreen) {
      return 'This campaign targets screens outside your access.';
    }
  }
  return null;
}

/**
 * Checks if modifying or deleting a playlist affects any department or campaign outside user's scope.
 */
export function findPlaylistOutOfScopeReason(
  p: AuthPrincipal,
  playlistId: string,
  allDepartments: Department[],
  allCampaigns: Campaign[],
  allScreens: Screen[]
): string | null {
  if (p.isSuperAdmin) return null;

  const outDept = allDepartments.find(
    (d) => d.defaultPlaylistId === playlistId && !hasDepartmentAccess(p, d.id)
  );
  if (outDept) {
    return `Playlist is assigned to an outside-scope department (${outDept.name}).`;
  }

  for (const camp of allCampaigns) {
    if (camp.playlistId === playlistId) {
      const reason = findCampaignOutOfScopeReason(p, camp, allScreens, false);
      if (reason) {
        return `Playlist is shared with campaign "${camp.name}" affecting screens outside your access.`;
      }
    }
  }
  return null;
}

/**
 * Checks if deleting a media item affects any playlist or campaign used outside user's scope.
 */
export function findMediaOutOfScopeReason(
  p: AuthPrincipal,
  mediaId: string,
  allPlaylists: Playlist[],
  allDepartments: Department[],
  allCampaigns: Campaign[],
  allScreens: Screen[]
): string | null {
  if (p.isSuperAdmin) return null;

  for (const pl of allPlaylists) {
    if (pl.items?.some((it) => it.mediaId === mediaId)) {
      if (!hasPlaylistAccess(p, pl)) {
        return `Media asset is used in playlist "${pl.name}" outside your access.`;
      }
      const plReason = findPlaylistOutOfScopeReason(p, pl.id, allDepartments, allCampaigns, allScreens);
      if (plReason) {
        return `Media asset is used in shared playlist "${pl.name}" affecting outside screens.`;
      }
    }
  }

  for (const camp of allCampaigns) {
    if (camp.mediaId === mediaId) {
      const reason = findCampaignOutOfScopeReason(p, camp, allScreens, false);
      if (reason) {
        return `Media asset is used by campaign "${camp.name}" affecting screens outside your access.`;
      }
    }
  }
  return null;
}

export function isEmergencyVisibleToUser(
  p: AuthPrincipal,
  announcement: EmergencyAnnouncement,
  allScreens: Screen[]
): boolean {
  if (p.isSuperAdmin) return true;
  if (
    p.permissions.actions.emergency.broadcastAllTvs ||
    p.permissions.actions.emergency.dismissAll
  ) {
    return true;
  }
  if (announcement.targetType === 'ALL' || announcement.targetIds?.some((t) => String(t).toUpperCase() === 'ALL')) {
    // Active global emergency affects the user's TVs too, so allow viewing status on banner
    return true;
  }
  if (announcement.targetType === 'DEPARTMENT') {
    return (announcement.targetIds || []).some((did) => hasDepartmentAccess(p, did));
  }
  if (announcement.targetType === 'SCREEN') {
    return (announcement.targetIds || []).some((sid) => {
      const scr = allScreens.find((s) => s.id === sid) || null;
      return hasScreenAccess(p, scr, sid);
    });
  }
  return false;
}

export function canDismissEmergencyAnnouncement(
  p: AuthPrincipal,
  announcement: EmergencyAnnouncement,
  allScreens: Screen[]
): { allowed: boolean; reason?: string } {
  if (p.isSuperAdmin) return { allowed: true };

  const isGlobal =
    announcement.targetType === 'ALL' ||
    (Array.isArray(announcement.targetIds) && announcement.targetIds.some((t) => t.toUpperCase() === 'ALL'));

  if (isGlobal) {
    if (!p.permissions.actions.emergency.dismissAll) {
      return {
        allowed: false,
        reason: 'Hospital-wide active emergency can only be dismissed by a user with "Dismiss Hospital-Wide Emergency".',
      };
    }
    return { allowed: true };
  }

  const targets = announcement.targetIds || [];
  let touchesOutside = false;
  if (announcement.targetType === 'DEPARTMENT') {
    touchesOutside = targets.some((did) => !hasDepartmentAccess(p, did));
  } else if (announcement.targetType === 'SCREEN') {
    touchesOutside = targets.some((sid) => {
      const scr = allScreens.find((s) => s.id === sid) || null;
      return !hasScreenAccess(p, scr, sid);
    });
  }

  if (touchesOutside) {
    if (!p.permissions.actions.emergency.dismissAll) {
      return {
        allowed: false,
        reason: 'This emergency covers screens/departments outside your access. Dismissing requires "Dismiss Hospital-Wide Emergency".',
      };
    }
    return { allowed: true };
  }

  if (p.permissions.actions.emergency.dismissScoped || p.permissions.actions.emergency.dismissAll) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'You do not have permission to dismiss active emergencies.',
  };
}

export function canControlEmergencyVoice(
  p: AuthPrincipal,
  announcement: EmergencyAnnouncement,
  allScreens: Screen[]
): { allowed: boolean; reason?: string } {
  if (p.isSuperAdmin) return { allowed: true };

  if (!p.permissions.actions.emergency.speakStopVoice) {
    return {
      allowed: false,
      reason: 'You do not have permission to control emergency voice (speak/stop/resume/repeat).',
    };
  }

  const isGlobal =
    announcement.targetType === 'ALL' ||
    (Array.isArray(announcement.targetIds) && announcement.targetIds.some((t) => t.toUpperCase() === 'ALL'));

  if (isGlobal) {
    if (!p.permissions.actions.emergency.broadcastAllTvs && !p.permissions.actions.emergency.dismissAll) {
      return {
        allowed: false,
        reason: 'Controlling voice on a hospital-wide emergency requires "Broadcast Emergency to ALL TVs" or "Dismiss Hospital-Wide Emergency".',
      };
    }
    return { allowed: true };
  }

  const targets = announcement.targetIds || [];
  let touchesOutside = false;
  if (announcement.targetType === 'DEPARTMENT') {
    touchesOutside = targets.some((did) => !hasDepartmentAccess(p, did));
  } else if (announcement.targetType === 'SCREEN') {
    touchesOutside = targets.some((sid) => {
      const scr = allScreens.find((s) => s.id === sid) || null;
      return !hasScreenAccess(p, scr, sid);
    });
  }

  if (touchesOutside) {
    if (!p.permissions.actions.emergency.broadcastAllTvs && !p.permissions.actions.emergency.dismissAll) {
      return {
        allowed: false,
        reason: 'This emergency targets screens/departments outside your data scope. Voice control requires hospital-wide emergency permission.',
      };
    }
  }

  return { allowed: true };
}

export function filterAuditLogsForUser(
  p: AuthPrincipal,
  logs: AuditLog[],
  allDepts: Department[],
  allScreens: Screen[],
  allMedia: MediaItem[],
  allPlaylists: Playlist[],
  allCampaigns: Campaign[],
  allFloors: Floor[] = [],
  allEmergencies: EmergencyAnnouncement[] = []
): AuditLog[] {
  if (p.isSuperAdmin) return logs;

  const visibleDepts = filterDepartmentsForUser(p, allDepts);
  const deptSet = new Set(visibleDepts.map((d) => d.id));
  const screenSet = new Set(filterScreensForUser(p, allScreens).map((s) => s.id));
  const mediaSet = new Set(filterMediaForUser(p, allMedia).map((m) => m.id));
  const playlistSet = new Set(filterPlaylistsForUser(p, allPlaylists).map((pl) => pl.id));
  const campaignSet = new Set(filterCampaignsForUser(p, allCampaigns).map((c) => c.id));
  const floorSet = new Set(filterFloorsForUser(p, allFloors, visibleDepts).map((f) => f.id));
  const emergencyMap = new Map(allEmergencies.map((e) => [e.id, e]));

  const hasExactIdToken = (text: string | undefined, id: string): boolean => {
    if (!text) return false;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`).test(text);
  };

  return logs.filter((log) => {
    const ent = (log.entity || '').toLowerCase();
    // Never leak SA User management, Auth, or SA Security logs to sub-users
    if (ent === 'user' || ent === 'users' || ent === 'security' || ent === 'credentials') {
      return false;
    }
    if (ent === 'department') return deptSet.has(log.entityId);
    if (ent === 'screen' || ent === 'command') {
      return (
        screenSet.has(log.entityId) ||
        [...screenSet].some((sid) => hasExactIdToken(log.details, sid))
      );
    }
    if (ent === 'media') return mediaSet.has(log.entityId);
    if (ent === 'playlist') return playlistSet.has(log.entityId);
    if (ent === 'campaign') return campaignSet.has(log.entityId);
    if (ent === 'floor') {
      return hasFloorManagementPerm(p) || floorSet.has(log.entityId);
    }
    if (ent === 'settings') return p.permissions.tabs.settings;
    if (ent === 'emergency') {
      if (!p.permissions.tabs.emergency) return false;
      const ann = emergencyMap.get(log.entityId);
      if (ann) return isEmergencyVisibleToUser(p, ann, allScreens);
      return Boolean(p.permissions.actions.emergency.broadcastAllTvs || p.permissions.actions.emergency.dismissAll);
    }
    return false;
  });
}

export function summarizePermissionsDiff(before: UserPermissions, after: UserPermissions): string {
  const added: string[] = [];
  const removed: string[] = [];
  for (const reg of PERMISSION_REGISTRY) {
    const b = getPermValue(before, reg.key);
    const a = getPermValue(after, reg.key);
    if (!b && a) added.push(reg.label);
    if (b && !a) removed.push(reg.label);
  }
  const scopeChanges: string[] = [];
  const scopeKeys = ['departments', 'screens', 'media', 'playlists', 'campaigns'] as const;
  for (const sk of scopeKeys) {
    const bMode = getScopeMode(before.scopes[sk]);
    const aMode = getScopeMode(after.scopes[sk]);
    const bIds = (before.scopes[sk]?.ids || []).join(',');
    const aIds = (after.scopes[sk]?.ids || []).join(',');
    if (bMode !== aMode || bIds !== aIds) {
      scopeChanges.push(`${sk}:${bMode}(${before.scopes[sk]?.ids?.length || 0})->${aMode}(${after.scopes[sk]?.ids?.length || 0})`);
    }
  }
  const parts: string[] = [];
  if (added.length > 0) parts.push(`+Granted (${added.length}): ${added.slice(0, 6).join(', ')}${added.length > 6 ? '...' : ''}`);
  if (removed.length > 0) parts.push(`-Revoked (${removed.length}): ${removed.slice(0, 6).join(', ')}${removed.length > 6 ? '...' : ''}`);
  if (scopeChanges.length > 0) parts.push(`Scopes: ${scopeChanges.join('; ')}`);
  return parts.length > 0 ? parts.join(' | ') : 'No permission diff';
}
