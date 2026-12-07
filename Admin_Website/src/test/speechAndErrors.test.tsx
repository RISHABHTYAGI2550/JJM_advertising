import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../services/api';
import { AnnouncementModal } from '../components/AnnouncementModal';
import { AutoSpeakModal } from '../components/AutoSpeakModal';
import { NoticeSpeechModal } from '../components/NoticeSpeechModal';
import { BulkSoundModal } from '../components/BulkSoundModal';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LiveFeeds } from '../pages/LiveFeeds';
import { CampaignsPage } from '../pages/Campaigns';
import { Dashboard } from '../pages/Dashboard';
import { PermissionProvider } from '../context/PermissionContext';
import { parseBulkDispatchResult, parseNoticeSpeechResponse } from '../utils/dispatchResults';
import { AuthUser, Campaign, Department, MediaItem, Screen, UserPermissions } from '../types';

function makeFullPerms(): UserPermissions {
  return {
    tabs: {
      dashboard: true,
      floorOverview: true,
      emergency: true,
      screens: true,
      liveFeeds: true,
      reconciliation: true,
      departments: true,
      media: true,
      playlists: true,
      campaigns: true,
      audit: true,
      settings: true,
    },
    innerTabs: {
      floorOverview: { overview: true, manageFloors: true, editDepartments: true },
      campaigns: { active: true, scheduled: true, paused: true, expired: true },
      settings: { general: true, hospital: true, tv: true, queue: true, network: true, notifications: true },
    },
    actions: {
      header: { tvStatusBadge: true, broadcastAllTvsBtn: true, pairNewTvBtn: true },
      dashboard: {
        viewKpis: true,
        oneClickBroadcastBtn: true,
        pairNewTvBtn: true,
        broadcastWidget: true,
        broadcastAllTvsTarget: true,
        broadcastDeptTarget: true,
        broadcastScreenTarget: true,
        liveSystemStatusPanel: true,
        viewLiveFeedsLink: true,
        viewScreenOverview: true,
        quickControls: true,
        screenManageLink: true,
      },
      floors: {
        create: true,
        rename: true,
        reorder: true,
        delete: true,
        inlineChangeDepartmentFloor: true,
        editDepartmentBtn: true,
      },
      emergency: {
        broadcastAllTvs: true,
        broadcastScoped: true,
        dismissScoped: true,
        dismissAll: true,
        severityControls: true,
        targetScopeControls: true,
        durationAndLanguageControls: true,
        audioControls: true,
        speakStopVoice: true,
        viewHistory: true,
      },
      screens: {
        toggleViewMode: true,
        pairNew: true,
        viewDetail: true,
        openPublicDisplayLink: true,
        openHmsLink: true,
        editNameLocation: true,
        editDepartment: true,
        editQueueUrl: true,
        editRotation: true,
        editStaleThreshold: true,
        editPlaybackOverride: true,
        togglePause: true,
        togglePower: true,
        controlSound: true,
        controlSoundAllTvs: true,
        speakTemplate: true,
        manageAutoSpeak: true,
        makeAnnouncement: true,
        announceAllTvs: true,
        cmdSync: true,
        cmdReloadQueue: true,
        cmdPlayQueue: true,
        cmdPlayAd: true,
        cmdRestartPlayer: true,
        cmdClearCache: true,
        cmdSnapshot: true,
        cmdTestPacket: true,
        cmdMinimizeApp: true,
        cmdBringToFront: true,
        perScreenEmergency: true,
        viewCommandHistory: true,
        unpair: true,
        delete: true,
      },
      liveFeeds: {
        refresh: true,
        captureSnapshot: true,
        fullscreenPreview: true,
        controlScreen: true,
        openScreenDetail: true,
      },
      reconciliation: { checkTelemetry: true, syncSingleScreen: true, syncAllOutdated: true },
      departments: {
        add: true,
        viewDetail: true,
        openQueueLink: true,
        editBasicInfo: true,
        editDoctorName: true,
        editQueueUrl: true,
        changeFloor: true,
        editVisitingHours: true,
        createEditLeave: true,
        endLeave: true,
        delete: true,
      },
      media: { preview: true, upload: true, delete: true },
      playlists: { create: true, edit: true, delete: true, setDefault: true },
      campaigns: {
        create: true,
        edit: true,
        togglePause: true,
        duplicate: true,
        delete: true,
        globalBroadcast: true,
        targetAllTvs: true,
        targetDepartments: true,
        targetScreens: true,
        scheduleAndPriorityFields: true,
      },
      audit: { filterAndSearch: true },
      settings: {
        editGeneral: true,
        editHospitalInfo: true,
        editTvPolicy: true,
        editQueueThreshold: true,
        applyStaleThresholdToAll: true,
        testConnection: true,
        editNotifications: true,
      },
    },
    scopes: {
      departments: { mode: 'all', all: true, ids: [] },
      screens: { mode: 'all', all: true, ids: [] },
      media: { mode: 'all', all: true, ids: [] },
      playlists: { mode: 'all', all: true, ids: [] },
      campaigns: { mode: 'all', all: true, ids: [] },
    },
  };
}

const SA_USER: AuthUser = {
  userId: 'SUPER_ADMIN',
  email: 'admin@jjm.org',
  name: 'Super Admin',
  role: 'super_admin',
  isSuperAdmin: true,
  canChangeOwnPassword: true,
  permissions: makeFullPerms(),
};

const sampleDepts: Department[] = [
  {
    id: 'DEPT-1',
    name: 'Cardiology',
    code: 'CARD01',
    floorId: 'FL-1',
    floor: 'Ground Floor',
    doctorName: 'Dr. Sharma',
    description: '',
    defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD01',
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const sampleScreens: Screen[] = [
  {
    id: 'SCR-ON-1',
    name: 'OPD TV Online',
    code: 'TV01',
    departmentId: 'DEPT-1',
    location: 'Hall A',
    queueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD01',
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    lastHeartbeat: '2026-12-01T00:00:00Z',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-1',
    playerVersion: '2.1.0',
    ttsHindiAvailable: true,
    ttsEnglishAvailable: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'SCR-OFF-2',
    name: 'OPD TV Offline',
    code: 'TV02',
    departmentId: 'DEPT-1',
    location: 'Hall B',
    queueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD01',
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'offline',
    healthStatus: 'OFFLINE',
    lastHeartbeat: null,
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-2',
    playerVersion: '2.1.0',
    ttsHindiAvailable: false,
    ttsEnglishAvailable: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'SCR-FAIL-3',
    name: 'OPD TV Failed',
    code: 'TV03',
    departmentId: 'DEPT-1',
    location: 'Hall C',
    queueUrl: 'https://hms.jjmhospitalkashipur.com/qd/CARD01',
    targetConfigVersion: 1,
    appliedConfigVersion: 1,
    mediaManifestVersion: 1,
    status: 'active',
    connectionStatus: 'online',
    healthStatus: 'ONLINE',
    lastHeartbeat: '2026-12-01T00:00:00Z',
    currentContent: 'queue',
    currentCampaignId: null,
    playlistId: null,
    deviceToken: 'tok-3',
    playerVersion: '2.1.0',
    ttsHindiAvailable: true,
    ttsEnglishAvailable: false,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const mixedBackendResponse = {
  success: true,
  summary: {
    total: 3,
    applied: 1,
    pendingOffline: 1,
    failed: 1,
    mutedCount: 1,
  },
  warning: '1 target TV(s) are currently muted.',
  results: [
    { screenId: 'SCR-ON-1', screenName: 'OPD TV Online', status: 'applied' },
    {
      screenId: 'SCR-OFF-2',
      screenName: 'OPD TV Offline',
      status: 'pending-offline',
      message: 'TV is offline (announcement expires in 60s).',
      voiceWarning: 'Hindi voice not installed on TV',
    },
    {
      screenId: 'SCR-FAIL-3',
      screenName: 'OPD TV Failed',
      status: 'failed',
      message: 'Socket dispatch error',
    },
  ],
};

describe('Shared dispatch parser', () => {
  it('parses canonical backend { success, summary, results } payload', () => {
    const parsed = parseBulkDispatchResult(mixedBackendResponse);
    expect(parsed.summary).toEqual({
      total: 3,
      applied: 1,
      pendingOffline: 1,
      failed: 1,
      mutedCount: 1,
    });
    expect(parsed.warning).toBe('1 target TV(s) are currently muted.');
    expect(parsed.results).toHaveLength(3);
    expect(parsed.results[2].message).toBe('Socket dispatch error');
  });

  it('derives summary counts safely when summary or results are missing', () => {
    const partial = parseBulkDispatchResult({
      success: true,
      results: [
        { screenId: 'S1', screenName: 'TV 1', status: 'applied' },
        { screenId: 'S2', screenName: 'TV 2', status: 'pending-offline' },
      ],
    });
    expect(partial.summary).toEqual({ total: 2, applied: 1, pendingOffline: 1, failed: 0 });

    const empty = parseBulkDispatchResult({ success: true });
    expect(empty.summary).toEqual({ total: 0, applied: 0, pendingOffline: 0, failed: 0 });
    expect(empty.results).toEqual([]);
  });

  it('parses flat GET /departments/:id/notice-speech response safely', () => {
    const flat = parseNoticeSpeechResponse({
      success: true,
      departmentId: 'DEPT-1',
      status: 'ON_LEAVE',
      speechTextHindi: 'डॉ. शर्मा छुट्टी पर हैं।',
      speechTextEnglish: 'Dr. Sharma is on leave.',
      autoSpeechTextHindi: 'डॉ. शर्मा छुट्टी पर हैं।',
      autoSpeechTextEnglish: 'Dr. Sharma is on leave.',
      isCustom: false,
    });
    expect(flat.status).toBe('ON_LEAVE');
    expect(flat.speechTextHindi).toBe('डॉ. शर्मा छुट्टी पर हैं।');
    expect(flat.speechTextEnglish).toBe('Dr. Sharma is on leave.');
    expect(flat.isCustom).toBe(false);
  });
});

describe('Speech, Announcement, Auto-Speak & Sound modals against real backend shapes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { targetType: 'all' as const, targetId: undefined, targetName: 'All Hospital TVs' },
    { targetType: 'floor' as const, targetId: 'FL-1', targetName: 'Ground Floor' },
    { targetType: 'department' as const, targetId: 'DEPT-1', targetName: 'Cardiology' },
    { targetType: 'single' as const, targetId: 'SCR-ON-1', targetName: 'OPD TV Online' },
  ])(
    'AnnouncementModal Speak Announcement & Stop Speech render mixed TV results without crashing ($targetType)',
    async ({ targetType, targetId, targetName }) => {
      const user = userEvent.setup();
      const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
        if (url === '/screens/announcements') {
          return { data: mixedBackendResponse };
        }
        if (url === '/screens/bulk/stop-speech') {
          return { data: { success: true, stoppedCount: 2 } };
        }
        throw new Error(`Unexpected POST ${url}`);
      });

      render(
        <AnnouncementModal
          isOpen
          onClose={vi.fn()}
          targetType={targetType}
          targetId={targetId}
          targetName={targetName}
          departmentIds={targetType === 'floor' ? ['DEPT-1'] : undefined}
          screens={sampleScreens}
        />
      );

      const textboxes = screen.getAllByRole('textbox');
      await user.type(textboxes[0], 'टोकन नंबर 5 आएं');
      await user.type(textboxes[1], 'Token number 5 please come in');

      await user.click(screen.getByRole('button', { name: /Speak Announcement/i }));

      await waitFor(() => {
        expect(screen.getByText('Delivery Results')).toBeInTheDocument();
      });
      expect(screen.getByText(/Applied:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Pending \(Offline\):\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Failed:\s*1/i)).toBeInTheDocument();
      expect(screen.getAllByText('OPD TV Online').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('OPD TV Offline').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Failed: Socket dispatch error/i)).toBeInTheDocument();
      expect(screen.getByText(/Hindi voice not installed on TV/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Stop Speech/i }));
      await waitFor(() => {
        expect(screen.getByText(/Stop speech sent to 2 online TV\(s\)/i)).toBeInTheDocument();
      });
      expect(postSpy).toHaveBeenCalledWith('/screens/announcements', expect.objectContaining({ targetType }));
      expect(postSpy).toHaveBeenCalledWith('/screens/bulk/stop-speech', expect.objectContaining({ targetType }));
    }
  );

  it('NoticeSpeechModal loads flat GET shape, saves custom text, speaks mixed results, and stops speech', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        departmentId: 'DEPT-1',
        status: 'ON_LEAVE',
        speechTextHindi: 'ऑटो हिंदी टेक्स्ट',
        speechTextEnglish: 'Auto English text',
        autoSpeechTextHindi: 'ऑटो हिंदी टेक्स्ट',
        autoSpeechTextEnglish: 'Auto English text',
        isCustom: false,
      },
    });
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
      if (url === '/departments/DEPT-1/notice-speech') {
        return { data: { success: true, isCustom: true } };
      }
      if (url === '/departments/DEPT-1/speak-notice') {
        return { data: mixedBackendResponse };
      }
      if (url === '/departments/DEPT-1/stop-notice') {
        return { data: { success: true, stoppedCount: 1 } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    render(
      <NoticeSpeechModal
        isOpen
        onClose={vi.fn()}
        departmentId="DEPT-1"
        departmentName="Cardiology"
        screens={sampleScreens}
      />
    );

    const boxes = await screen.findAllByRole('textbox');
    expect((boxes[0] as HTMLTextAreaElement).value).toBe('ऑटो हिंदी टेक्स्ट');
    expect((boxes[1] as HTMLTextAreaElement).value).toBe('Auto English text');

    await user.clear(boxes[1]);
    await user.type(boxes[1], 'Edited English notice');
    await user.click(screen.getByRole('button', { name: /Save as Notice Speech/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/departments/DEPT-1/notice-speech', {
        resetToAuto: false,
        textHindi: 'ऑटो हिंदी टेक्स्ट',
        textEnglish: 'Edited English notice',
      });
    });

    await user.click(screen.getByRole('button', { name: /Speak Now/i }));
    await waitFor(() => {
      expect(screen.getByText('Speech Delivery Results')).toBeInTheDocument();
    });
    expect(screen.getByText(/Applied:\s*1/i)).toBeInTheDocument();
    expect(screen.getByText(/Pending \(Offline\):\s*1/i)).toBeInTheDocument();
    expect(screen.getByText(/Failed:\s*1/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Stop Speech/i }));
    await waitFor(() => {
      expect(screen.getByText(/Stop speech sent to 1 online TV\(s\)/i)).toBeInTheDocument();
    });
  });

  it.each([
    { targetType: 'all' as const, targetId: undefined, targetName: 'All Hospital TVs' },
    { targetType: 'floor' as const, targetId: 'FL-1', targetName: 'Ground Floor' },
    { targetType: 'department' as const, targetId: 'DEPT-1', targetName: 'Cardiology' },
  ])(
    'AutoSpeakModal bulk Save Settings renders mixed results without crashing ($targetType)',
    async ({ targetType, targetId, targetName }) => {
      const user = userEvent.setup();
      const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: mixedBackendResponse });

      render(
        <AutoSpeakModal
          isOpen
          onClose={vi.fn()}
          targetType={targetType}
          targetId={targetId}
          targetName={targetName}
          departmentIds={targetType === 'floor' ? ['DEPT-1'] : undefined}
          screens={sampleScreens}
        />
      );

      await user.click(screen.getByRole('button', { name: /Save Settings/i }));

      await waitFor(() => {
        expect(screen.getByText('Per-TV Update Results')).toBeInTheDocument();
      });
      expect(screen.getByText(/Applied:\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Pending \(Offline\):\s*1/i)).toBeInTheDocument();
      expect(screen.getByText(/Failed:\s*1/i)).toBeInTheDocument();
      expect(postSpy).toHaveBeenCalledWith(
        '/screens/bulk/auto-speak',
        expect.objectContaining({ targetType, enabled: true })
      );
    }
  );

  it('AutoSpeakModal single-screen distinguishes online command sent vs offline queued', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: { success: true, screen: sampleScreens[1], command: null },
    });

    render(
      <AutoSpeakModal
        isOpen
        onClose={vi.fn()}
        targetType="single"
        targetId="SCR-OFF-2"
        targetName="OPD TV Offline"
        screens={sampleScreens}
      />
    );

    await user.click(screen.getByRole('button', { name: /Save Settings/i }));
    await waitFor(() => {
      expect(screen.getByText(/TV is offline and will apply on reconnect/i)).toBeInTheDocument();
    });
  });

  it('BulkSoundModal renders mixed TV sound results across department/floor/all', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'post').mockResolvedValue({ data: mixedBackendResponse });

    render(
      <BulkSoundModal
        isOpen
        onClose={vi.fn()}
        targetType="floor"
        targetId="FL-1"
        targetName="Ground Floor"
        departmentIds={['DEPT-1']}
        screens={sampleScreens}
      />
    );

    await user.click(screen.getByRole('button', { name: /Apply to 3 TVs/i }));
    await waitFor(() => {
      expect(screen.getByText('Sound Settings Dispatched')).toBeInTheDocument();
    });
    expect(screen.getByText('Per-TV Results (3)')).toBeInTheDocument();
  });
});

describe('LiveFeeds Refresh & ErrorBoundary', () => {
  it('LiveFeeds Refresh calls onRefresh with zero arguments (never passes MouseEvent)', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    render(
      <PermissionProvider
        user={SA_USER}
        registry={[]}
        templates={[]}
        accessDeniedMessage={null}
        clearAccessDenied={vi.fn()}
        logout={vi.fn()}
        refreshAuth={async () => SA_USER}
      >
        <LiveFeeds
          screens={sampleScreens}
          departments={sampleDepts}
          campaigns={[]}
          playlists={[]}
          media={[]}
          currentUser={SA_USER}
          onRefresh={onRefresh}
          onOpenGlobalModal={vi.fn()}
          onSelectScreen={vi.fn()}
        />
      </PermissionProvider>
    );

    await user.click(screen.getByRole('button', { name: /Refresh/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledWith();
  });

  it('Page ErrorBoundary isolates crash, keeps sidebar usable, and resets on route change', async () => {
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ThrowingPage: React.FC<{ shouldThrow: boolean }> = ({ shouldThrow }) => {
      if (shouldThrow) throw new Error('Simulated page crash');
      return <div>Healthy Page Content</div>;
    };

    const { rerender } = render(
      <div>
        <aside>Sidebar Navigation</aside>
        <ErrorBoundary resetKey="route-a" scopeLabel="Live Feeds">
          <ThrowingPage shouldThrow />
        </ErrorBoundary>
      </div>
    );

    expect(screen.getByText('Sidebar Navigation')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong in Live Feeds')).toBeInTheDocument();
    expect(screen.getByText('Simulated page crash')).toBeInTheDocument();

    rerender(
      <div>
        <aside>Sidebar Navigation</aside>
        <ErrorBoundary resetKey="route-b" scopeLabel="Dashboard">
          <ThrowingPage shouldThrow={false} />
        </ErrorBoundary>
      </div>
    );

    expect(screen.getByText('Healthy Page Content')).toBeInTheDocument();
    consoleErr.mockRestore();
  });

  it('Modal ErrorBoundary catches modal crash and closes cleanly via Close button', async () => {
    const user = userEvent.setup();
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();
    const ThrowingModal: React.FC = () => {
      throw new Error('Simulated modal crash');
    };

    render(
      <ErrorBoundary isModal resetKey="modal-1" scopeLabel="Announcement" onClose={onClose}>
        <ThrowingModal />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong in Announcement')).toBeInTheDocument();
    await user.click(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    consoleErr.mockRestore();
  });
});

describe('Campaign Target Scope Isolation (Create, Edit, Dashboard)', () => {
  const depts: Department[] = [
    {
      id: '58862b78-5b9f-4dd0-a3f0-e112982ff576',
      name: 'Pediatrics',
      code: 'DOC038',
      floor: 'Ground Floor',
      doctorName: 'Dr. Ped',
      description: '',
      defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/DOC038',
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: '69f7df4d-1178-44a0-85d9-e788bc3eae2b',
      name: 'Cardiology',
      code: 'DOC040',
      floor: 'First Floor',
      doctorName: 'Dr. Cardio',
      description: '',
      defaultQueueUrl: 'https://hms.jjmhospitalkashipur.com/qd/DOC040',
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const screensList: Screen[] = [
    {
      ...sampleScreens[0],
      id: 'SCR-PED-1',
      name: 'Pediatrics TV',
      code: 'SCR-PED-1',
      departmentId: depts[0].id,
      location: 'Ground Floor',
    },
    {
      ...sampleScreens[0],
      id: 'SCR-CARD-1',
      name: 'Cardiology TV',
      code: 'SCR-CARD-1',
      departmentId: depts[1].id,
      location: 'First Floor',
    },
  ];

  const mediaList: MediaItem[] = [
    {
      id: 'MED-1',
      title: 'Cardio Camp Banner',
      type: 'image',
      url: '/uploads/media/banner.jpg',
      fileSize: 1000,
      duration: 15,
      tags: [],
      category: 'General',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  it('CampaignsPage creates and edits Single Screen / Department targets without leaking All TVs', async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } });
    const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({ data: { success: true } });

    const existingGlobalCamp: Campaign = {
      id: 'CAMP-1',
      name: 'Global Ad',
      description: '',
      type: 'global',
      contentType: 'single_image_only',
      targetIds: ['all'],
      mediaId: 'MED-1',
      mediaUrl: '/uploads/media/banner.jpg',
      priority: 70,
      intervalMinutes: 5,
      displayDurationSeconds: 15,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    };

    render(
      <PermissionProvider
        user={SA_USER}
        registry={[]}
        templates={[]}
        accessDeniedMessage={null}
        clearAccessDenied={vi.fn()}
        logout={vi.fn()}
        refreshAuth={async () => SA_USER}
      >
        <CampaignsPage
          campaigns={[existingGlobalCamp]}
          media={mediaList}
          departments={depts}
          screens={screensList}
          onOpenGlobalModal={vi.fn()}
          onRefresh={vi.fn()}
        />
      </PermissionProvider>
    );

    // 1. Edit existing All TVs campaign -> change to Single Screen (Cardiology TV)
    await user.click(screen.getByTitle('Edit Campaign'));
    await user.click(screen.getByRole('button', { name: 'Single Screen' }));

    const pedCheckbox = screen.getByLabelText(/Pediatrics TV/i) as HTMLInputElement;
    const cardCheckbox = screen.getByLabelText(/Cardiology TV/i) as HTMLInputElement;
    if (pedCheckbox.checked) await user.click(pedCheckbox);
    if (!cardCheckbox.checked) await user.click(cardCheckbox);

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        '/campaigns/CAMP-1',
        expect.objectContaining({
          type: 'screen',
          targetIds: ['SCR-CARD-1'],
        })
      );
    });

    // 2. Create Department campaign (Cardiology)
    await user.click(screen.getByRole('button', { name: /Create Campaign/i }));
    await user.type(screen.getByPlaceholderText(/Free Cardiology Checkup Camp/i), 'Dept Ad');
    await user.click(screen.getByRole('button', { name: 'Department' }));

    const pedDeptChk = screen.getByLabelText(/Pediatrics \(DOC038\)/i) as HTMLInputElement;
    const cardDeptChk = screen.getByLabelText(/Cardiology \(DOC040\)/i) as HTMLInputElement;
    if (pedDeptChk.checked) await user.click(pedDeptChk);
    if (!cardDeptChk.checked) await user.click(cardDeptChk);

    await user.click(screen.getByRole('button', { name: 'Publish Campaign' }));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/campaigns',
        expect.objectContaining({
          type: 'department',
          targetIds: [depts[1].id],
        })
      );
    });
  });

  it('Dashboard switches Department -> Single Screen cleanly without leaking previous Department ID', async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } });

    render(
      <PermissionProvider
        user={SA_USER}
        registry={[]}
        templates={[]}
        accessDeniedMessage={null}
        clearAccessDenied={vi.fn()}
        logout={vi.fn()}
        refreshAuth={async () => SA_USER}
      >
        <Dashboard
          screens={screensList}
          departments={depts}
          media={mediaList}
          campaigns={[]}
          currentUser={SA_USER}
          onSelectScreen={vi.fn()}
          onOpenPairModal={vi.fn()}
          onOpenGlobalModal={vi.fn()}
          onRefresh={vi.fn()}
        />
      </PermissionProvider>
    );

    // Pick Department -> select Cardiology, then switch to Single Screen -> must clear dept ID and target SCR-PED-1
    await user.click(screen.getByRole('button', { name: 'Department' }));
    const cardDeptChk = screen.getByLabelText(/Cardiology \(DOC040\)/i) as HTMLInputElement;
    if (!cardDeptChk.checked) await user.click(cardDeptChk);

    await user.click(screen.getByRole('button', { name: 'Single Screen' }));
    await user.click(screen.getByRole('button', { name: /Create Broadcast/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/campaigns',
        expect.objectContaining({
          type: 'screen',
          targetIds: ['SCR-PED-1'],
        })
      );
    });
  });
});
