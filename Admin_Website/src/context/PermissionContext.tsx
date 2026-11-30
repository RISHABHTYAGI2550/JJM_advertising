import React, { createContext, useCallback, useContext, useMemo } from 'react';
import {
  AuthUser,
  Campaign,
  Department,
  MediaItem,
  PermissionRegistryEntry,
  PermissionTemplateEntry,
  Playlist,
  Screen,
  UserPermissions,
} from '../types';
import { AdminPageId } from '../utils/adminRoutes';
import {
  canAccessPage as checkPageAccess,
  getAllowedInnerTabs as resolveAllowedInnerTabs,
  getFirstAllowedRoute as resolveFirstAllowedRoute,
  getPermPath,
  getScopeMode,
} from '../utils/permissions';

/**
 * Ergonomic dotted permission aliases -> canonical UserPermissions / account path(s).
 * Supports calling can('departments.leave.edit') OR can('actions.departments.createEditLeave').
 */
const PERMISSION_ALIASES: Record<string, string | string[]> = {
  // Special SA-only / account capabilities (resolved solely through PermissionContext)
  'users.manage': '__SUPER_ADMIN__',
  'settings.security.manage': '__SUPER_ADMIN__',
  'user.changeOwnPassword': '__CAN_CHANGE_OWN_PASSWORD__',

  // Header
  'header.tvStatusBadge': 'actions.header.tvStatusBadge',
  'header.broadcastAll': 'actions.header.broadcastAllTvsBtn',
  'header.pairNew': 'actions.header.pairNewTvBtn',

  // Dashboard
  'dashboard.view': 'tabs.dashboard',
  'dashboard.kpis.view': 'actions.dashboard.viewKpis',
  'dashboard.oneClickBroadcast': 'actions.dashboard.oneClickBroadcastBtn',
  'dashboard.pairNew': 'actions.dashboard.pairNewTvBtn',
  'dashboard.broadcastWidget': 'actions.dashboard.broadcastWidget',
  'dashboard.broadcastWidget.allTvs': 'actions.dashboard.broadcastAllTvsTarget',
  'dashboard.broadcastWidget.dept': 'actions.dashboard.broadcastDeptTarget',
  'dashboard.broadcastWidget.screen': 'actions.dashboard.broadcastScreenTarget',
  'dashboard.liveStatus.view': 'actions.dashboard.liveSystemStatusPanel',
  'dashboard.liveFeedsLink': 'actions.dashboard.viewLiveFeedsLink',
  'dashboard.screenOverview.view': 'actions.dashboard.viewScreenOverview',
  'dashboard.quickControls': 'actions.dashboard.quickControls',
  'dashboard.screenManageLink': 'actions.dashboard.screenManageLink',

  // Floor Overview & Floors
  'floorOverview.view': 'tabs.floorOverview',
  'floorOverview.overview.view': 'innerTabs.floorOverview.overview',
  'floorOverview.manageFloors.view': 'innerTabs.floorOverview.manageFloors',
  'floorOverview.editDepartments.view': 'innerTabs.floorOverview.editDepartments',
  'floors.add': 'actions.floors.create',
  'floors.rename': 'actions.floors.rename',
  'floors.reorder': 'actions.floors.reorder',
  'floors.delete': 'actions.floors.delete',
  'floors.moveDepartment': 'actions.floors.inlineChangeDepartmentFloor',
  'floors.editDepartmentBtn': 'actions.floors.editDepartmentBtn',

  // Emergency
  'emergency.view': 'tabs.emergency',
  'emergency.broadcastAll': 'actions.emergency.broadcastAllTvs',
  'emergency.broadcastScoped': 'actions.emergency.broadcastScoped',
  'emergency.dismissScoped': 'actions.emergency.dismissScoped',
  'emergency.dismissAll': 'actions.emergency.dismissAll',
  'emergency.severityControls': 'actions.emergency.severityControls',
  'emergency.targetScopeControls': 'actions.emergency.targetScopeControls',
  'emergency.durationControls': 'actions.emergency.durationAndLanguageControls',
  'emergency.audioControls': 'actions.emergency.audioControls',
  'emergency.voice.control': 'actions.emergency.speakStopVoice',
  'emergency.history.view': 'actions.emergency.viewHistory',

  // Screens
  'screens.view': 'tabs.screens',
  'screens.viewMode.toggle': 'actions.screens.toggleViewMode',
  'screens.pair': 'actions.screens.pairNew',
  'screens.detail.view': 'actions.screens.viewDetail',
  'screens.nameLocation.edit': 'actions.screens.editNameLocation',
  'screens.department.edit': 'actions.screens.editDepartment',
  'screens.queueUrl.edit': 'actions.screens.editQueueUrl',
  'screens.rotation.edit': 'actions.screens.editRotation',
  'screens.staleThreshold.edit': 'actions.screens.editStaleThreshold',
  'screens.playbackOverride.edit': 'actions.screens.editPlaybackOverride',
  'screens.pause.toggle': 'actions.screens.togglePause',
  'screens.power.toggle': 'actions.screens.togglePower',
  'screens.sound.control': 'actions.screens.controlSound',
  'screens.sound.controlAll': 'actions.screens.controlSoundAllTvs',
  'screens.sound.speakTemplate': 'actions.screens.speakTemplate',
  'screens.sound.manageAutoSpeak': 'actions.screens.manageAutoSpeak',
  'screens.sound.makeAnnouncement': 'actions.screens.makeAnnouncement',
  'screens.sound.announceAllTvs': 'actions.screens.announceAllTvs',
  'screens.speech.speakTemplate': 'actions.screens.speakTemplate',
  'screens.speech.manageAutoSpeak': 'actions.screens.manageAutoSpeak',
  'screens.speech.makeAnnouncement': 'actions.screens.makeAnnouncement',
  'screens.speech.announceAllTvs': 'actions.screens.announceAllTvs',
  'screens.cmd.sync': 'actions.screens.cmdSync',
  'screens.cmd.reloadQueue': 'actions.screens.cmdReloadQueue',
  'screens.cmd.playQueue': 'actions.screens.cmdPlayQueue',
  'screens.cmd.playAd': 'actions.screens.cmdPlayAd',
  'screens.cmd.restart': 'actions.screens.cmdRestartPlayer',
  'screens.cmd.clearCache': 'actions.screens.cmdClearCache',
  'screens.cmd.snapshot': 'actions.screens.cmdSnapshot',
  'screens.cmd.testPacket': 'actions.screens.cmdTestPacket',
  'screens.cmd.minimizeApp': 'actions.screens.cmdMinimizeApp',
  'screens.cmd.bringToFront': 'actions.screens.cmdBringToFront',
  'screens.perScreenEmergency': 'actions.screens.perScreenEmergency',
  'screens.commandHistory.view': 'actions.screens.viewCommandHistory',
  'screens.publicLink.open': 'actions.screens.openPublicDisplayLink',
  'screens.hmsLink.open': 'actions.screens.openHmsLink',
  'screens.unpair': 'actions.screens.unpair',
  'screens.delete': 'actions.screens.delete',

  // Live Feeds
  'liveFeeds.view': 'tabs.liveFeeds',
  'liveFeeds.refresh': 'actions.liveFeeds.refresh',
  'liveFeeds.snapshot': 'actions.liveFeeds.captureSnapshot',
  'liveFeeds.fullscreen': 'actions.liveFeeds.fullscreenPreview',
  'liveFeeds.control': 'actions.liveFeeds.controlScreen',
  'liveFeeds.screenDetail.open': 'actions.liveFeeds.openScreenDetail',

  // Reconciliation
  'reconciliation.view': 'tabs.reconciliation',
  'reconciliation.telemetry.check': 'actions.reconciliation.checkTelemetry',
  'reconciliation.syncOne': 'actions.reconciliation.syncSingleScreen',
  'reconciliation.syncAll': 'actions.reconciliation.syncAllOutdated',

  // Departments
  'departments.view': 'tabs.departments',
  'departments.add': 'actions.departments.add',
  'departments.detail.view': 'actions.departments.viewDetail',
  'departments.basicInfo.edit': 'actions.departments.editBasicInfo',
  'departments.doctorName.edit': 'actions.departments.editDoctorName',
  'departments.queueUrl.edit': 'actions.departments.editQueueUrl',
  'departments.floor.change': 'actions.departments.changeFloor',
  'departments.visitingTime.edit': 'actions.departments.editVisitingHours',
  'departments.leave.edit': 'actions.departments.createEditLeave',
  'departments.leave.end': 'actions.departments.endLeave',
  'departments.delete': 'actions.departments.delete',
  'departments.queueLink.open': 'actions.departments.openQueueLink',

  // Media
  'media.view': 'tabs.media',
  'media.preview': 'actions.media.preview',
  'media.upload': 'actions.media.upload',
  'media.delete': 'actions.media.delete',

  // Playlists
  'playlists.view': 'tabs.playlists',
  'playlists.create': 'actions.playlists.create',
  'playlists.edit': 'actions.playlists.edit',
  'playlists.delete': 'actions.playlists.delete',
  'playlists.setDefault': 'actions.playlists.setDefault',

  // Campaigns
  'campaigns.view': 'tabs.campaigns',
  'campaigns.active.view': 'innerTabs.campaigns.active',
  'campaigns.scheduled.view': 'innerTabs.campaigns.scheduled',
  'campaigns.paused.view': 'innerTabs.campaigns.paused',
  'campaigns.expired.view': 'innerTabs.campaigns.expired',
  'campaigns.create': 'actions.campaigns.create',
  'campaigns.edit': 'actions.campaigns.edit',
  'campaigns.togglePause': 'actions.campaigns.togglePause',
  'campaigns.duplicate': 'actions.campaigns.duplicate',
  'campaigns.delete': 'actions.campaigns.delete',
  'campaigns.globalBroadcast': 'actions.campaigns.globalBroadcast',
  'campaigns.targetAll': 'actions.campaigns.targetAllTvs',
  'campaigns.targetDepartments': 'actions.campaigns.targetDepartments',
  'campaigns.targetScreens': 'actions.campaigns.targetScreens',
  'campaigns.schedulePriority.edit': 'actions.campaigns.scheduleAndPriorityFields',

  // Audit
  'audit.view': 'tabs.audit',
  'audit.filter': 'actions.audit.filterAndSearch',

  // Settings
  'settings.view': 'tabs.settings',
  'settings.general.view': 'innerTabs.settings.general',
  'settings.hospital.view': 'innerTabs.settings.hospital',
  'settings.tv.view': 'innerTabs.settings.tv',
  'settings.queue.view': 'innerTabs.settings.queue',
  'settings.network.view': 'innerTabs.settings.network',
  'settings.notifications.view': 'innerTabs.settings.notifications',
  'settings.general.edit': 'actions.settings.editGeneral',
  'settings.hospital.edit': 'actions.settings.editHospitalInfo',
  'settings.tv.edit': 'actions.settings.editTvPolicy',
  'settings.queue.edit': 'actions.settings.editQueueThreshold',
  'settings.applyStaleThresholdToAll': 'actions.settings.applyStaleThresholdToAll',
  'settings.network.test': 'actions.settings.testConnection',
  'settings.notifications.edit': 'actions.settings.editNotifications',
};

export interface PermissionContextValue {
  user: AuthUser | null;
  registry: PermissionRegistryEntry[];
  templates: PermissionTemplateEntry[];
  accessDeniedMessage: string | null;
  clearAccessDenied: () => void;
  can: (permissionKey: string) => boolean;
  canAny: (keys: string[]) => boolean;
  canAll: (keys: string[]) => boolean;
  canAccessPage: (page: AdminPageId) => boolean;
  getAllowedInnerTabs: (page: AdminPageId) => string[];
  getFirstAllowedRoute: () => { page: AdminPageId; subTab: string | null; path: string } | null;
  canAccessDepartment: (departmentId?: string | null) => boolean;
  canAccessScreen: (screen?: Pick<Screen, 'id' | 'departmentId'> | null) => boolean;
  canAccessMedia: (item?: Pick<MediaItem, 'id' | 'createdBy'> | null) => boolean;
  canAccessPlaylist: (pl?: Pick<Playlist, 'id' | 'createdBy'> | null) => boolean;
  canAccessCampaign: (c?: Pick<Campaign, 'id' | 'createdBy'> | null) => boolean;
  filterAllowedDepartments: (list: Department[]) => Department[];
  filterAllowedScreens: (list: Screen[]) => Screen[];
  filterAllowedMedia: (list: MediaItem[]) => MediaItem[];
  filterAllowedPlaylists: (list: Playlist[]) => Playlist[];
  filterAllowedCampaigns: (list: Campaign[]) => Campaign[];
  logout: () => void;
  refreshAuth: () => Promise<AuthUser | null>;
}

const PermissionContext = createContext<PermissionContextValue | null>(null);

function checkSinglePermission(user: AuthUser | null, keyOrAlias: string): boolean {
  if (!user) return false;
  const resolved = PERMISSION_ALIASES[keyOrAlias] ?? keyOrAlias;
  if (resolved === '__SUPER_ADMIN__') {
    return Boolean(user.isSuperAdmin);
  }
  if (resolved === '__CAN_CHANGE_OWN_PASSWORD__') {
    return Boolean(!user.isSuperAdmin && user.canChangeOwnPassword);
  }
  if (user.isSuperAdmin) {
    return true;
  }
  if (Array.isArray(resolved)) {
    return resolved.some((k) => getPermPath(user.permissions, k));
  }
  return getPermPath(user.permissions, resolved);
}

export interface PermissionProviderProps {
  user: AuthUser | null;
  registry: PermissionRegistryEntry[];
  templates: PermissionTemplateEntry[];
  accessDeniedMessage: string | null;
  clearAccessDenied: () => void;
  logout: () => void;
  refreshAuth: () => Promise<AuthUser | null>;
  children: React.ReactNode;
}

export const PermissionProvider: React.FC<PermissionProviderProps> = ({
  user,
  registry,
  templates,
  accessDeniedMessage,
  clearAccessDenied,
  logout,
  refreshAuth,
  children,
}) => {
  const can = useCallback((permissionKey: string) => checkSinglePermission(user, permissionKey), [user]);

  const canAny = useCallback(
    (keys: string[]) => keys.some((k) => checkSinglePermission(user, k)),
    [user]
  );

  const canAll = useCallback(
    (keys: string[]) => keys.every((k) => checkSinglePermission(user, k)),
    [user]
  );

  const canAccessPage = useCallback((page: AdminPageId) => checkPageAccess(user, page), [user]);
  const getAllowedInnerTabs = useCallback(
    (page: AdminPageId) => resolveAllowedInnerTabs(user, page),
    [user]
  );
  const getFirstAllowedRoute = useCallback(() => resolveFirstAllowedRoute(user), [user]);

  const canAccessDepartment = useCallback(
    (departmentId?: string | null) => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      if (!departmentId) return false;
      const sc = user.permissions.scopes.departments;
      const mode = getScopeMode(sc);
      if (mode === 'all') return true;
      return mode === 'selected' && sc.ids.includes(departmentId);
    },
    [user]
  );

  const canAccessScreen = useCallback(
    (screen?: Pick<Screen, 'id' | 'departmentId'> | null) => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      if (!screen) return false;
      const sc = user.permissions.scopes.screens;
      const mode = getScopeMode(sc);
      if (mode === 'all') return true;
      if (mode === 'allowed_departments') return canAccessDepartment(screen.departmentId);
      return mode === 'selected' && sc.ids.includes(screen.id);
    },
    [user, canAccessDepartment]
  );

  const canAccessOwnedResource = useCallback(
    (
      scopeKey: keyof Pick<UserPermissions['scopes'], 'media' | 'playlists' | 'campaigns'>,
      item?: { id: string; createdBy?: string | null } | null
    ) => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      if (!item) return false;
      if (item.createdBy && item.createdBy === user.userId) return true;
      const sc = user.permissions.scopes[scopeKey];
      const mode = getScopeMode(sc);
      if (mode === 'all') return true;
      return mode === 'selected' && sc.ids.includes(item.id);
    },
    [user]
  );

  const canAccessMedia = useCallback(
    (item?: Pick<MediaItem, 'id' | 'createdBy'> | null) => canAccessOwnedResource('media', item),
    [canAccessOwnedResource]
  );

  const canAccessPlaylist = useCallback(
    (pl?: Pick<Playlist, 'id' | 'createdBy'> | null) => canAccessOwnedResource('playlists', pl),
    [canAccessOwnedResource]
  );

  const canAccessCampaign = useCallback(
    (c?: Pick<Campaign, 'id' | 'createdBy'> | null) => canAccessOwnedResource('campaigns', c),
    [canAccessOwnedResource]
  );

  const filterAllowedDepartments = useCallback(
    (list: Department[]) => (user?.isSuperAdmin ? list : list.filter((d) => canAccessDepartment(d.id))),
    [user, canAccessDepartment]
  );

  const filterAllowedScreens = useCallback(
    (list: Screen[]) => (user?.isSuperAdmin ? list : list.filter((s) => canAccessScreen(s))),
    [user, canAccessScreen]
  );

  const filterAllowedMedia = useCallback(
    (list: MediaItem[]) => (user?.isSuperAdmin ? list : list.filter((m) => canAccessMedia(m))),
    [user, canAccessMedia]
  );

  const filterAllowedPlaylists = useCallback(
    (list: Playlist[]) => (user?.isSuperAdmin ? list : list.filter((p) => canAccessPlaylist(p))),
    [user, canAccessPlaylist]
  );

  const filterAllowedCampaigns = useCallback(
    (list: Campaign[]) => (user?.isSuperAdmin ? list : list.filter((c) => canAccessCampaign(c))),
    [user, canAccessCampaign]
  );

  const value = useMemo<PermissionContextValue>(
    () => ({
      user,
      registry,
      templates,
      accessDeniedMessage,
      clearAccessDenied,
      can,
      canAny,
      canAll,
      canAccessPage,
      getAllowedInnerTabs,
      getFirstAllowedRoute,
      canAccessDepartment,
      canAccessScreen,
      canAccessMedia,
      canAccessPlaylist,
      canAccessCampaign,
      filterAllowedDepartments,
      filterAllowedScreens,
      filterAllowedMedia,
      filterAllowedPlaylists,
      filterAllowedCampaigns,
      logout,
      refreshAuth,
    }),
    [
      user,
      registry,
      templates,
      accessDeniedMessage,
      clearAccessDenied,
      can,
      canAny,
      canAll,
      canAccessPage,
      getAllowedInnerTabs,
      getFirstAllowedRoute,
      canAccessDepartment,
      canAccessScreen,
      canAccessMedia,
      canAccessPlaylist,
      canAccessCampaign,
      filterAllowedDepartments,
      filterAllowedScreens,
      filterAllowedMedia,
      filterAllowedPlaylists,
      filterAllowedCampaigns,
      logout,
      refreshAuth,
    ]
  );

  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
};

export function usePermissions(): PermissionContextValue {
  const ctx = useContext(PermissionContext);
  if (!ctx) {
    throw new Error('usePermissions must be used inside a PermissionProvider');
  }
  return ctx;
}

export interface CanProps {
  I?: string;
  anyOf?: string[];
  allOf?: string[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Declarative permission wrapper. Renders children ONLY if permitted, otherwise returns `fallback` (null by default).
 */
export const Can: React.FC<CanProps> = ({ I, anyOf, allOf, fallback = null, children }) => {
  const { can, canAny, canAll } = usePermissions();
  let allowed = true;
  if (I !== undefined) {
    allowed = allowed && can(I);
  }
  if (anyOf !== undefined) {
    allowed = allowed && canAny(anyOf);
  }
  if (allOf !== undefined) {
    allowed = allowed && canAll(allOf);
  }
  return <>{allowed ? children : fallback}</>;
};
