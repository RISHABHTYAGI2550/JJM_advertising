import {
  AuthUser,
  PermissionRegistryEntry,
  ResourceScope,
  ResourceScopeMode,
  UserPermissions,
} from '../types';
import { AdminPageId } from './adminRoutes';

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

export function getScopeMode(scope: ResourceScope | undefined): ResourceScopeMode {
  if (!scope) return 'none';
  if (scope.mode) return scope.mode;
  if (scope.all) return 'all';
  if (scope.ids && scope.ids.length > 0) return 'selected';
  return 'none';
}

export function hasScopeAccess(
  user: AuthUser | null,
  resource: keyof UserPermissions['scopes'],
  id?: string | null
): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  if (!id) return false;
  const scope = user.permissions.scopes[resource];
  const mode = getScopeMode(scope);
  if (mode === 'all') return true;
  if (mode === 'selected') return scope.ids.includes(id);
  return false;
}

const PAGE_TAB_KEY_MAP: Partial<Record<AdminPageId, keyof UserPermissions['tabs']>> = {
  dashboard: 'dashboard',
  'floor-overview': 'floorOverview',
  emergency: 'emergency',
  screens: 'screens',
  'live-feeds': 'liveFeeds',
  reconciliation: 'reconciliation',
  departments: 'departments',
  media: 'media',
  playlists: 'playlists',
  campaigns: 'campaigns',
  audit: 'audit',
  settings: 'settings',
};

export function canAccessPage(user: AuthUser | null, page: AdminPageId): boolean {
  if (!user) return false;
  if (page === 'users') return Boolean(user.isSuperAdmin);
  if (user.isSuperAdmin) return true;
  const key = PAGE_TAB_KEY_MAP[page];
  if (!key || !user.permissions.tabs[key]) return false;

  if (page === 'floor-overview') {
    const f = user.permissions.innerTabs.floorOverview;
    return f.overview || f.manageFloors || f.editDepartments;
  }
  if (page === 'campaigns') {
    const c = user.permissions.innerTabs.campaigns;
    return c.active || c.scheduled || c.paused || c.expired;
  }
  if (page === 'settings') {
    const s = user.permissions.innerTabs.settings;
    return s.general || s.hospital || s.tv || s.queue || s.network || s.notifications;
  }
  return true;
}

export function getAllowedInnerTabs(user: AuthUser | null, page: AdminPageId): string[] {
  if (!user) return [];
  if (page === 'floor-overview') {
    if (user.isSuperAdmin) return ['overview', 'floors', 'departments'];
    const f = user.permissions.innerTabs.floorOverview;
    const list: string[] = [];
    if (f.overview) list.push('overview');
    if (f.manageFloors) list.push('floors');
    if (f.editDepartments) list.push('departments');
    return list;
  }
  if (page === 'campaigns') {
    if (user.isSuperAdmin) return ['active', 'scheduled', 'paused', 'expired'];
    const c = user.permissions.innerTabs.campaigns;
    const list: string[] = [];
    if (c.active) list.push('active');
    if (c.scheduled) list.push('scheduled');
    if (c.paused) list.push('paused');
    if (c.expired) list.push('expired');
    return list;
  }
  if (page === 'settings') {
    if (user.isSuperAdmin) {
      return ['general', 'hospital', 'tv', 'queue', 'network', 'notifications', 'security'];
    }
    const s = user.permissions.innerTabs.settings;
    const list: string[] = [];
    if (s.general) list.push('general');
    if (s.hospital) list.push('hospital');
    if (s.tv) list.push('tv');
    if (s.queue) list.push('queue');
    if (s.network) list.push('network');
    if (s.notifications) list.push('notifications');
    return list;
  }
  return [];
}

export function getFirstAllowedRoute(
  user: AuthUser | null
): { page: AdminPageId; subTab: string | null; path: string } | null {
  if (!user) return null;
  const order: AdminPageId[] = [
    'dashboard',
    'floor-overview',
    'emergency',
    'screens',
    'live-feeds',
    'reconciliation',
    'departments',
    'media',
    'playlists',
    'campaigns',
    'audit',
    'settings',
    'users',
  ];
  for (const page of order) {
    if (canAccessPage(user, page)) {
      const inner = getAllowedInnerTabs(user, page);
      const subTab = inner.length > 0 ? inner[0] : null;
      return {
        page,
        subTab,
        path: subTab ? `/${page}/${subTab}` : `/${page}`,
      };
    }
  }
  return null;
}

export function getPermPath(perms: UserPermissions, path: string): boolean {
  const parts = path.split('.');
  let cur: any = perms;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return false;
    cur = cur[part];
  }
  return cur === true;
}

export function setPermPath(perms: UserPermissions, path: string, value: boolean): UserPermissions {
  const clone: UserPermissions = JSON.parse(JSON.stringify(perms));
  const parts = path.split('.');
  let cur: any = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur[parts[i]];
    if (!cur) return clone;
  }
  cur[parts[parts.length - 1]] = value;
  return clone;
}

export function togglePermissionWithDependencies(
  perms: UserPermissions,
  registry: PermissionRegistryEntry[],
  key: string,
  enabled: boolean
): UserPermissions {
  const map = new Map(registry.map((r) => [r.key, r]));
  let next = setPermPath(perms, key, enabled);
  if (enabled) {
    const queue = [...(map.get(key)?.dependencies || [])];
    const visited = new Set<string>([key]);
    while (queue.length > 0) {
      const dep = queue.shift()!;
      if (visited.has(dep)) continue;
      visited.add(dep);
      next = setPermPath(next, dep, true);
      for (const pDep of map.get(dep)?.dependencies || []) {
        queue.push(pDep);
      }
    }

    // Page-level essentials when enabling a page
    if (key === 'tabs.floorOverview') {
      const f = next.innerTabs.floorOverview;
      if (!f.overview && !f.manageFloors && !f.editDepartments) {
        next = setPermPath(next, 'innerTabs.floorOverview.overview', true);
      }
    } else if (key === 'tabs.campaigns') {
      const c = next.innerTabs.campaigns;
      if (!c.active && !c.scheduled && !c.paused && !c.expired) {
        next = setPermPath(next, 'innerTabs.campaigns.active', true);
      }
    } else if (key === 'tabs.settings') {
      const s = next.innerTabs.settings;
      if (!s.general && !s.hospital && !s.tv && !s.queue && !s.network && !s.notifications) {
        next = setPermPath(next, 'innerTabs.settings.general', true);
      }
    } else if (key === 'tabs.dashboard') {
      if (!next.actions.dashboard.viewKpis) {
        next = setPermPath(next, 'actions.dashboard.viewKpis', true);
      }
    }
  } else {
    let changed = true;
    while (changed) {
      changed = false;
      for (const entryItem of registry) {
        if (getPermPath(next, entryItem.key)) {
          if (entryItem.dependencies.some((d) => !getPermPath(next, d))) {
            next = setPermPath(next, entryItem.key, false);
            changed = true;
          }
        }
      }

      // Untick page tab if all inner tabs or widgets were unticked
      if (next.tabs.floorOverview) {
        const f = next.innerTabs.floorOverview;
        if (!f.overview && !f.manageFloors && !f.editDepartments) {
          next = setPermPath(next, 'tabs.floorOverview', false);
          changed = true;
        }
      }
      if (next.tabs.campaigns) {
        const c = next.innerTabs.campaigns;
        if (!c.active && !c.scheduled && !c.paused && !c.expired) {
          next = setPermPath(next, 'tabs.campaigns', false);
          changed = true;
        }
      }
      if (next.tabs.settings) {
        const s = next.innerTabs.settings;
        if (!s.general && !s.hospital && !s.tv && !s.queue && !s.network && !s.notifications) {
          next = setPermPath(next, 'tabs.settings', false);
          changed = true;
        }
      }
      if (next.tabs.dashboard) {
        const anyDashAction = Object.values(next.actions.dashboard).some(Boolean);
        if (!anyDashAction) {
          next = setPermPath(next, 'tabs.dashboard', false);
          changed = true;
        }
      }
    }
  }
  return next;
}

export function enforcePermissionDependencies(
  perms: UserPermissions,
  registry: PermissionRegistryEntry[]
): UserPermissions {
  const map = new Map(registry.map((r) => [r.key, r]));
  let next = normalizePermissions(perms);

  for (const entryItem of registry) {
    if (getPermPath(next, entryItem.key)) {
      const queue = [...entryItem.dependencies];
      const visited = new Set<string>([entryItem.key]);
      while (queue.length > 0) {
        const depKey = queue.shift()!;
        if (visited.has(depKey)) continue;
        visited.add(depKey);
        next = setPermPath(next, depKey, true);
        for (const parentDep of map.get(depKey)?.dependencies || []) {
          queue.push(parentDep);
        }
      }
    }
  }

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

  let changed = true;
  while (changed) {
    changed = false;
    for (const entryItem of registry) {
      if (getPermPath(next, entryItem.key)) {
        if (entryItem.dependencies.some((d) => !getPermPath(next, d))) {
          next = setPermPath(next, entryItem.key, false);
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
