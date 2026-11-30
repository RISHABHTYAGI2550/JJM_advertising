import { screenRepo } from '../db/repositories/screenRepository';
import { departmentRepo } from '../db/repositories/departmentRepository';
import { campaignRepo } from '../db/repositories/campaignRepository';
import { mediaRepo } from '../db/repositories/mediaRepository';
import { playlistRepo } from '../db/repositories/miscRepositories';
import { emergencyRepo } from '../db/repositories/emergencyRepository';
import { settingsRepo } from '../db/repositories/settingsRepository';
import {
  Campaign,
  Department,
  DoctorDisplaySettings,
  EmergencyAnnouncement,
  PlaylistItem,
  ResolvedDisplayConfig,
  Screen,
} from '../types';
import {
  DEFAULT_LEAVE_MESSAGE,
  DEFAULT_LEAVE_TITLE,
  DEFAULT_OFF_HOURS_MESSAGE,
  DEFAULT_OFF_HOURS_TITLE,
  DEFAULT_VISITING_DAYS,
  DEFAULT_VISITING_SLOTS,
  evaluateDoctorSchedule,
} from './visitingHours';
import { generateNoticeSpeechTexts } from './noticeSpeech';
import { getSystemNow } from '../utils/testClock';

export class ResolverService {
  /**
   * Resolves the authoritative display configuration for a given screen from SQLite.
   * Deterministic priority order:
   * 1. Target-aware Emergency Announcement
   * 2. Active Scheduled Campaign (Screen > Department > Global)
   * 3. Assigned Screen Playlist or Department Default Playlist
   * 4. Fallback to Doctor OPD Queue
   */
  public resolveScreenConfig(screenId: string): ResolvedDisplayConfig {
    const screen = screenRepo.getById(screenId);
    if (!screen) {
      throw new Error(`Screen with ID ${screenId} not found`);
    }

    const department = departmentRepo.getById(screen.departmentId);
    const activeEmergency = emergencyRepo.getActive(screen.id, screen.departmentId);
    const appSettings = settingsRepo.getSettings();

    // 1. Playback paused -> queue-only
    if (screen.isPaused) {
      return this.buildResolvedConfig({
        screen,
        department,
        activeEmergency,
        activeCampaign: null,
        playlist: [
          { id: 'item-pause-queue', type: 'queue', title: 'Doctor Live Token Queue', duration: 9999, order: 1 },
        ],
      });
    }

    // 2. Manual screen-level campaign override
    if (screen.currentCampaignId) {
      if (screen.currentCampaignId === 'NONE') {
        return this.buildResolvedConfig({
          screen,
          department,
          activeEmergency,
          activeCampaign: null,
          playlist: [{ id: 'override-queue', type: 'queue', title: 'Doctor Live Token Queue', duration: 30, order: 1 }],
        });
      }

      const overrideCampaign = campaignRepo.getById(screen.currentCampaignId);
      if (overrideCampaign && overrideCampaign.status === 'active') {
        return this.buildResolvedConfig({
          screen,
          department,
          activeEmergency,
          activeCampaign: {
            id: overrideCampaign.id,
            name: overrideCampaign.name,
            type: overrideCampaign.type,
            priority: overrideCampaign.priority,
            contentType: overrideCampaign.contentType,
          },
          playlist: this.resolveCampaignPlaylistItems(overrideCampaign, appSettings.defaultAdDuration),
          announcementTicker: overrideCampaign.type === 'emergency' ? overrideCampaign.name : undefined,
        });
      }
    }

    // 3. Resolve eligible targeted campaigns
    const eligibleCampaigns = campaignRepo.getActiveForScreen(screen.id, screen.departmentId);
    if (eligibleCampaigns.length > 0) {
      let combinedItems: PlaylistItem[] = [];
      const primaryCampaign = eligibleCampaigns[0];

      for (const campaign of eligibleCampaigns) {
        combinedItems = combinedItems.concat(
          this.resolveCampaignPlaylistItems(campaign, appSettings.defaultAdDuration)
        );
      }

      combinedItems.forEach((item, index) => {
        item.order = index + 1;
        if (item.type === 'queue') {
          item.id = `${item.id}-${index}`;
        }
      });

      return this.buildResolvedConfig({
        screen,
        department,
        activeEmergency,
        activeCampaign: {
          id: primaryCampaign.id,
          name:
            eligibleCampaigns.length > 1
              ? `${primaryCampaign.name} (+${eligibleCampaigns.length - 1} more)`
              : primaryCampaign.name,
          type: 'multiple',
          priority: primaryCampaign.priority,
          contentType: 'mixed',
        },
        playlist: combinedItems,
      });
    }

    // 4. Default Playlist resolution
    let playlist = playlistRepo.getById(screen.playlistId || '');
    if (!playlist && department?.defaultPlaylistId) {
      playlist = playlistRepo.getById(department.defaultPlaylistId);
    }
    if (!playlist) {
      playlist = playlistRepo.getAll().find((p) => p.isDefault) || playlistRepo.getAll()[0];
    }

    const playlistItems: PlaylistItem[] = playlist?.items.length
      ? playlist.items
      : [{ id: 'item-1', type: 'queue', title: 'Doctor Live Token Queue', duration: 30, order: 1 }];

    return this.buildResolvedConfig({
      screen,
      department,
      activeEmergency,
      activeCampaign: null,
      playlist: playlistItems,
    });
  }

  /**
   * Single shared builder so every config path populates identical settings (including settings.doctor).
   */
  private buildResolvedConfig(params: {
    screen: Screen;
    department?: Department;
    activeEmergency: EmergencyAnnouncement | null;
    activeCampaign: ResolvedDisplayConfig['activeCampaign'];
    playlist: PlaylistItem[];
    announcementTicker?: string;
  }): ResolvedDisplayConfig {
    const { screen, department, activeEmergency, activeCampaign, playlist, announcementTicker } = params;
    const appSettings = settingsRepo.getSettings();
    const departmentName = department?.name || 'Hospital Department';
    const queueUrl = screen.queueUrl || department?.defaultQueueUrl || 'https://hms.jjmhospitalkashipur.com/qd';
    const staleThresholdSeconds = screen.staleThresholdSeconds || appSettings.staleThresholdSeconds;
    const configVersion = screen.targetConfigVersion || 1;
    const mediaManifestVersion = mediaRepo.getManifestVersion();

    const now = getSystemNow();

    return {
      screenId: screen.id,
      screenName: screen.name,
      departmentId: screen.departmentId,
      departmentName,
      queueUrl,
      staleThresholdSeconds,
      configVersion,
      mediaManifestVersion,
      serverTime: now.toISOString(),
      activeCampaign,
      playlist,
      settings: {
        transition: 'fade',
        heartbeatSeconds: appSettings.heartbeatIntervalSeconds,
        offlineMediaCached: true,
        isPaused: !!screen.isPaused,
        powerState: screen.powerState || 'on',
        rotation: screen.rotation || 0,
        emergencyAnnouncement: activeEmergency,
        announcementTicker,
        doctor: this.buildDoctorSettings(department, departmentName, now),
        hospitalName: appSettings.hospitalName,
        hospitalBranch: appSettings.hospitalBranch,
        supportPhone: appSettings.supportPhone,
        defaultAdDuration: appSettings.defaultAdDuration,
        nightlyRestartEnabled: appSettings.nightlyRestartEnabled,
        nightlyRestartTime: appSettings.nightlyRestartTime,
        kioskLock: appSettings.kioskLock,
        emergencySoundEnabled: appSettings.emergencySoundEnabled,
        sound: {
          volume: screen.desiredVolume !== undefined ? screen.desiredVolume : null,
          muted: Boolean(screen.desiredMuted),
        },
        autoSpeak: {
          enabled: screen.autoSpeakEnabled !== false,
          intervalMinutes: Math.max(1, screen.autoSpeakIntervalMinutes || 5),
          language: screen.autoSpeakLanguage || 'both',
        },
      },
    };
  }

  private buildDoctorSettings(department: Department | undefined, departmentName: string, now: Date = getSystemNow()): DoctorDisplaySettings {
    const scheduleEnabled = department?.scheduleEnabled ?? false;
    const visitingDays = department?.visitingDays ?? DEFAULT_VISITING_DAYS;
    const visitingSlots = department?.visitingSlots ?? DEFAULT_VISITING_SLOTS;
    const offHoursTitle = department?.offHoursTitle || DEFAULT_OFF_HOURS_TITLE;
    const offHoursMessage = department?.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE;
    const leaveEnabled = department?.leaveEnabled ?? false;
    const leaveFrom = department?.leaveFrom ?? null;
    const leaveTill = department?.leaveTill ?? null;
    const leaveTitle = department?.leaveTitle || DEFAULT_LEAVE_TITLE;
    const leaveMessage = department?.leaveMessage || DEFAULT_LEAVE_MESSAGE;
    const leaveShowTiming = department?.leaveShowTiming ?? true;
    const leaveTimingText = department?.leaveTimingText || '';

    const evaluation = evaluateDoctorSchedule(
      department
        ? {
            name: department.name,
            doctorName: department.doctorName,
            scheduleEnabled,
            visitingDays,
            visitingSlots,
            offHoursTitle,
            offHoursMessage,
            leaveEnabled,
            leaveFrom,
            leaveTill,
            leaveTitle,
            leaveMessage,
            leaveShowTiming,
            leaveTimingText,
          }
        : undefined,
      now
    );

    const autoSpeech = generateNoticeSpeechTexts({
      status: evaluation.status,
      doctorName: department?.doctorName,
      departmentName,
      leaveFrom,
      leaveTill,
      leaveMessage,
      visitingHours: scheduleEnabled ? evaluation.timing : undefined,
      nextVisit: evaluation.next,
    });

    const speechTextHindi = (department?.customSpeechTextHindi || '').trim() || autoSpeech.hindi;
    const speechTextEnglish = (department?.customSpeechTextEnglish || '').trim() || autoSpeech.english;

    return {
      name: department?.doctorName || '',
      departmentName,
      scheduleEnabled,
      visitingDays,
      visitingSlots,
      offHoursTitle,
      offHoursMessage,
      leaveEnabled,
      leaveFrom,
      leaveTill,
      leaveTitle,
      leaveMessage,
      leaveShowTiming,
      leaveTimingText,
      speechTextHindi,
      speechTextEnglish,
      autoSpeechTextHindi: autoSpeech.hindi,
      autoSpeechTextEnglish: autoSpeech.english,
      ...evaluation,
    };
  }

  private resolveCampaignPlaylistItems(campaign: Campaign, defaultAdDuration: number): PlaylistItem[] {
    let items: PlaylistItem[] = [];

    if (campaign.playlistId && (campaign.contentType === 'playlist' || (!campaign.mediaId && !campaign.mediaUrl))) {
      const pl = playlistRepo.getById(campaign.playlistId);
      if (pl && pl.items.length) {
        items = pl.items.map((it) => ({ ...it }));
      }
    }

    if (!items.length && campaign.contentType === 'only_queue') {
      items = [{ id: 'camp-q-only', type: 'queue', title: 'Doctor Live Token Queue', duration: 30, order: 1 }];
    }

    if (!items.length && (campaign.mediaId || campaign.mediaUrl)) {
      const media = campaign.mediaId ? mediaRepo.getById(campaign.mediaId) : undefined;
      const mediaUrl = campaign.mediaUrl || media?.url || '';

      const isVideo =
        media?.type === 'video' ||
        campaign.contentType === 'video' ||
        campaign.contentType === 'single_video' ||
        campaign.contentType === 'single_video_only' ||
        mediaUrl.toLowerCase().endsWith('.mp4') ||
        mediaUrl.toLowerCase().endsWith('.webm');

      const itemType: 'image' | 'video' = isVideo ? 'video' : 'image';
      const adDuration =
        campaign.displayDurationSeconds && campaign.displayDurationSeconds > 0
          ? campaign.displayDurationSeconds
          : media?.duration && media.duration > 0
          ? media.duration
          : defaultAdDuration;

      const queueDuration =
        campaign.intervalMinutes && campaign.intervalMinutes > 0
          ? Math.max(5, campaign.intervalMinutes)
          : 20;

      const isFullscreenOnly =
        campaign.contentType === 'single_image_only' ||
        campaign.contentType === 'single_video_only' ||
        campaign.contentType === 'fullscreen_only';

      if (isFullscreenOnly) {
        items = [
          {
            id: `camp-ad-${campaign.id}`,
            type: itemType,
            mediaId: campaign.mediaId || media?.id,
            mediaUrl,
            title: campaign.name,
            duration: adDuration,
            order: 1,
            muted: campaign.videoMuted,
          },
        ];
      } else {
        items = [
          {
            id: `camp-ad-${campaign.id}`,
            type: itemType,
            mediaId: campaign.mediaId || media?.id,
            mediaUrl,
            title: campaign.name,
            duration: adDuration,
            order: 1,
            muted: campaign.videoMuted,
          },
          {
            id: `camp-q-${campaign.id}`,
            type: 'queue',
            title: 'Doctor Live Token Queue',
            duration: queueDuration,
            order: 2,
          },
        ];
      }
    }

    if (!items.length) {
      items = [{ id: 'camp-q-only', type: 'queue', title: 'Doctor Live Token Queue', duration: 30, order: 1 }];
    }

    return items;
  }
}

export const resolverService = new ResolverService();
