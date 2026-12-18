import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { Dashboard } from './pages/Dashboard';
import { ScreensPage } from './pages/Screens';
import { DepartmentsPage } from './pages/Departments';
import { MediaLibraryPage } from './pages/MediaLibrary';
import { PlaylistsPage } from './pages/Playlists';
import { CampaignsPage } from './pages/Campaigns';
import { AuditLogsPage } from './pages/AuditLogs';
import { LiveFeeds } from './pages/LiveFeeds';
import { EmergencyAnnouncements } from './pages/EmergencyAnnouncements';
import { DeploymentReconciliation } from './pages/DeploymentReconciliation';
import { SettingsPage } from './pages/Settings';
import { FloorOverview } from './pages/FloorOverview';
import { UsersPage } from './pages/UsersPage';
import { Login } from './pages/Login';
import { PublicDisplayView } from './pages/PublicDisplayView';
import { PairScreenModal } from './components/PairScreenModal';
import { ScreenDetailModal } from './components/ScreenDetailModal';
import { OneClickGlobalModal } from './components/OneClickGlobalModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PermissionProvider, usePermissions } from './context/PermissionContext';
import {
  Screen,
  Department,
  Floor,
  MediaItem,
  Playlist,
  Campaign,
  AuditLog,
  AppSettings,
  AuthUser,
  PermissionRegistryEntry,
  PermissionTemplateEntry,
} from './types';
import { api, clearAdminToken, getAdminToken, getStoredAuthUser, setStoredAuthUser } from './services/api';
import { getSocket, disconnectSocket } from './services/socket';
import {
  AdminPageId,
  CampaignTabId,
  FloorOverviewTabId,
  ParsedAdminRoute,
  SettingsTabId,
  UsersEditorTabId,
  buildAdminPath,
  parseAdminLocation,
} from './utils/adminRoutes';
import {
  canAccessPage as checkCanAccessPage,
  getAllowedInnerTabs as resolveAllowedInnerTabs,
  getFirstAllowedRoute as resolveFirstAllowedRoute,
  normalizePermissions,
} from './utils/permissions';

export const App: React.FC = () => {
  // Public Display Screen Route Check (e.g. /display/SCR-DOC038 or ?display=SCR-DOC038)
  const [displayScreenId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const path = window.location.pathname;
    if (path.startsWith('/display/')) {
      const id = path.replace('/display/', '').trim();
      if (id) return id;
    }
    const params = new URLSearchParams(window.location.search);
    return params.get('display');
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      return !!getAdminToken();
    } catch {
      return false;
    }
  });
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => getStoredAuthUser());
  const [permissionRegistry, setPermissionRegistry] = useState<PermissionRegistryEntry[]>([]);
  const [permissionTemplates, setPermissionTemplates] = useState<PermissionTemplateEntry[]>([]);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [usersUnsavedChanges, setUsersUnsavedChanges] = useState(false);
  const [authLoading, setAuthLoading] = useState<boolean>(() => {
    try {
      return !!getAdminToken() && !getStoredAuthUser();
    } catch {
      return false;
    }
  });

  const [route, setRoute] = useState<ParsedAdminRoute>(() =>
    typeof window !== 'undefined' ? parseAdminLocation(window.location.pathname) : parseAdminLocation('/dashboard')
  );
  const activeTab = route.page;

  const navigateTo = useCallback(
    (
      page: AdminPageId,
      subTab?: string | null,
      options?: { replace?: boolean; userId?: string | null; usersTab?: UsersEditorTabId | null; skipUnsavedGuard?: boolean }
    ) => {
      if (
        !options?.skipUnsavedGuard &&
        usersUnsavedChanges &&
        route.page === 'users' &&
        page !== 'users'
      ) {
        if (!window.confirm('You have unsaved permission changes. Leave without saving?')) {
          return;
        }
        setUsersUnsavedChanges(false);
      }
      const nextPath = buildAdminPath(page, subTab, {
        userId: options?.userId,
        usersTab: options?.usersTab,
      });
      const parsed = parseAdminLocation(nextPath);
      setRoute(parsed);
      if (typeof window !== 'undefined' && window.location.pathname !== parsed.canonicalPath) {
        if (options?.replace) {
          window.history.replaceState(null, '', parsed.canonicalPath);
        } else {
          window.history.pushState(null, '', parsed.canonicalPath);
        }
      }
    },
    [route.page, usersUnsavedChanges]
  );

  useEffect(() => {
    if (displayScreenId) return;
    const handlePopState = () => {
      setRoute(parseAdminLocation(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [displayScreenId]);

  useEffect(() => {
    if (displayScreenId || !isAuthenticated) return;
    if (
      route.isUnknownPath ||
      route.isUnknownSubTab ||
      window.location.pathname === '/' ||
      window.location.pathname !== route.canonicalPath
    ) {
      window.history.replaceState(null, '', route.canonicalPath);
    }
  }, [displayScreenId, isAuthenticated, route]);

  const [screens, setScreens] = useState<Screen[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [hasActiveEmergency, setHasActiveEmergency] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  // Modals state
  const [isPairModalOpen, setIsPairModalOpen] = useState(false);
  const [isGlobalModalOpen, setIsGlobalModalOpen] = useState(false);
  const [selectedScreen, setSelectedScreen] = useState<Screen | null>(null);

  const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFocusSyncRef = useRef<number>(0);

  const handleLogout = useCallback(() => {
    try {
      api.post('/auth/logout').catch(() => {});
      clearAdminToken();
      disconnectSocket();
    } catch {}
    setCurrentUser(null);
    setPermissionRegistry([]);
    setPermissionTemplates([]);
    setAccessDeniedMessage(null);
    setUsersUnsavedChanges(false);
    setAuthLoading(false);
    setIsAuthenticated(false);
    setScreens([]);
    setDepartments([]);
    setFloors([]);
    setMedia([]);
    setPlaylists([]);
    setCampaigns([]);
    setAuditLogs([]);
    setAppSettings(null);
    setHasActiveEmergency(false);
    setIsPairModalOpen(false);
    setIsGlobalModalOpen(false);
    setSelectedScreen(null);
  }, []);

  const refreshAuthUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const res = await api.get('/auth/me');
      if (res.data?.success && res.data.user) {
        const u: AuthUser = {
          ...res.data.user,
          permissions: normalizePermissions(res.data.user.permissions),
        };
        setCurrentUser(u);
        setStoredAuthUser(u);
        if (Array.isArray(res.data.registry)) {
          setPermissionRegistry(res.data.registry);
        }
        if (Array.isArray(res.data.templates)) {
          setPermissionTemplates(res.data.templates);
        }
        return u;
      }
    } catch (err: any) {
      if (err?.response?.status === 401) {
        handleLogout();
      }
    }
    return null;
  }, [handleLogout]);

  const isValidAuthUserOverride = (candidate: unknown): candidate is AuthUser => {
    if (!candidate || typeof candidate !== 'object') return false;
    const rec = candidate as Record<string, unknown>;
    return (
      typeof rec.permissions === 'object' &&
      rec.permissions !== null &&
      'tabs' in (rec.permissions as Record<string, unknown>)
    );
  };

  // Independent, fault-isolated endpoint fetching (a single 403 never breaks other sections or logs out)
  const fetchData = useCallback(
    async (userOverride?: AuthUser | null) => {
      const activeUser = isValidAuthUserOverride(userOverride) ? userOverride : currentUser;
      if (!activeUser?.permissions?.tabs) return;

      const sa = activeUser.isSuperAdmin;
      const t = activeUser.permissions.tabs;
      const f = activeUser.permissions.innerTabs.floorOverview;
      const eAct = activeUser.permissions.actions.emergency;

      const allowScreens = Boolean(
        sa ||
          t.screens ||
          t.liveFeeds ||
          t.reconciliation ||
          t.dashboard ||
          t.campaigns ||
          activeUser.permissions.actions.header.tvStatusBadge ||
          (t.floorOverview && f.overview) ||
          (t.emergency && eAct.broadcastScoped)
      );
      const allowDepts = Boolean(
        sa ||
          t.departments ||
          t.screens ||
          t.liveFeeds ||
          t.reconciliation ||
          t.dashboard ||
          t.campaigns ||
          activeUser.permissions.actions.header.pairNewTvBtn ||
          (t.floorOverview && (f.overview || f.editDepartments)) ||
          (t.emergency && eAct.broadcastScoped)
      );
      const allowFloors = Boolean(
        sa ||
          t.floorOverview ||
          t.departments ||
          t.screens ||
          activeUser.permissions.actions.header.pairNewTvBtn ||
          activeUser.permissions.actions.dashboard.pairNewTvBtn
      );
      const allowMedia = Boolean(
        sa ||
          t.media ||
          t.playlists ||
          t.campaigns ||
          activeUser.permissions.actions.header.broadcastAllTvsBtn ||
          (t.dashboard &&
            (activeUser.permissions.actions.dashboard.broadcastWidget ||
              activeUser.permissions.actions.dashboard.oneClickBroadcastBtn))
      );
      const allowPlaylists = Boolean(sa || t.playlists || t.campaigns || t.departments);
      const allowCampaigns = Boolean(sa || t.campaigns || t.dashboard || t.screens);
      const allowAudit = Boolean(sa || t.audit);
      const allowEmergency = Boolean(sa || t.emergency || t.dashboard || t.liveFeeds || t.screens);
      const allowSettings = Boolean(sa || t.settings || t.media || t.campaigns || t.liveFeeds);

      const loadOne = async (
        enabled: boolean,
        url: string,
        onOk: (data: any) => void,
        onClear?: () => void
      ) => {
        if (!enabled) {
          onClear?.();
          return;
        }
        try {
          const res = await api.get(url);
          if (res.data?.success) {
            onOk(res.data);
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 403) {
            onClear?.();
          }
        }
      };

      await Promise.allSettled([
        loadOne(allowScreens, '/screens', (d) => setScreens(d.screens || []), () => setScreens([])),
        loadOne(allowDepts, '/departments', (d) => setDepartments(d.departments || []), () => setDepartments([])),
        loadOne(allowFloors, '/floors', (d) => setFloors(d.floors || []), () => setFloors([])),
        loadOne(allowMedia, '/media', (d) => setMedia(d.media || []), () => setMedia([])),
        loadOne(allowPlaylists, '/playlists', (d) => setPlaylists(d.playlists || []), () => setPlaylists([])),
        loadOne(allowCampaigns, '/campaigns', (d) => setCampaigns(d.campaigns || []), () => setCampaigns([])),
        loadOne(allowAudit, '/audit-logs', (d) => setAuditLogs(d.logs || []), () => setAuditLogs([])),
        loadOne(
          allowEmergency,
          '/emergency',
          (d) => setHasActiveEmergency(Boolean(d.announcement?.isActive)),
          () => setHasActiveEmergency(false)
        ),
        loadOne(
          allowSettings,
          '/settings',
          (d) => {
            if (d.settings) setAppSettings(d.settings);
          },
          () => setAppSettings(null)
        ),
      ]);
    },
    [currentUser]
  );

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  const handleRefreshAll = useCallback(() => {
    void fetchDataRef.current();
  }, []);

  // Global 401 & 403 listeners, live socket permission updates, and window focus re-validation
  useEffect(() => {
    if (!isAuthenticated) return;

    let cancelled = false;
    (async () => {
      if (!currentUser) setAuthLoading(true);
      const freshUser = await refreshAuthUser();
      if (!cancelled) {
        setAuthLoading(false);
        if (freshUser) {
          await fetchDataRef.current(freshUser);
        }
      }
    })();

    const handleAuthExpired = () => handleLogout();
    const handleForbidden = (ev: Event) => {
      const custom = ev as CustomEvent<string>;
      setAccessDeniedMessage(custom.detail || 'You do not have access');
    };
    window.addEventListener('jjm:auth:expired', handleAuthExpired);
    window.addEventListener('jjm:auth:forbidden', handleForbidden);

    const syncOnFocus = async () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 2000) return;
      lastFocusSyncRef.current = now;
      const updated = await refreshAuthUser();
      if (updated) {
        await fetchDataRef.current(updated);
      }
    };
    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', syncOnFocus);

    const socket = getSocket();

    const debouncedFetch = () => {
      if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
      fetchDebounceRef.current = setTimeout(() => {
        fetchDataRef.current();
      }, 2000);
    };

    const handleFloorsChanged = () => {
      fetchDataRef.current();
    };
    const handleDeptsChanged = () => {
      fetchDataRef.current();
    };

    const handlePermissionsUpdated = async () => {
      const updated = await refreshAuthUser();
      if (updated) {
        await fetchDataRef.current(updated);
      }
    };

    socket.on('screens:changed', debouncedFetch);
    socket.on('floors:changed', handleFloorsChanged);
    socket.on('departments:changed', handleDeptsChanged);
    socket.on('auth:permissions_updated', handlePermissionsUpdated);
    socket.on('auth:session_revoked', handleLogout);

    socket.on('screen:status_change', ({ screenId, status, healthStatus }) => {
      setScreens((prev) =>
        prev.map((s) => (s.id === screenId ? { ...s, connectionStatus: status, healthStatus: healthStatus || s.healthStatus } : s))
      );
    });

    socket.on('screen:heartbeat_received', ({ screenId, currentContent, healthStatus, appliedConfigVersion, targetConfigVersion }) => {
      setScreens((prev) =>
        prev.map((s) =>
          s.id === screenId
            ? {
                ...s,
                connectionStatus: 'online',
                lastHeartbeat: new Date().toISOString(),
                currentContent: currentContent || s.currentContent,
                healthStatus: healthStatus || s.healthStatus,
                appliedConfigVersion: appliedConfigVersion ?? s.appliedConfigVersion,
                targetConfigVersion: targetConfigVersion ?? s.targetConfigVersion,
              }
            : s
        )
      );
    });

    socket.on('emergency:broadcast', () => {
      setHasActiveEmergency(true);
    });
    socket.on('emergency:dismiss', () => {
      setHasActiveEmergency(false);
    });

    return () => {
      cancelled = true;
      window.removeEventListener('jjm:auth:expired', handleAuthExpired);
      window.removeEventListener('jjm:auth:forbidden', handleForbidden);
      window.removeEventListener('focus', syncOnFocus);
      document.removeEventListener('visibilitychange', syncOnFocus);
      socket.off('screens:changed', debouncedFetch);
      socket.off('floors:changed', handleFloorsChanged);
      socket.off('departments:changed', handleDeptsChanged);
      socket.off('auth:permissions_updated', handlePermissionsUpdated);
      socket.off('auth:session_revoked', handleLogout);
      socket.off('screen:status_change');
      socket.off('screen:heartbeat_received');
      socket.off('emergency:broadcast');
      socket.off('emergency:dismiss');
      if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
    };
  }, [isAuthenticated, handleLogout, refreshAuthUser]);

  // Immediately close any open global modal that is no longer permitted after live permission update
  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.isSuperAdmin) return;

    const a = currentUser.permissions.actions;
    const canPairAny = Boolean(
      (currentUser.permissions.tabs.screens && a.screens.pairNew) ||
        a.header.pairNewTvBtn ||
        (currentUser.permissions.tabs.dashboard && a.dashboard.pairNewTvBtn)
    );
    if (isPairModalOpen && !canPairAny) {
      setIsPairModalOpen(false);
    }

    const canGlobalAny = Boolean(
      (currentUser.permissions.tabs.campaigns && a.campaigns.globalBroadcast) ||
        a.header.broadcastAllTvsBtn ||
        (currentUser.permissions.tabs.dashboard && a.dashboard.oneClickBroadcastBtn)
    );
    if (isGlobalModalOpen && !canGlobalAny) {
      setIsGlobalModalOpen(false);
    }

    if (selectedScreen) {
      const canSeeDetail = Boolean(
        (currentUser.permissions.tabs.screens && a.screens.viewDetail) ||
          (currentUser.permissions.tabs.liveFeeds && a.liveFeeds.openScreenDetail) ||
          (currentUser.permissions.tabs.dashboard && a.dashboard.screenManageLink)
      );
      if (!canSeeDetail || !screens.some((s) => s.id === selectedScreen.id)) {
        setSelectedScreen(null);
      }
    }
  }, [currentUser, screens, isPairModalOpen, isGlobalModalOpen, selectedScreen]);

  // Guard active route & inner tab against currentUser permissions (redirect to first allowed page)
  useEffect(() => {
    if (displayScreenId || !isAuthenticated || !currentUser) return;
    if (!checkCanAccessPage(currentUser, route.page)) {
      const first = resolveFirstAllowedRoute(currentUser);
      if (first) {
        navigateTo(first.page, first.subTab, { replace: true, skipUnsavedGuard: true });
      }
      return;
    }
    const allowedInner = resolveAllowedInnerTabs(currentUser, route.page);
    if (allowedInner.length > 0 && (!route.subTab || !allowedInner.includes(route.subTab))) {
      navigateTo(route.page, allowedInner[0], { replace: true, skipUnsavedGuard: true });
    }
  }, [displayScreenId, isAuthenticated, currentUser, route, navigateTo]);

  // Standalone Public TV Display Route (Bypasses admin login)
  if (displayScreenId) {
    return <PublicDisplayView screenId={displayScreenId} />;
  }

  if (!isAuthenticated) {
    return (
      <Login
        onLoginSuccess={(loggedInUser) => {
          if (loggedInUser) {
            const normUser: AuthUser = {
              ...loggedInUser,
              permissions: normalizePermissions(loggedInUser.permissions),
            };
            setCurrentUser(normUser);
            setStoredAuthUser(normUser);
            setAuthLoading(false);
            if (!checkCanAccessPage(normUser, route.page)) {
              const first = resolveFirstAllowedRoute(normUser);
              if (first) {
                navigateTo(first.page, first.subTab, { replace: true, skipUnsavedGuard: true });
              }
            }
          }
          setIsAuthenticated(true);
        }}
      />
    );
  }

  if (authLoading || !currentUser) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--bg-main)', color: 'var(--text-secondary)', fontSize: '14px' }}>
        Verifying permissions...
      </div>
    );
  }

  const firstAllowed = resolveFirstAllowedRoute(currentUser);
  if (!firstAllowed) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--bg-main)', padding: '24px' }}>
        <div className="card" style={{ maxWidth: '420px', padding: '28px', textAlign: 'center' }}>
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--dark)' }}>No access assigned. Contact your administrator</h2>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '8px', marginBottom: '18px' }}>
            Signed in as <strong>{currentUser.email}</strong>. No pages have been granted to your account yet.
          </p>
          <button className="btn btn-primary" onClick={handleLogout}>Logout</button>
        </div>
      </div>
    );
  }

  return (
    <PermissionProvider
      user={currentUser}
      registry={permissionRegistry}
      templates={permissionTemplates}
      accessDeniedMessage={accessDeniedMessage}
      clearAccessDenied={() => setAccessDeniedMessage(null)}
      logout={handleLogout}
      refreshAuth={refreshAuthUser}
    >
      <AdminShell
        activeTab={activeTab}
        route={route}
        navigateTo={navigateTo}
        screens={screens}
        departments={departments}
        floors={floors}
        media={media}
        playlists={playlists}
        campaigns={campaigns}
        auditLogs={auditLogs}
        appSettings={appSettings}
        hasActiveEmergency={hasActiveEmergency}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
        isPairModalOpen={isPairModalOpen}
        setIsPairModalOpen={setIsPairModalOpen}
        isGlobalModalOpen={isGlobalModalOpen}
        setIsGlobalModalOpen={setIsGlobalModalOpen}
        selectedScreen={selectedScreen}
        setSelectedScreen={setSelectedScreen}
        permissionRegistry={permissionRegistry}
        permissionTemplates={permissionTemplates}
        setUsersUnsavedChanges={setUsersUnsavedChanges}
        onRefresh={handleRefreshAll}
      />
    </PermissionProvider>
  );
};

interface AdminShellProps {
  activeTab: AdminPageId;
  route: ParsedAdminRoute;
  navigateTo: (
    page: AdminPageId,
    subTab?: string | null,
    options?: { replace?: boolean; userId?: string | null; usersTab?: UsersEditorTabId | null; skipUnsavedGuard?: boolean }
  ) => void;
  screens: Screen[];
  departments: Department[];
  floors: Floor[];
  media: MediaItem[];
  playlists: Playlist[];
  campaigns: Campaign[];
  auditLogs: AuditLog[];
  appSettings: AppSettings | null;
  hasActiveEmergency: boolean;
  isMobileOpen: boolean;
  setIsMobileOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isPairModalOpen: boolean;
  setIsPairModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isGlobalModalOpen: boolean;
  setIsGlobalModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectedScreen: Screen | null;
  setSelectedScreen: React.Dispatch<React.SetStateAction<Screen | null>>;
  permissionRegistry: PermissionRegistryEntry[];
  permissionTemplates: PermissionTemplateEntry[];
  setUsersUnsavedChanges: React.Dispatch<React.SetStateAction<boolean>>;
  onRefresh: () => void;
}

const AdminShell: React.FC<AdminShellProps> = ({
  activeTab,
  route,
  navigateTo,
  screens,
  departments,
  floors,
  media,
  playlists,
  campaigns,
  auditLogs,
  appSettings,
  hasActiveEmergency,
  isMobileOpen,
  setIsMobileOpen,
  isPairModalOpen,
  setIsPairModalOpen,
  isGlobalModalOpen,
  setIsGlobalModalOpen,
  selectedScreen,
  setSelectedScreen,
  permissionRegistry,
  permissionTemplates,
  setUsersUnsavedChanges,
  onRefresh,
}) => {
  const {
    user: currentUser,
    can,
    canAccessPage,
    accessDeniedMessage,
    clearAccessDenied,
    filterAllowedDepartments,
    filterAllowedScreens,
    filterAllowedMedia,
    logout,
  } = usePermissions();

  const visibleScreens = filterAllowedScreens(screens);
  const visibleDepartments = filterAllowedDepartments(departments);
  const visibleMedia = filterAllowedMedia(media);
  const onlineScreensCount = visibleScreens.filter((s) => s.connectionStatus === 'online').length;

  const getPageTitle = () => {
    switch (activeTab) {
      case 'dashboard':
        return 'Hospital Overview & Operations';
      case 'emergency':
        return 'Emergency Broadcast Center';
      case 'floor-overview':
        return 'Floor & Layout Overview';
      case 'screens':
        return 'Screens / TVs Management';
      case 'live-feeds':
        return 'Live Screen Feeds (CCTV Monitoring)';
      case 'reconciliation':
        return 'Deployment & Version Reconciliation';
      case 'departments':
        return 'Hospital Departments';
      case 'media':
        return 'Media Assets Library';
      case 'playlists':
        return 'Display Sequence Playlists';
      case 'campaigns':
        return 'Campaigns & Advertisements';
      case 'audit':
        return 'Hospital Audit Logs';
      case 'settings':
        return 'Platform Settings & Configuration';
      case 'users':
        return 'User Accounts & Access Control';
      default:
        return 'Hospital Overview';
    }
  };

  const getPageSubtitle = () => {
    switch (activeTab) {
      case 'dashboard':
        return 'Monitor, control and broadcast content across all connected hospital displays.';
      case 'emergency':
        return 'Instant alert takeover across all hospital screens and OPD consultation displays.';
      case 'floor-overview':
        return 'Matrix overview of TV allocations and network health grouped by building floors.';
      case 'screens':
        return 'Control and monitor connected hospital display units across all OPD wards.';
      case 'live-feeds':
        return 'Multi-screen visual matrix monitoring active OPD queue displays in real time.';
      case 'reconciliation':
        return 'Real-time telemetry tracking target vs applied configuration versions and parity.';
      case 'departments':
        return 'Manage medical divisions, assigned doctors, queue URLs, and dedicated TV screens.';
      case 'media':
        return 'Store, verify and deploy high-definition clinical guidance posters and videos.';
      case 'playlists':
        return 'Build visual sequence rotations interleaving doctor OPD queues with announcements.';
      case 'campaigns':
        return 'Schedule and target hospital awareness campaigns and health camp ads.';
      case 'audit':
        return 'Immutable operational log tracking TV pairings, emergency broadcasts, and queue updates.';
      case 'settings':
        return 'Configure hospital parameters, Android TV kiosk policies, and queue watchdog thresholds.';
      case 'users':
        return 'Create sub-user accounts and control every tab, feature, data item, and hospital-wide action.';
      default:
        return 'JJM Hospital Kashipur Central Signage Control Plane';
    }
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: 'var(--bg-main)' }}>
      {/* Left Navigation Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(tab) => {
          navigateTo(tab as AdminPageId);
          setIsMobileOpen(false);
        }}
        onlineScreensCount={onlineScreensCount}
        totalScreensCount={visibleScreens.length}
        hasActiveEmergency={hasActiveEmergency}
        hospitalName={appSettings?.hospitalName}
        hospitalBranch={appSettings?.hospitalBranch}
        currentUser={currentUser}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        onCloseMobile={() => setIsMobileOpen(false)}
      />

      {/* Main Content Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, height: '100vh', overflow: 'hidden' }}>
        <Header
          title={getPageTitle()}
          subtitle={getPageSubtitle()}
          onlineScreensCount={onlineScreensCount}
          totalScreensCount={visibleScreens.length}
          currentUser={currentUser}
          onOpenPairModal={() => setIsPairModalOpen(true)}
          onOpenGlobalAdModal={() => setIsGlobalModalOpen(true)}
          onLogout={logout}
          onToggleMobileMenu={() => setIsMobileOpen((prev) => !prev)}
        />

        {accessDeniedMessage && (
          <div
            role="alert"
            style={{
              margin: '12px 28px 0',
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--danger-subtle)',
              border: '1px solid #F8C8CB',
              color: 'var(--danger)',
              fontSize: '13px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <span>You do not have access{accessDeniedMessage !== 'You do not have access' ? `: ${accessDeniedMessage}` : ''}</span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ fontSize: '11px', padding: '2px 8px' }}
              onClick={clearAccessDenied}
            >
              Dismiss
            </button>
          </div>
        )}

        <main style={{ flex: 1, overflowY: 'auto' }}>
          <ErrorBoundary
            resetKey={`${activeTab}:${route.subTab || ''}:${route.userId || ''}`}
            scopeLabel={getPageTitle()}
            onRetry={onRefresh}
          >
          {activeTab === 'dashboard' && canAccessPage('dashboard') && (
            <Dashboard
              screens={screens}
              departments={departments}
              media={media}
              campaigns={campaigns}
              currentUser={currentUser}
              onSelectScreen={(s) => setSelectedScreen(s)}
              onOpenPairModal={() => setIsPairModalOpen(true)}
              onOpenGlobalModal={() => setIsGlobalModalOpen(true)}
              onNavigateToLiveFeeds={() => navigateTo('live-feeds')}
              onRefresh={onRefresh}
            />
          )}

          {activeTab === 'emergency' && canAccessPage('emergency') && (
            <EmergencyAnnouncements screens={screens} currentUser={currentUser} onRefresh={onRefresh} />
          )}

          {activeTab === 'live-feeds' && canAccessPage('live-feeds') && (
            <LiveFeeds
              screens={screens}
              departments={departments}
              campaigns={campaigns}
              playlists={playlists}
              media={media}
              hospitalName={appSettings?.hospitalName}
              hospitalBranch={appSettings?.hospitalBranch}
              supportPhone={appSettings?.supportPhone}
              currentUser={currentUser}
              onRefresh={onRefresh}
              onOpenGlobalModal={() => setIsGlobalModalOpen(true)}
              onSelectScreen={(s) => setSelectedScreen(s)}
            />
          )}

          {activeTab === 'floor-overview' && canAccessPage('floor-overview') && (
            <FloorOverview
              screens={screens}
              departments={departments}
              floors={floors}
              currentUser={currentUser}
              onRefresh={onRefresh}
              activeTab={(route.subTab as FloorOverviewTabId) || 'overview'}
              onTabChange={(subTab) => navigateTo('floor-overview', subTab)}
            />
          )}

          {activeTab === 'screens' && canAccessPage('screens') && (
            <ScreensPage
              screens={screens}
              departments={departments}
              currentUser={currentUser}
              onSelectScreen={(s) => setSelectedScreen(s)}
              onOpenPairModal={() => setIsPairModalOpen(true)}
              onRefreshScreens={onRefresh}
            />
          )}

          {activeTab === 'reconciliation' && canAccessPage('reconciliation') && (
            <DeploymentReconciliation currentUser={currentUser} />
          )}

          {activeTab === 'departments' && canAccessPage('departments') && (
            <DepartmentsPage
              departments={departments}
              floors={floors}
              screens={screens}
              playlists={playlists}
              currentUser={currentUser}
              onRefresh={onRefresh}
              onNavigateToManageFloors={() => navigateTo('floor-overview', 'floors')}
            />
          )}

          {activeTab === 'media' && canAccessPage('media') && (
            <MediaLibraryPage
              media={media}
              defaultAdDuration={appSettings?.defaultAdDuration}
              currentUser={currentUser}
              onRefresh={onRefresh}
            />
          )}

          {activeTab === 'playlists' && canAccessPage('playlists') && (
            <PlaylistsPage playlists={playlists} media={media} currentUser={currentUser} onRefresh={onRefresh} />
          )}

          {activeTab === 'campaigns' && canAccessPage('campaigns') && (
            <CampaignsPage
              campaigns={campaigns}
              media={media}
              departments={departments}
              screens={screens}
              playlists={playlists}
              defaultAdDuration={appSettings?.defaultAdDuration}
              currentUser={currentUser}
              activeTab={(route.subTab as CampaignTabId) || 'active'}
              onTabChange={(subTab) => navigateTo('campaigns', subTab)}
              onOpenGlobalModal={() => setIsGlobalModalOpen(true)}
              onRefresh={onRefresh}
            />
          )}

          {activeTab === 'audit' && canAccessPage('audit') && (
            <AuditLogsPage logs={auditLogs} screens={screens} currentUser={currentUser} />
          )}

          {activeTab === 'settings' && canAccessPage('settings') && (
            <SettingsPage
              activeTab={(route.subTab as SettingsTabId) || 'general'}
              onTabChange={(subTab) => navigateTo('settings', subTab)}
              onSettingsUpdated={onRefresh}
              currentUser={currentUser}
              departments={departments}
              screens={screens}
              media={media}
              playlists={playlists}
              campaigns={campaigns}
            />
          )}

          {activeTab === 'users' && can('users.manage') && (
            <UsersPage
              selectedUserId={route.userId || null}
              editorTab={(route.usersTab as UsersEditorTabId) || 'features'}
              onNavigateUsers={(uid, tab) =>
                navigateTo('users', null, { userId: uid, usersTab: tab, skipUnsavedGuard: true })
              }
              onDirtyChange={setUsersUnsavedChanges}
              registry={permissionRegistry}
              templates={permissionTemplates}
              departments={departments}
              screens={screens}
              media={media}
              playlists={playlists}
              campaigns={campaigns}
            />
          )}
          </ErrorBoundary>
        </main>
      </div>

      {/* Modals */}
      <ErrorBoundary
        isModal
        resetKey={`pair-${String(isPairModalOpen)}`}
        scopeLabel="Pair New TV"
        onClose={() => setIsPairModalOpen(false)}
      >
        <PairScreenModal
          isOpen={isPairModalOpen}
          onClose={() => setIsPairModalOpen(false)}
          departments={visibleDepartments}
          floors={floors}
          onScreenPaired={onRefresh}
        />
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`screen-detail-${selectedScreen?.id || 'none'}`}
        scopeLabel="Screen Detail"
        onClose={() => setSelectedScreen(null)}
      >
        <ScreenDetailModal
          key={selectedScreen?.id || 'empty-screen'}
          screen={selectedScreen}
          departments={visibleDepartments}
          floors={floors}
          campaigns={campaigns}
          currentUser={currentUser}
          isOpen={!!selectedScreen}
          onClose={() => setSelectedScreen(null)}
          onRefreshList={onRefresh}
        />
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`global-ad-${String(isGlobalModalOpen)}`}
        scopeLabel="1-Click Broadcast"
        onClose={() => setIsGlobalModalOpen(false)}
      >
        <OneClickGlobalModal
          isOpen={isGlobalModalOpen}
          onClose={() => setIsGlobalModalOpen(false)}
          mediaList={visibleMedia}
          onBroadcastSuccess={onRefresh}
        />
      </ErrorBoundary>
    </div>
  );
};
