export type ScreenStatus = 'active' | 'inactive';
export type ConnectionStatus = 'online' | 'offline';

export type HealthStatus =
  | 'ONLINE'
  | 'DEGRADED'
  | 'OFFLINE'
  | 'SYNCING'
  | 'UPDATE_REQUIRED'
  | 'QUEUE_STALE'
  | 'EMERGENCY'
  | 'ERROR'
  | 'RECOVERING';

export type CommandType =
  | 'SYNC_CONFIG'
  | 'SYNC_MEDIA'
  | 'RELOAD_QUEUE'
  | 'RESTART_PLAYER'
  | 'CLEAR_CACHE'
  | 'TAKE_SNAPSHOT'
  | 'PLAY_CAMPAIGN'
  | 'STOP_CAMPAIGN'
  | 'EMERGENCY_OVERRIDE'
  | 'SET_VOLUME'
  | 'SPEAK_TEXT'
  | 'STOP_SPEECH'
  | 'SET_AUTO_SPEAK';

export type CommandStatus =
  | 'CREATED'
  | 'SENT'
  | 'RECEIVED'
  | 'APPLIED'
  | 'ACKNOWLEDGED'
  | 'FAILED'
  | 'TIMEOUT'
  | 'EXPIRED';

export interface VisitingSlot {
  start: string; // HH:mm (24h)
  end: string;   // HH:mm (24h)
}

export type DoctorScheduleStatus = 'ON_LEAVE' | 'OFF_HOURS' | 'AVAILABLE';

export interface DoctorScheduleEvaluation {
  status: DoctorScheduleStatus;
  title: string;
  message: string;
  timing: string;
  next: string;
  showTiming: boolean;
}

export interface DoctorDisplaySettings extends DoctorScheduleEvaluation {
  name: string;
  departmentName: string;
  scheduleEnabled: boolean;
  visitingDays: number[];
  visitingSlots: VisitingSlot[];
  offHoursTitle: string;
  offHoursMessage: string;
  leaveEnabled: boolean;
  leaveFrom: string | null;
  leaveTill: string | null;
  leaveTitle: string;
  leaveMessage: string;
  leaveShowTiming: boolean;
  leaveTimingText: string;
  speechTextHindi?: string;
  speechTextEnglish?: string;
  autoSpeechTextHindi?: string;
  autoSpeechTextEnglish?: string;
}

export interface Floor {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  departmentCount?: number;
}

export type UserRole = 'super_admin' | 'sub_user';

export type ResourceScopeMode = 'all' | 'allowed_departments' | 'selected' | 'none';

export interface ResourceScope {
  mode?: ResourceScopeMode;
  all: boolean;
  ids: string[];
}

export interface PermissionRegistryEntry {
  key: string; // e.g. 'actions.departments.editVisitingHours'
  group: string; // page/group id e.g. 'departments'
  groupLabel: string;
  section: string; // e.g. 'Page View' | 'Inner Tabs' | 'Controls' | 'Field Groups' | 'Commands' | 'Target Scope'
  kind: 'tab' | 'innerTab' | 'action';
  label: string;
  description: string;
  dependencies: string[];
  hospitalWide: boolean;
  recommendedScope?: 'departments' | 'screens' | 'media' | 'playlists' | 'campaigns';
  apiRoutes?: string[];
}

export interface PermissionTemplateEntry {
  id: string;
  name: string;
  description: string;
  permissions: UserPermissions;
}

export interface UserPermissions {
  tabs: {
    dashboard: boolean;
    floorOverview: boolean;
    emergency: boolean;
    screens: boolean;
    liveFeeds: boolean;
    reconciliation: boolean;
    departments: boolean;
    media: boolean;
    playlists: boolean;
    campaigns: boolean;
    audit: boolean;
    settings: boolean;
  };
  innerTabs: {
    floorOverview: {
      overview: boolean;
      manageFloors: boolean;
      editDepartments: boolean;
    };
    campaigns: {
      active: boolean;
      scheduled: boolean;
      paused: boolean;
      expired: boolean;
    };
    settings: {
      general: boolean;
      hospital: boolean;
      tv: boolean;
      queue: boolean;
      network: boolean;
      notifications: boolean;
    };
  };
  actions: {
    header: {
      tvStatusBadge: boolean;
      broadcastAllTvsBtn: boolean;
      pairNewTvBtn: boolean;
    };
    dashboard: {
      viewKpis: boolean;
      oneClickBroadcastBtn: boolean;
      pairNewTvBtn: boolean;
      broadcastWidget: boolean;
      broadcastAllTvsTarget: boolean;
      broadcastDeptTarget: boolean;
      broadcastScreenTarget: boolean;
      liveSystemStatusPanel: boolean;
      viewLiveFeedsLink: boolean;
      viewScreenOverview: boolean;
      quickControls: boolean;
      screenManageLink: boolean;
    };
    floors: {
      create: boolean;
      rename: boolean;
      reorder: boolean;
      delete: boolean;
      inlineChangeDepartmentFloor: boolean;
      editDepartmentBtn: boolean;
    };
    emergency: {
      broadcastAllTvs: boolean;
      broadcastScoped: boolean;
      dismissScoped: boolean;
      dismissAll: boolean;
      severityControls: boolean;
      targetScopeControls: boolean;
      durationAndLanguageControls: boolean;
      audioControls: boolean;
      speakStopVoice: boolean;
      viewHistory: boolean;
    };
    screens: {
      toggleViewMode: boolean;
      pairNew: boolean;
      viewDetail: boolean;
      editNameLocation: boolean;
      editDepartment: boolean;
      editQueueUrl: boolean;
      editRotation: boolean;
      editStaleThreshold: boolean;
      editPlaybackOverride: boolean;
      togglePause: boolean;
      togglePower: boolean;
      cmdSync: boolean;
      cmdReloadQueue: boolean;
      cmdPlayQueue: boolean;
      cmdPlayAd: boolean;
      cmdRestartPlayer: boolean;
      cmdClearCache: boolean;
      cmdSnapshot: boolean;
      cmdTestPacket: boolean;
      cmdMinimizeApp: boolean;
      cmdBringToFront: boolean;
      perScreenEmergency: boolean;
      controlSound: boolean;
      controlSoundAllTvs: boolean;
      speakTemplate: boolean;
      manageAutoSpeak: boolean;
      makeAnnouncement: boolean;
      announceAllTvs: boolean;
      viewCommandHistory: boolean;
      openPublicDisplayLink: boolean;
      openHmsLink: boolean;
      unpair: boolean;
      delete: boolean;
    };
    liveFeeds: {
      refresh: boolean;
      captureSnapshot: boolean;
      fullscreenPreview: boolean;
      controlScreen: boolean;
      openScreenDetail: boolean;
    };
    reconciliation: {
      checkTelemetry: boolean;
      syncSingleScreen: boolean;
      syncAllOutdated: boolean;
    };
    departments: {
      add: boolean;
      viewDetail: boolean;
      editBasicInfo: boolean;
      editDoctorName: boolean;
      editQueueUrl: boolean;
      changeFloor: boolean;
      editVisitingHours: boolean;
      createEditLeave: boolean;
      endLeave: boolean;
      delete: boolean;
      openQueueLink: boolean;
    };
    media: {
      preview: boolean;
      upload: boolean;
      delete: boolean;
    };
    playlists: {
      create: boolean;
      edit: boolean;
      delete: boolean;
      setDefault: boolean;
    };
    campaigns: {
      create: boolean;
      edit: boolean;
      togglePause: boolean;
      duplicate: boolean;
      delete: boolean;
      globalBroadcast: boolean;
      targetAllTvs: boolean;
      targetDepartments: boolean;
      targetScreens: boolean;
      scheduleAndPriorityFields: boolean;
    };
    audit: {
      filterAndSearch: boolean;
    };
    settings: {
      editGeneral: boolean;
      editHospitalInfo: boolean;
      editTvPolicy: boolean;
      editQueueThreshold: boolean;
      applyStaleThresholdToAll: boolean;
      testConnection: boolean;
      editNotifications: boolean;
    };
  };
  scopes: {
    departments: ResourceScope;
    screens: ResourceScope;
    media: ResourceScope;
    playlists: ResourceScope;
    campaigns: ResourceScope;
  };
}

export interface SubUser {
  id: string;
  name: string;
  email: string;
  status: 'active' | 'disabled';
  isActive: boolean;
  canChangeOwnPassword: boolean;
  permissionsVersion: number;
  permissions: UserPermissions;
  lockedUntil?: number | null;
  failedAttempts?: number;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthPrincipal {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  isSuperAdmin: boolean;
  canChangeOwnPassword: boolean;
  permissions: UserPermissions;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  floorId: string | null;
  floor: string;
  doctorName: string;
  description: string;
  defaultQueueUrl: string;
  defaultPlaylistId?: string;
  scheduleEnabled: boolean;
  visitingDays: number[];
  visitingSlots: VisitingSlot[];
  offHoursTitle: string;
  offHoursMessage: string;
  leaveEnabled: boolean;
  leaveFrom: string | null;
  leaveTill: string | null;
  leaveTitle: string;
  leaveMessage: string;
  leaveShowTiming: boolean;
  leaveTimingText: string;
  customSpeechTextHindi?: string | null;
  customSpeechTextEnglish?: string | null;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface Device {
  id: string;
  deviceToken: string;
  platform: string;
  model?: string;
  appVersion: string;
  ipAddress?: string;
  macAddress?: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface Screen {
  id: string;
  name: string;
  code: string;
  departmentId: string;
  deviceId?: string | null;
  location: string;
  queueUrl: string;
  staleThresholdSeconds: number; // Configurable per screen (default: 180s)
  targetConfigVersion: number;   // Server authoritative target version
  appliedConfigVersion: number;  // Reported by TV
  mediaManifestVersion: number;
  status: ScreenStatus;
  connectionStatus: ConnectionStatus;
  healthStatus: HealthStatus;
  lastHeartbeat: string | null;
  lastHeartbeatAt?: string | null;
  lastSyncAt?: string | null;
  currentContent: string;
  currentCampaignId: string | null;
  playlistId: string | null;
  deviceToken: string | null;
  playerVersion: string;
  isPaused?: boolean;
  powerState?: 'on' | 'off';
  rotation?: number;
  latestSnapshot?: string;
  latestSnapshotTime?: string;
  desiredVolume?: number | null;
  desiredMuted?: boolean;
  actualVolume?: number | null;
  actualMuted?: boolean | null;
  isVolumeFixed?: boolean;
  soundErrorMessage?: string | null;
  autoSpeakEnabled?: boolean;
  autoSpeakIntervalMinutes?: number;
  autoSpeakLanguage?: 'hi' | 'en' | 'both';
  ttsHindiAvailable?: boolean;
  ttsEnglishAvailable?: boolean;
  deviceMetadata?: {
    platform?: string;
    model?: string;
    screenResolution?: string;
    ipAddress?: string;
  };
  createdAt: string;
}

export interface PairingSession {
  pairingCode: string;
  socketId?: string;
  expiresAt: number;
  status: 'pending' | 'paired' | 'expired';
  screenId?: string;
  deviceToken?: string;
  deviceMetadata?: Record<string, any>;
  createdAt?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  type: 'image' | 'video' | 'announcement';
  url: string;
  sha256Hash: string;
  fileSize: number;
  duration: number; // in seconds
  dimensions?: string;
  tags: string[];
  category: string;
  createdBy?: string | null;
  createdAt: string;
}

export interface PlaylistItem {
  id: string;
  type: 'queue' | 'image' | 'video' | 'announcement';
  mediaId?: string;
  mediaUrl?: string;
  title: string;
  duration: number; // in seconds
  order: number;
  muted?: boolean;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  items: PlaylistItem[];
  isDefault: boolean;
  createdBy?: string | null;
  createdAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  type: 'global' | 'department' | 'screen' | 'emergency';
  contentType?: 'playlist' | 'single_image' | 'single_image_only' | 'image' | 'video' | 'single_video' | 'single_video_only' | 'only_queue' | string;
  targetIds: string[]; // ["all"] or department IDs or screen IDs
  mediaId?: string;
  mediaUrl?: string;
  playlistId?: string;
  priority: number;
  intervalMinutes: number;
  displayDurationSeconds: number;
  videoMuted?: boolean;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  daysOfWeek: number[]; // 0 = Sunday, 6 = Saturday
  status: 'active' | 'scheduled' | 'paused' | 'expired';
  createdBy?: string | null;
  createdAt: string;
}

export interface CampaignTarget {
  id: string;
  campaignId: string;
  targetType: 'ALL' | 'DEPARTMENT' | 'SCREEN';
  targetId: string;
}

export interface DeviceCommand {
  id: string;
  screenId: string;
  deviceId?: string | null;
  commandType: CommandType;
  payload?: any;
  status: CommandStatus;
  errorMessage?: string | null;
  createdAt: string;
  sentAt?: string | null;
  receivedAt?: string | null;
  appliedAt?: string | null;
  acknowledgedAt?: string | null;
  expiresAt: number;
}

export interface EmergencyAnnouncement {
  id: string;
  title: string;
  message: string;
  severity: 'critical' | 'warning' | 'info';
  displayMode: 'takeover' | 'banner' | 'both';
  targetType: 'ALL' | 'DEPARTMENT' | 'SCREEN';
  targetIds: string[];
  highlightScreen: boolean;
  playBeep?: boolean;
  useTts?: boolean;
  language?: 'hi' | 'en' | 'both';
  textHindi?: string;
  textEnglish?: string;
  repeatEnabled?: boolean;
  repeatIntervalSeconds?: number;
  emergencyVolume?: number;
  version?: number;
  voiceStopped?: boolean;
  active: boolean;
  isActive?: boolean;
  status?: string;
  durationSeconds?: number;
  expiresAt?: number;
  createdAt: string;
  clearedAt?: string | null;
}

export interface AppSettings {
  hospitalName: string;
  hospitalBranch: string;
  supportPhone: string;
  timezone: 'Asia/Kolkata';
  defaultAdDuration: number;
  heartbeatIntervalSeconds: number;
  staleThresholdSeconds: number;
  nightlyRestartEnabled: boolean;
  nightlyRestartTime: string;
  kioskLock: boolean;
  emergencySoundEnabled: boolean;
}

export interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  details: string;
  timestamp: string;
  userId?: string;
}

export type TvLogSeverity = 'info' | 'warning' | 'error';
export type TvLogCategory = 'lifecycle' | 'power' | 'crash' | 'playback' | 'connection' | 'error';

export interface TvAuditLog {
  id: string;
  screenId: string;
  screenName: string;
  departmentId?: string | null;
  departmentName?: string | null;
  eventType: string;
  severity: TvLogSeverity;
  category: TvLogCategory;
  details: string;
  campaignId?: string | null;
  campaignName?: string | null;
  metadata?: Record<string, any> | null;
  timestamp: string;
  createdAt: string;
}

export interface ResolvedDisplayConfig {
  screenId: string;
  screenName: string;
  departmentId: string;
  departmentName: string;
  queueUrl: string;
  staleThresholdSeconds: number;
  configVersion: number;
  mediaManifestVersion: number;
  serverTime: string;
  activeCampaign: {
    id: string;
    name: string;
    type: string;
    priority: number;
    contentType?: string;
  } | null;
  playlist: PlaylistItem[];
  settings: {
    transition: 'fade' | 'slide' | 'none';
    heartbeatSeconds: number;
    offlineMediaCached: boolean;
    announcementTicker?: string;
    isPaused?: boolean;
    powerState?: 'on' | 'off';
    rotation?: number;
    emergencyAnnouncement?: EmergencyAnnouncement | null;
    doctor: DoctorDisplaySettings;
    hospitalName: string;
    hospitalBranch: string;
    supportPhone: string;
    defaultAdDuration: number;
    nightlyRestartEnabled: boolean;
    nightlyRestartTime: string;
    kioskLock: boolean;
    emergencySoundEnabled: boolean;
    sound?: {
      volume: number | null;
      muted: boolean;
    };
    autoSpeak?: {
      enabled: boolean;
      intervalMinutes: number;
      language: 'hi' | 'en' | 'both';
    };
    notice?: {
      status: DoctorScheduleStatus;
      title: string;
      message: string;
      timing: string;
      next: string;
      showTiming: boolean;
      speechTextHindi?: string;
      speechTextEnglish?: string;
      autoSpeechTextHindi?: string;
      autoSpeechTextEnglish?: string;
    };
  };
}

export interface ReconciliationResponse {
  success: boolean;
  screenId: string;
  configVersion: number;
  mediaManifestVersion: number;
  config: ResolvedDisplayConfig;
  activeEmergency: EmergencyAnnouncement | null;
  pendingCommands: DeviceCommand[];
  timestamp: string;
}
