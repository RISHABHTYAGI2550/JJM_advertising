export const ADMIN_PAGE_IDS = [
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
] as const;

export type AdminPageId = (typeof ADMIN_PAGE_IDS)[number];

export const SETTINGS_TABS = [
  'general',
  'hospital',
  'tv',
  'queue',
  'network',
  'notifications',
  'security',
] as const;
export type SettingsTabId = (typeof SETTINGS_TABS)[number];

export const CAMPAIGN_TABS = ['active', 'scheduled', 'paused', 'expired'] as const;
export type CampaignTabId = (typeof CAMPAIGN_TABS)[number];

export const FLOOR_OVERVIEW_TABS = ['overview', 'floors', 'departments'] as const;
export type FloorOverviewTabId = (typeof FLOOR_OVERVIEW_TABS)[number];

export const USERS_EDITOR_TABS = ['features', 'data', 'hospital-wide', 'summary', 'preview'] as const;
export type UsersEditorTabId = (typeof USERS_EDITOR_TABS)[number];

const PAGE_TAB_CONFIG: Partial<Record<AdminPageId, readonly string[]>> = {
  settings: SETTINGS_TABS,
  campaigns: CAMPAIGN_TABS,
  'floor-overview': FLOOR_OVERVIEW_TABS,
};

export interface ParsedAdminRoute {
  page: AdminPageId;
  subTab: string | null;
  userId?: string | null;
  usersTab?: UsersEditorTabId | null;
  canonicalPath: string;
  isUnknownPath: boolean;
  isUnknownSubTab: boolean;
}

export function getDefaultSubTab(page: AdminPageId): string | null {
  const tabs = PAGE_TAB_CONFIG[page];
  return tabs ? tabs[0] : null;
}

export function buildAdminPath(
  page: AdminPageId,
  subTab?: string | null,
  extra?: { userId?: string | null; usersTab?: UsersEditorTabId | null }
): string {
  if (page === 'users') {
    const uid = extra?.userId?.trim();
    if (uid) {
      const utab = extra?.usersTab && USERS_EDITOR_TABS.includes(extra.usersTab) ? extra.usersTab : USERS_EDITOR_TABS[0];
      return `/users/${encodeURIComponent(uid)}/${utab}`;
    }
    return '/users';
  }
  const tabs = PAGE_TAB_CONFIG[page];
  if (!tabs) {
    return `/${page}`;
  }
  const resolvedTab = subTab && tabs.includes(subTab) ? subTab : tabs[0];
  return `/${page}/${resolvedTab}`;
}

export function parseAdminLocation(pathname: string): ParsedAdminRoute {
  const cleaned = pathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/') {
    return {
      page: 'dashboard',
      subTab: null,
      canonicalPath: '/dashboard',
      isUnknownPath: false,
      isUnknownSubTab: false,
    };
  }

  const segments = cleaned.split('/').filter(Boolean);
  if (segments[0] === 'settings' && segments[1] === 'users') {
    return {
      page: 'users',
      subTab: null,
      userId: null,
      usersTab: null,
      canonicalPath: '/users',
      isUnknownPath: false,
      isUnknownSubTab: false,
    };
  }

  const rawPage = segments[0] as AdminPageId;
  if (!ADMIN_PAGE_IDS.includes(rawPage)) {
    return {
      page: 'dashboard',
      subTab: null,
      canonicalPath: '/dashboard',
      isUnknownPath: true,
      isUnknownSubTab: false,
    };
  }

  if (rawPage === 'users') {
    if (segments.length === 1) {
      return {
        page: 'users',
        subTab: null,
        userId: null,
        usersTab: null,
        canonicalPath: '/users',
        isUnknownPath: false,
        isUnknownSubTab: false,
      };
    }
    const uid = decodeURIComponent(segments[1]);
    if (segments.length === 2) {
      return {
        page: 'users',
        subTab: uid,
        userId: uid,
        usersTab: USERS_EDITOR_TABS[0],
        canonicalPath: `/users/${encodeURIComponent(uid)}/${USERS_EDITOR_TABS[0]}`,
        isUnknownPath: false,
        isUnknownSubTab: false,
      };
    }
    const rawEditorTab = segments[2] as UsersEditorTabId;
    if (segments.length === 3 && USERS_EDITOR_TABS.includes(rawEditorTab)) {
      return {
        page: 'users',
        subTab: uid,
        userId: uid,
        usersTab: rawEditorTab,
        canonicalPath: `/users/${encodeURIComponent(uid)}/${rawEditorTab}`,
        isUnknownPath: false,
        isUnknownSubTab: false,
      };
    }
    return {
      page: 'users',
      subTab: uid,
      userId: uid,
      usersTab: USERS_EDITOR_TABS[0],
      canonicalPath: `/users/${encodeURIComponent(uid)}/${USERS_EDITOR_TABS[0]}`,
      isUnknownPath: false,
      isUnknownSubTab: true,
    };
  }

  const tabs = PAGE_TAB_CONFIG[rawPage];
  if (!tabs) {
    if (segments.length > 1) {
      return {
        page: 'dashboard',
        subTab: null,
        canonicalPath: '/dashboard',
        isUnknownPath: true,
        isUnknownSubTab: false,
      };
    }
    return {
      page: rawPage,
      subTab: null,
      canonicalPath: `/${rawPage}`,
      isUnknownPath: false,
      isUnknownSubTab: false,
    };
  }

  if (segments.length === 1) {
    const firstTab = tabs[0];
    return {
      page: rawPage,
      subTab: firstTab,
      canonicalPath: `/${rawPage}/${firstTab}`,
      isUnknownPath: false,
      isUnknownSubTab: false,
    };
  }

  const rawSub = segments[1];
  if (segments.length === 2 && tabs.includes(rawSub)) {
    return {
      page: rawPage,
      subTab: rawSub,
      canonicalPath: `/${rawPage}/${rawSub}`,
      isUnknownPath: false,
      isUnknownSubTab: false,
    };
  }

  const firstTab = tabs[0];
  return {
    page: rawPage,
    subTab: firstTab,
    canonicalPath: `/${rawPage}/${firstTab}`,
    isUnknownPath: false,
    isUnknownSubTab: true,
  };
}
