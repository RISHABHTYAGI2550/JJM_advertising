import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Film,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Megaphone,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Tv,
  Building2,
  ListVideo,
  Video,
  FileText,
  Settings,
} from 'lucide-react';
import { api, getBackendBaseUrl } from '../services/api';
import { ErrorBoundary } from './ErrorBoundary';
import {
  Campaign,
  Department,
  MediaItem,
  PermissionRegistryEntry,
  PermissionTemplateEntry,
  Playlist,
  ResourceScopeMode,
  Screen,
  SubUser,
  UserPermissions,
} from '../types';
import { UsersEditorTabId, USERS_EDITOR_TABS } from '../utils/adminRoutes';
import {
  createDefaultDenyPermissions,
  getPermPath,
  getScopeMode,
  normalizePermissions,
  togglePermissionWithDependencies,
} from '../utils/permissions';

interface PermissionStudioProps {
  users: SubUser[];
  activeUser: SubUser;
  editorTab: UsersEditorTabId;
  registry: PermissionRegistryEntry[];
  templates: PermissionTemplateEntry[];
  departments: Department[];
  screens: Screen[];
  media: MediaItem[];
  playlists: Playlist[];
  campaigns: Campaign[];
  onBackToList: () => void;
  onSelectUserTab: (userId: string, tab: UsersEditorTabId) => void;
  onSelectEditorTab: (tab: UsersEditorTabId) => void;
  onUserUpdated: (updated: SubUser) => void;
  onDirtyChange: (dirty: boolean) => void;
}

const GROUP_ORDER = [
  'dashboard',
  'departments',
  'floorOverview',
  'screens',
  'liveFeeds',
  'reconciliation',
  'emergency',
  'media',
  'playlists',
  'campaigns',
  'audit',
  'settings',
  'header',
];

const TriStateCheckbox: React.FC<{
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}> = ({ checked, indeterminate = false, onChange, label }) => {
  const ref = React.useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate && !checked;
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      aria-label={label}
      onChange={(e) => onChange(e.target.checked)}
      style={{ width: '16px', height: '16px', accentColor: 'var(--primary)', cursor: 'pointer', flexShrink: 0 }}
    />
  );
};

export const PermissionStudio: React.FC<PermissionStudioProps> = ({
  users,
  activeUser,
  editorTab,
  registry,
  templates,
  departments,
  screens,
  media,
  playlists,
  campaigns,
  onBackToList,
  onSelectUserTab,
  onSelectEditorTab,
  onUserUpdated,
  onDirtyChange,
}) => {
  const normalizedSaved = useMemo(() => normalizePermissions(activeUser.permissions), [activeUser.permissions]);
  const [draft, setDraft] = useState<UserPermissions>(normalizedSaved);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Feature tree controls
  const [featureSearch, setFeatureSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(GROUP_ORDER.map((g) => [g, true]))
  );

  // Starting point controls
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(templates[0]?.id || '');
  const [copySourceUserId, setCopySourceUserId] = useState<string>('');

  // Data access search states
  const [dataSearches, setDataSearches] = useState<Record<string, string>>({
    departments: '',
    screens: '',
    media: '',
    playlists: '',
    campaigns: '',
  });

  const [cascadeNotice, setCascadeNotice] = useState<{ type: 'on' | 'off'; text: string } | null>(null);
  const [emptyScopeWarningModal, setEmptyScopeWarningModal] = useState<string[] | null>(null);

  useEffect(() => {
    setDraft(normalizedSaved);
    setSaveFeedback(null);
  }, [activeUser.id, normalizedSaved]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(normalizedSaved),
    [draft, normalizedSaved]
  );

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  useEffect(() => {
    if (!selectedTemplateId && templates.length > 0) {
      setSelectedTemplateId(templates[0].id);
    }
  }, [selectedTemplateId, templates]);

  const confirmDiscardIfDirty = (): boolean => {
    if (!isDirty) return true;
    return window.confirm('You have unsaved permission changes for this user. Discard them and continue?');
  };

  const handleToggleKey = (key: string, nextVal: boolean) => {
    setSaveFeedback(null);
    setDraft((prev) => {
      const next = togglePermissionWithDependencies(prev, registry, key, nextVal);
      const turnedOn: string[] = [];
      const turnedOff: string[] = [];
      for (const entry of registry) {
        if (entry.key === key) continue;
        const wasOn = getPermPath(prev, entry.key);
        const isOn = getPermPath(next, entry.key);
        if (!wasOn && isOn) turnedOn.push(entry.label);
        if (wasOn && !isOn) turnedOff.push(entry.label);
      }
      if (turnedOn.length > 0) {
        setCascadeNotice({ type: 'on', text: `Also turned on: ${turnedOn.join(', ')}` });
      } else if (turnedOff.length > 0) {
        setCascadeNotice({ type: 'off', text: `Also turned off: ${turnedOff.join(', ')}` });
      } else {
        setCascadeNotice(null);
      }
      return next;
    });
  };

  const handleGroupToggleAll = (groupEntries: PermissionRegistryEntry[], enable: boolean) => {
    setSaveFeedback(null);
    setCascadeNotice(null);
    setDraft((prev) => {
      let next = prev;
      // Enable tabs/innerTabs first or cascade actions neatly
      const sorted = enable
        ? [...groupEntries].sort((a, b) => (a.kind === 'tab' ? -1 : b.kind === 'tab' ? 1 : 0))
        : [...groupEntries].sort((a, b) => (a.kind === 'tab' ? 1 : b.kind === 'tab' ? -1 : 0));
      for (const item of sorted) {
        next = togglePermissionWithDependencies(next, registry, item.key, enable);
      }
      return next;
    });
  };

  const handleApplyBlank = () => {
    setSaveFeedback(null);
    setCascadeNotice(null);
    const clearData = window.confirm(
      'Resetting to Blank permissions.\n\nDo you also want to clear Data Access (departments, screens, media, playlists, campaigns)?\n\n• Click OK to clear Data Access too\n• Click Cancel to keep current Data Access'
    );
    setDraft((prev) => ({
      ...createDefaultDenyPermissions(),
      scopes: clearData ? createDefaultDenyPermissions().scopes : prev.scopes,
    }));
  };

  const handleApplyTemplate = (templateId: string) => {
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setSaveFeedback(null);
    setCascadeNotice(null);
    const copied = normalizePermissions(tpl.permissions);
    setDraft((prev) => ({
      ...copied,
      scopes: prev.scopes, // Apply Template preserves current Data Access!
    }));
  };

  const handleCopyFromUser = () => {
    const src = users.find((u) => u.id === copySourceUserId);
    if (!src) return;
    setSaveFeedback(null);
    setDraft(normalizePermissions(src.permissions));
  };

  const setScopeMode = (
    resource: keyof UserPermissions['scopes'],
    mode: ResourceScopeMode
  ) => {
    setSaveFeedback(null);
    setDraft((prev) => {
      const existingIds = prev.scopes[resource]?.ids || [];
      return {
        ...prev,
        scopes: {
          ...prev.scopes,
          [resource]: {
            mode,
            all: mode === 'all',
            ids: mode === 'selected' ? existingIds : [],
          },
        },
      };
    });
  };

  const toggleScopeItem = (resource: keyof UserPermissions['scopes'], itemId: string) => {
    setSaveFeedback(null);
    setDraft((prev) => {
      const cur = prev.scopes[resource];
      const curIds = cur.ids || [];
      const exists = curIds.includes(itemId);
      const nextIds = exists ? curIds.filter((id) => id !== itemId) : [...curIds, itemId];
      return {
        ...prev,
        scopes: {
          ...prev.scopes,
          [resource]: {
            mode: 'selected',
            all: false,
            ids: nextIds,
          },
        },
      };
    });
  };

  const executeSave = async () => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      const res = await api.patch(`/users/${activeUser.id}`, {
        permissions: draft,
      });
      if (res.data?.success && res.data.user) {
        onUserUpdated(res.data.user);
        onDirtyChange(false);
        setSaveFeedback({
          type: 'success',
          text: `Saved permissions for ${res.data.user.name} in a single transaction.`,
        });
      } else {
        setSaveFeedback({ type: 'error', text: res.data?.message || 'Failed to save permissions.' });
      }
    } catch (err: any) {
      setSaveFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Failed to save permissions.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    const criticalEmptyWarnings: string[] = [];
    if (
      (draft.tabs.departments ||
        (draft.tabs.floorOverview &&
          (draft.innerTabs.floorOverview.overview || draft.innerTabs.floorOverview.editDepartments))) &&
      resolvedDataCounts.departments === 0
    ) {
      criticalEmptyWarnings.push(
        'Departments / Floor Overview is enabled, but 0 departments are accessible in Data Access.'
      );
    }
    if (
      (draft.tabs.screens || draft.tabs.liveFeeds || draft.tabs.reconciliation) &&
      resolvedDataCounts.screens === 0
    ) {
      criticalEmptyWarnings.push(
        'Screens fleet & monitoring pages are enabled, but 0 screens are accessible in Data Access.'
      );
    }

    if (criticalEmptyWarnings.length > 0) {
      setEmptyScopeWarningModal(criticalEmptyWarnings);
      return;
    }

    executeSave();
  };

  const nonHospitalEntries = useMemo(
    () => registry.filter((r) => !r.hospitalWide),
    [registry]
  );

  const hospitalEntries = useMemo(
    () => registry.filter((r) => r.hospitalWide),
    [registry]
  );

  const groupedFeatureTree = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    const groupsMap = new Map<
      string,
      { groupId: string; groupLabel: string; entries: PermissionRegistryEntry[] }
    >();
    for (const item of nonHospitalEntries) {
      if (
        q &&
        !item.label.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q) &&
        !item.groupLabel.toLowerCase().includes(q) &&
        !item.section.toLowerCase().includes(q)
      ) {
        continue;
      }
      if (!groupsMap.has(item.group)) {
        groupsMap.set(item.group, {
          groupId: item.group,
          groupLabel: item.groupLabel,
          entries: [],
        });
      }
      groupsMap.get(item.group)!.entries.push(item);
    }
    return Array.from(groupsMap.values()).sort((a, b) => {
      const ia = GROUP_ORDER.indexOf(a.groupId);
      const ib = GROUP_ORDER.indexOf(b.groupId);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
  }, [nonHospitalEntries, featureSearch]);

  // Resolved count helpers for Summary & Warnings
  const resolvedDataCounts = useMemo(() => {
    const deptScope = draft.scopes.departments;
    const deptMode = getScopeMode(deptScope);
    const deptIds =
      deptMode === 'all'
        ? departments.map((d) => d.id)
        : deptMode === 'selected'
        ? deptScope.ids.filter((id) => departments.some((d) => d.id === id))
        : [];
    const deptSet = new Set(deptIds);

    const scrScope = draft.scopes.screens;
    const scrMode = getScopeMode(scrScope);
    const scrCount =
      scrMode === 'all'
        ? screens.length
        : scrMode === 'allowed_departments'
        ? screens.filter((s) => deptSet.has(s.departmentId)).length
        : scrMode === 'selected'
        ? scrScope.ids.filter((id) => screens.some((s) => s.id === id)).length
        : 0;

    const medMode = getScopeMode(draft.scopes.media);
    const medCount =
      medMode === 'all' ? media.length : medMode === 'selected' ? draft.scopes.media.ids.length : 0;

    const plMode = getScopeMode(draft.scopes.playlists);
    const plCount =
      plMode === 'all' ? playlists.length : plMode === 'selected' ? draft.scopes.playlists.ids.length : 0;

    const campMode = getScopeMode(draft.scopes.campaigns);
    const campCount =
      campMode === 'all' ? campaigns.length : campMode === 'selected' ? draft.scopes.campaigns.ids.length : 0;

    return {
      departments: deptIds.length,
      screens: scrCount,
      media: medCount,
      playlists: plCount,
      campaigns: campCount,
    };
  }, [draft.scopes, departments, screens, media, playlists, campaigns]);

  const emptyScopeWarnings = useMemo(() => {
    const warns: string[] = [];
    if (
      (draft.tabs.departments || (draft.tabs.floorOverview && (draft.innerTabs.floorOverview.overview || draft.innerTabs.floorOverview.editDepartments))) &&
      resolvedDataCounts.departments === 0
    ) {
      warns.push('User has access to view Departments / Floor Overview, but 0 departments are accessible in Data Access.');
    }
    if (
      (draft.tabs.screens || draft.tabs.liveFeeds || draft.tabs.reconciliation) &&
      resolvedDataCounts.screens === 0
    ) {
      warns.push('User has access to Screens / Live Feeds / Reconciliation, but 0 screens are accessible in Data Access.');
    }
    if (draft.tabs.media && resolvedDataCounts.media === 0) {
      warns.push('User can open Media Assets, but 0 existing media items are granted (only newly uploaded items of their own will show).');
    }
    if (draft.tabs.playlists && resolvedDataCounts.playlists === 0) {
      warns.push('User can open Playlists, but 0 existing playlists are granted (only newly created ones will show).');
    }
    if (draft.tabs.campaigns && resolvedDataCounts.campaigns === 0) {
      warns.push('User can open Campaigns, but 0 existing campaigns are granted (only newly created ones will show).');
    }
    return warns;
  }, [draft, resolvedDataCounts]);

  const diffSummary = useMemo(() => {
    const added: PermissionRegistryEntry[] = [];
    const removed: PermissionRegistryEntry[] = [];
    for (const reg of registry) {
      const before = getPermPath(normalizedSaved, reg.key);
      const after = getPermPath(draft, reg.key);
      if (!before && after) added.push(reg);
      if (before && !after) removed.push(reg);
    }
    const scopeDiffs: string[] = [];
    for (const k of ['departments', 'screens', 'media', 'playlists', 'campaigns'] as const) {
      const b = normalizedSaved.scopes[k];
      const a = draft.scopes[k];
      if (JSON.stringify(b) !== JSON.stringify(a)) {
        scopeDiffs.push(
          `${k.charAt(0).toUpperCase() + k.slice(1)}: ${getScopeMode(b)} (${b.ids.length}) -> ${getScopeMode(a)} (${a.ids.length})`
        );
      }
    }
    return { added, removed, scopeDiffs };
  }, [registry, normalizedSaved, draft]);

  const previewSidebarItems = useMemo(() => {
    const list: Array<{ label: string; icon: any; buttons: string[] }> = [];
    if (draft.tabs.dashboard) {
      const btns: string[] = [];
      if (draft.actions.dashboard.viewKpis) btns.push('KPI Cards');
      if (draft.actions.dashboard.oneClickBroadcastBtn) btns.push('Global Broadcast');
      if (draft.actions.dashboard.pairNewTvBtn) btns.push('Pair TV');
      if (draft.actions.dashboard.broadcastWidget) btns.push('Quick Broadcast');
      if (draft.actions.dashboard.viewScreenOverview) btns.push('Screen Grid');
      list.push({ label: 'Dashboard', icon: LayoutDashboard, buttons: btns });
    }
    if (draft.tabs.floorOverview && (draft.innerTabs.floorOverview.overview || draft.innerTabs.floorOverview.manageFloors || draft.innerTabs.floorOverview.editDepartments)) {
      const btns: string[] = [];
      if (draft.innerTabs.floorOverview.overview) btns.push('Tab: Overview');
      if (draft.innerTabs.floorOverview.manageFloors) btns.push('Tab: Manage Floors');
      if (draft.innerTabs.floorOverview.editDepartments) btns.push('Tab: Edit Departments');
      list.push({ label: 'Floor Overview', icon: Layers, buttons: btns });
    }
    if (draft.tabs.emergency) {
      const btns: string[] = [];
      if (draft.actions.emergency.broadcastAllTvs) btns.push('Broadcast ALL TVs');
      if (draft.actions.emergency.broadcastScoped) btns.push('Broadcast Scoped');
      if (draft.actions.emergency.dismissScoped) btns.push('Dismiss Scoped');
      if (draft.actions.emergency.dismissAll) btns.push('Dismiss ALL');
      if (draft.actions.emergency.viewHistory) btns.push('History');
      list.push({ label: 'Emergency Alerts', icon: ShieldAlert, buttons: btns });
    }
    if (draft.tabs.screens) {
      const btns: string[] = [];
      if (draft.actions.screens.pairNew) btns.push('Pair New TV');
      if (draft.actions.screens.togglePause) btns.push('Pause/Resume');
      if (draft.actions.screens.togglePower) btns.push('Power');
      if (draft.actions.screens.cmdSync) btns.push('Sync');
      if (draft.actions.screens.cmdReloadQueue) btns.push('Reload Queue');
      if (draft.actions.screens.cmdRestartPlayer) btns.push('Restart');
      if (draft.actions.screens.delete) btns.push('Delete');
      list.push({ label: 'Screens / TVs', icon: Tv, buttons: btns });
    }
    if (draft.tabs.liveFeeds) {
      const btns: string[] = [];
      if (draft.actions.liveFeeds.refresh) btns.push('Refresh');
      if (draft.actions.liveFeeds.captureSnapshot) btns.push('Snapshot');
      if (draft.actions.liveFeeds.fullscreenPreview) btns.push('Fullscreen');
      list.push({ label: 'Live Feeds', icon: Video, buttons: btns });
    }
    if (draft.tabs.reconciliation) {
      const btns: string[] = [];
      if (draft.actions.reconciliation.checkTelemetry) btns.push('Check Telemetry');
      if (draft.actions.reconciliation.syncSingleScreen) btns.push('Sync Screen');
      if (draft.actions.reconciliation.syncAllOutdated) btns.push('Sync All');
      list.push({ label: 'Reconciliation', icon: Layers, buttons: btns });
    }
    if (draft.tabs.departments) {
      const btns: string[] = [];
      if (draft.actions.departments.add) btns.push('Add Dept');
      if (draft.actions.departments.editBasicInfo) btns.push('Edit Info');
      if (draft.actions.departments.editVisitingHours) btns.push('Visiting Hours');
      if (draft.actions.departments.createEditLeave) btns.push('Leave');
      if (draft.actions.departments.endLeave) btns.push('End Leave');
      if (draft.actions.departments.delete) btns.push('Delete');
      list.push({ label: 'Departments', icon: Building2, buttons: btns });
    }
    if (draft.tabs.media) {
      const btns: string[] = [];
      if (draft.actions.media.preview) btns.push('Preview');
      if (draft.actions.media.upload) btns.push('Upload');
      if (draft.actions.media.delete) btns.push('Delete');
      list.push({ label: 'Media Assets', icon: ImageIcon, buttons: btns });
    }
    if (draft.tabs.playlists) {
      const btns: string[] = [];
      if (draft.actions.playlists.create) btns.push('Create');
      if (draft.actions.playlists.edit) btns.push('Edit');
      if (draft.actions.playlists.delete) btns.push('Delete');
      list.push({ label: 'Playlists', icon: ListVideo, buttons: btns });
    }
    if (draft.tabs.campaigns && (draft.innerTabs.campaigns.active || draft.innerTabs.campaigns.scheduled || draft.innerTabs.campaigns.paused || draft.innerTabs.campaigns.expired)) {
      const btns: string[] = [];
      if (draft.actions.campaigns.create) btns.push('Create');
      if (draft.actions.campaigns.edit) btns.push('Edit');
      if (draft.actions.campaigns.togglePause) btns.push('Start/Pause');
      if (draft.actions.campaigns.delete) btns.push('Delete');
      if (draft.actions.campaigns.globalBroadcast) btns.push('Instant Broadcast');
      list.push({ label: 'Campaigns & Ads', icon: Megaphone, buttons: btns });
    }
    if (draft.tabs.audit) {
      list.push({ label: 'Audit Logs', icon: FileText, buttons: draft.actions.audit.filterAndSearch ? ['Filters & Search'] : [] });
    }
    if (draft.tabs.settings && Object.values(draft.innerTabs.settings).some(Boolean)) {
      const tabsEnabled = Object.entries(draft.innerTabs.settings)
        .filter(([, v]) => v)
        .map(([k]) => k);
      list.push({ label: 'Settings', icon: Settings, buttons: tabsEnabled.map((t) => `Tab: ${t}`) });
    }
    return list;
  }, [draft]);

  const tabMeta: Array<{ id: UsersEditorTabId; label: string; count?: number }> = [
    {
      id: 'features',
      label: 'Features',
      count: nonHospitalEntries.filter((e) => getPermPath(draft, e.key)).length,
    },
    {
      id: 'data',
      label: 'Data Access',
      count:
        resolvedDataCounts.departments +
        resolvedDataCounts.screens +
        resolvedDataCounts.media +
        resolvedDataCounts.playlists +
        resolvedDataCounts.campaigns,
    },
    {
      id: 'hospital-wide',
      label: 'Hospital-wide',
      count: hospitalEntries.filter((e) => getPermPath(draft, e.key)).length,
    },
    { id: 'summary', label: 'Summary' },
    { id: 'preview', label: 'Preview menu' },
  ];

  const renderScopeCard = (
    resource: keyof UserPermissions['scopes'],
    title: string,
    description: string,
    items: Array<{ id: string; label: string; sub?: string; thumbUrl?: string; isVideo?: boolean }>,
    allowDeptDerivedMode = false
  ) => {
    const scope = draft.scopes[resource];
    const mode = getScopeMode(scope);
    const search = (dataSearches[resource] || '').toLowerCase().trim();
    const filteredItems = items.filter(
      (it) =>
        !search ||
        it.label.toLowerCase().includes(search) ||
        (it.sub && it.sub.toLowerCase().includes(search))
    );

    return (
      <div className="card" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>{title}</h4>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>{description}</p>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setScopeMode(resource, 'all')}
              className={mode === 'all' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            >
              All ({items.length})
            </button>
            {allowDeptDerivedMode && (
              <button
                type="button"
                onClick={() => setScopeMode(resource, 'allowed_departments')}
                className={mode === 'allowed_departments' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
              >
                All screens of allowed depts
              </button>
            )}
            <button
              type="button"
              onClick={() => setScopeMode(resource, 'selected')}
              className={mode === 'selected' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            >
              Selected ({scope.ids.length})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode(resource, 'none')}
              className={mode === 'none' ? 'btn btn-danger btn-sm' : 'btn btn-outline btn-sm'}
            >
              None
            </button>
          </div>
        </div>

        {mode === 'allowed_departments' && (
          <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: '#FAF8FC', border: '1px solid var(--border)', fontSize: '12px', color: 'var(--primary)' }}>
            Automatically grants access to all current and future TVs belonging to this user&apos;s allowed Departments ({resolvedDataCounts.screens} screen(s) right now).
          </div>
        )}

        {mode === 'all' && (
          <div style={{ padding: '8px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--success-subtle)', border: '1px solid #C4F0E1', fontSize: '12px', color: '#0E805E' }}>
            Includes all current AND future items in this category.
          </div>
        )}

        {mode === 'selected' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: '10px', top: '10px', color: 'var(--text-muted)' }} />
              <input
                type="text"
                className="form-input"
                style={{ paddingLeft: '32px', height: '34px', fontSize: '12px' }}
                placeholder={`Search ${title.toLowerCase()}...`}
                value={dataSearches[resource] || ''}
                onChange={(e) => setDataSearches((prev) => ({ ...prev, [resource]: e.target.value }))}
              />
            </div>

            {filteredItems.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', padding: '8px' }}>
                No matching {title.toLowerCase()} found.
              </div>
            ) : (
              <div
                style={{
                  maxHeight: '220px',
                  overflowY: 'auto',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '6px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                  gap: '6px',
                }}
              >
                {filteredItems.map((it) => {
                  const checked = scope.ids.includes(it.id);
                  return (
                    <label
                      key={it.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-sm)',
                        border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                        backgroundColor: checked ? 'var(--primary-subtle)' : '#FFFFFF',
                        cursor: 'pointer',
                        fontSize: '12px',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScopeItem(resource, it.id)}
                        style={{ accentColor: 'var(--primary)' }}
                      />
                      {resource === 'media' && (
                        <div
                          style={{
                            width: '36px',
                            height: '28px',
                            borderRadius: '4px',
                            backgroundColor: '#15131E',
                            overflow: 'hidden',
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {it.isVideo ? (
                            <Film size={14} color="#EF5A7C" />
                          ) : it.thumbUrl ? (
                            <img src={it.thumbUrl} alt={it.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <ImageIcon size={14} color="#888" />
                          )}
                        </div>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--dark)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {it.label}
                        </div>
                        {it.sub && (
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {it.sub}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {/* Top Action Bar */}
      <div
        className="card"
        style={{
          padding: '14px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              if (confirmDiscardIfDirty()) onBackToList();
            }}
          >
            <ArrowLeft size={14} />
            <span>Back to Users</span>
          </button>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h2 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--dark)' }}>{activeUser.name}</h2>
              <span className={`badge ${activeUser.isActive ? 'badge-online' : 'badge-offline'}`}>
                {activeUser.isActive ? 'Active' : 'Disabled'}
              </span>
              {isDirty && (
                <span className="badge badge-warning">Unsaved changes</span>
              )}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{activeUser.email}</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {isDirty && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setDraft(normalizedSaved);
                setSaveFeedback(null);
              }}
              disabled={saving}
            >
              <RotateCcw size={13} />
              <span>Discard</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleSave}
            disabled={saving || !isDirty}
          >
            <Save size={14} />
            <span>{saving ? 'Saving...' : 'Save Permissions'}</span>
          </button>
        </div>
      </div>

      {/* Horizontal User Switcher Tabs */}
      {users.length > 0 && (
        <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
          {users.map((u) => {
            const selected = u.id === activeUser.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  if (u.id === activeUser.id) return;
                  if (confirmDiscardIfDirty()) {
                    onSelectUserTab(u.id, editorTab);
                  }
                }}
                className={selected ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                style={{ whiteSpace: 'nowrap' }}
              >
                <span>{u.name}</span>
                {!u.isActive && <span style={{ opacity: 0.75, fontSize: '10px' }}>(Off)</span>}
              </button>
            );
          })}
        </div>
      )}

      {saveFeedback && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: saveFeedback.type === 'success' ? 'var(--success-subtle)' : 'var(--danger-subtle)',
            border: `1px solid ${saveFeedback.type === 'success' ? '#C4F0E1' : '#F8C8CB'}`,
            color: saveFeedback.type === 'success' ? '#0E805E' : 'var(--danger)',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          {saveFeedback.text}
        </div>
      )}

      {cascadeNotice && (
        <div
          style={{
            padding: '8px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: cascadeNotice.type === 'on' ? '#EEF8F4' : '#FDF3F3',
            border: `1px solid ${cascadeNotice.type === 'on' ? '#C2E8D9' : '#F8D7DA'}`,
            color: cascadeNotice.type === 'on' ? '#146C43' : '#B02A37',
            fontSize: '12px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span>{cascadeNotice.text}</span>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '2px 6px', fontSize: '13px', color: 'inherit', fontWeight: 700 }}
            onClick={() => setCascadeNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Starting Point Selector Card */}
      <div
        className="card"
        style={{
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          backgroundColor: '#FAF8FC',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Sparkles size={15} color="var(--primary)" />
          <div style={{ fontSize: '12px', color: 'var(--dark)' }}>
            <strong>Starting Point:</strong> Apply a baseline (every permission stays editable afterward; templates grant no data access).
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleApplyBlank}>
            Blank (All OFF)
          </button>

          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <select
              className="form-select"
              style={{ height: '32px', fontSize: '12px', minWidth: '170px' }}
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Template: {t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => handleApplyTemplate(selectedTemplateId)}
              disabled={!selectedTemplateId}
            >
              Apply Template
            </button>
          </div>

          {users.filter((u) => u.id !== activeUser.id).length > 0 && (
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <select
                className="form-select"
                style={{ height: '32px', fontSize: '12px', minWidth: '160px' }}
                value={copySourceUserId}
                onChange={(e) => setCopySourceUserId(e.target.value)}
              >
                <option value="">Copy from user...</option>
                {users
                  .filter((u) => u.id !== activeUser.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleCopyFromUser}
                disabled={!copySourceUserId}
              >
                <Copy size={12} />
                <span>Copy</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Editor Sub-Tabs */}
      <div className="card" style={{ padding: '8px 12px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {tabMeta.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelectEditorTab(t.id)}
            className={editorTab === t.id ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
          >
            {t.id === 'preview' && <Eye size={13} />}
            <span>{t.label}</span>
            {typeof t.count === 'number' && (
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: '999px',
                  fontSize: '10px',
                  backgroundColor: editorTab === t.id ? 'rgba(255,255,255,0.22)' : 'var(--bg-main)',
                  color: editorTab === t.id ? '#FFFFFF' : 'var(--text-secondary)',
                }}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: FEATURES TREE */}
      {editorTab === 'features' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '420px' }}>
              <Search size={14} style={{ position: 'absolute', left: '10px', top: '11px', color: 'var(--text-muted)' }} />
              <input
                type="text"
                className="form-input"
                style={{ paddingLeft: '32px' }}
                placeholder="Search pages, inner tabs, buttons, or fields..."
                value={featureSearch}
                onChange={(e) => setFeatureSearch(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setExpandedGroups(Object.fromEntries(GROUP_ORDER.map((g) => [g, true])))}
              >
                Expand All
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setExpandedGroups({})}
              >
                Collapse All
              </button>
            </div>
          </div>

          {groupedFeatureTree.map((grp) => {
            const expanded = expandedGroups[grp.groupId] ?? false;
            const enabledCount = grp.entries.filter((e) => getPermPath(draft, e.key)).length;
            const allChecked = enabledCount === grp.entries.length && grp.entries.length > 0;
            const partial = enabledCount > 0 && enabledCount < grp.entries.length;

            // Group inside by section (Page View -> Inner Tabs -> Sections)
            const sectionsMap = new Map<string, PermissionRegistryEntry[]>();
            for (const entry of grp.entries) {
              if (!sectionsMap.has(entry.section)) sectionsMap.set(entry.section, []);
              sectionsMap.get(entry.section)!.push(entry);
            }

            return (
              <div key={grp.groupId} className="card" style={{ padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '4px' }}
                      onClick={() => setExpandedGroups((prev) => ({ ...prev, [grp.groupId]: !expanded }))}
                      aria-label={expanded ? 'Collapse group' : 'Expand group'}
                    >
                      {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                    <TriStateCheckbox
                      checked={allChecked}
                      indeterminate={partial}
                      onChange={(checked) => handleGroupToggleAll(grp.entries, checked)}
                      label={`Toggle all ${grp.groupLabel}`}
                    />
                    <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>{grp.groupLabel}</span>
                    <span className="badge badge-neutral" style={{ fontSize: '11px' }}>
                      {enabledCount} / {grp.entries.length}
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ fontSize: '11px', padding: '3px 8px' }}
                      onClick={() => handleGroupToggleAll(grp.entries, true)}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      style={{ fontSize: '11px', padding: '3px 8px' }}
                      onClick={() => handleGroupToggleAll(grp.entries, false)}
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div style={{ marginTop: '12px', paddingLeft: '28px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {Array.from(sectionsMap.entries()).map(([sectionName, secItems]) => (
                      <div key={sectionName} style={{ borderLeft: '2px solid var(--border)', paddingLeft: '12px' }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: '6px' }}>
                          {sectionName}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '8px' }}>
                          {secItems.map((item) => {
                            const checked = getPermPath(draft, item.key);
                            return (
                              <label
                                key={item.key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: '8px',
                                  padding: '8px 10px',
                                  borderRadius: 'var(--radius-sm)',
                                  border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                                  backgroundColor: checked ? 'var(--primary-subtle)' : '#FFFFFF',
                                  cursor: 'pointer',
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => handleToggleKey(item.key, e.target.checked)}
                                  style={{ marginTop: '2px', accentColor: 'var(--primary)' }}
                                />
                                <div>
                                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dark)' }}>{item.label}</div>
                                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>{item.description}</div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: DATA ACCESS */}
      {editorTab === 'data' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {renderScopeCard(
            'departments',
            'Departments',
            'Control which medical departments and doctors this user can access. Floor Overview automatically derives visible floors from these departments.',
            departments.map((d) => ({
              id: d.id,
              label: d.name,
              sub: `${d.code}${d.doctorName ? ` • ${d.doctorName}` : ''} • ${d.floor || 'Unassigned'}`,
            }))
          )}

          {renderScopeCard(
            'screens',
            'Screens / TVs',
            'Grant All screens, screens linked to allowed departments, specific selected TVs, or None.',
            screens.map((s) => {
              const d = departments.find((dep) => dep.id === s.departmentId);
              return {
                id: s.id,
                label: s.name,
                sub: `${d?.name || s.departmentId} • ${s.location}`,
              };
            }),
            true
          )}

          {renderScopeCard(
            'media',
            'Media Library',
            'Selected media items are visible to this user; anything this user uploads is also automatically visible to them.',
            media.map((m) => ({
              id: m.id,
              label: m.title,
              sub: `${m.type.toUpperCase()} • ${m.duration || 15}s`,
              thumbUrl: m.url?.startsWith('/') ? `${getBackendBaseUrl()}${m.url}` : m.url,
              isVideo: m.type === 'video',
            }))
          )}

          {renderScopeCard(
            'playlists',
            'Playlists',
            'Selected playlists are visible to this user; playlists created by this user are also visible automatically.',
            playlists.map((pl) => ({
              id: pl.id,
              label: pl.name,
              sub: `${pl.items?.length || 0} item(s)${pl.isDefault ? ' • Default' : ''}`,
            }))
          )}

          {renderScopeCard(
            'campaigns',
            'Campaigns',
            'Selected campaigns are visible to this user; campaigns created by this user are also visible automatically.',
            campaigns.map((c) => ({
              id: c.id,
              label: c.name,
              sub: `${c.status.toUpperCase()} • ${c.type}`,
            }))
          )}
        </div>
      )}

      {/* TAB 3: HOSPITAL-WIDE PERMISSIONS */}
      {editorTab === 'hospital-wide' && (
        <div className="card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--warning-subtle)',
              border: '1px solid #FCDFA7',
              color: '#92400E',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>
              <strong>Caution:</strong> Every permission below affects all TVs, hospital-wide structure, or shared configuration. Keep all of these OFF unless the user explicitly requires hospital-wide authority.
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '10px' }}>
            {hospitalEntries.map((item) => {
              const checked = getPermPath(draft, item.key);
              return (
                <label
                  key={item.key}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '12px',
                    borderRadius: 'var(--radius-sm)',
                    border: `1.5px solid ${checked ? '#D97706' : 'var(--border)'}`,
                    backgroundColor: checked ? '#FFFBEB' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => handleToggleKey(item.key, e.target.checked)}
                    style={{ marginTop: '2px', accentColor: '#D97706' }}
                  />
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dark)' }}>{item.label}</span>
                      <span className="badge badge-warning" style={{ fontSize: '10px' }}>{item.groupLabel}</span>
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{item.description}</div>
                    <div style={{ fontSize: '11px', color: '#B45309', fontWeight: 600, marginTop: '4px' }}>
                      Warning: Affects hospital-wide TVs or global configuration.
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: SUMMARY & DIFF BEFORE SAVING */}
      {editorTab === 'summary' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {emptyScopeWarnings.length > 0 && (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--warning-subtle)',
                border: '1px solid #FCDFA7',
                color: '#92400E',
                fontSize: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={15} />
                <span>Scope Warnings (Pages Without Items)</span>
              </div>
              {emptyScopeWarnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
            <div className="card" style={{ padding: '16px' }}>
              <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)', marginBottom: '10px' }}>
                What This User Can See
              </h4>
              <div style={{ fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div>
                  <strong>Pages:</strong>{' '}
                  {registry
                    .filter((r) => r.kind === 'tab' && getPermPath(draft, r.key))
                    .map((r) => r.groupLabel)
                    .join(', ') || 'None'}
                </div>
                <div>
                  <strong>Departments:</strong> {resolvedDataCounts.departments} accessible
                </div>
                <div>
                  <strong>Screens / TVs:</strong> {resolvedDataCounts.screens} accessible ({getScopeMode(draft.scopes.screens)})
                </div>
                <div>
                  <strong>Media Assets:</strong> {resolvedDataCounts.media} accessible (+ own uploads)
                </div>
                <div>
                  <strong>Playlists / Campaigns:</strong> {resolvedDataCounts.playlists} playlists, {resolvedDataCounts.campaigns} campaigns (+ own)
                </div>
              </div>
            </div>

            <div className="card" style={{ padding: '16px' }}>
              <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)', marginBottom: '10px' }}>
                What This User Can Change
              </h4>
              <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {registry
                  .filter((r) => r.kind === 'action' && getPermPath(draft, r.key))
                  .map((r) => (
                    <span
                      key={r.key}
                      className={`badge ${r.hospitalWide ? 'badge-warning' : 'badge-purple'}`}
                      style={{ fontSize: '11px' }}
                    >
                      {r.label}
                    </span>
                  ))}
                {registry.filter((r) => r.kind === 'action' && getPermPath(draft, r.key)).length === 0 && (
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Read-only (no change permissions enabled).</span>
                )}
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: '16px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)', marginBottom: '10px' }}>
              Changes Since Last Save
            </h4>
            {diffSummary.added.length === 0 && diffSummary.removed.length === 0 && diffSummary.scopeDiffs.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Check size={14} color="var(--success)" />
                <span>No unsaved permission changes.</span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                {diffSummary.added.length > 0 && (
                  <div style={{ color: '#0E805E' }}>
                    <strong>+ Granted ({diffSummary.added.length}):</strong>{' '}
                    {diffSummary.added.map((r) => `${r.groupLabel}: ${r.label}`).join(' • ')}
                  </div>
                )}
                {diffSummary.removed.length > 0 && (
                  <div style={{ color: 'var(--danger)' }}>
                    <strong>- Revoked ({diffSummary.removed.length}):</strong>{' '}
                    {diffSummary.removed.map((r) => `${r.groupLabel}: ${r.label}`).join(' • ')}
                  </div>
                )}
                {diffSummary.scopeDiffs.length > 0 && (
                  <div style={{ color: 'var(--primary)' }}>
                    <strong>Data Scope Changes:</strong> {diffSummary.scopeDiffs.join(' • ')}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: PREVIEW MENU */}
      {editorTab === 'preview' && (
        <div className="card" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <h4 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)' }}>
              Simulated User Workspace Preview
            </h4>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Shows exact Sidebar pages, Header buttons, and page controls visible to {activeUser.name} without logging in as them.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 260px) 1fr', gap: '16px', alignItems: 'start' }}>
            {/* Simulated Sidebar */}
            <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '12px', backgroundColor: '#FFFFFF' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Sidebar Navigation
              </div>
              {previewSidebarItems.length === 0 ? (
                <div style={{ fontSize: '12px', color: 'var(--danger)' }}>No pages visible (user would see No Tabs Assigned screen).</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {previewSidebarItems.map((it) => {
                    const Icon = it.icon;
                    return (
                      <div
                        key={it.label}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '7px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--bg-subtle)',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: 'var(--dark)',
                        }}
                      >
                        <Icon size={14} color="var(--primary)" />
                        <span>{it.label}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Simulated Header & Page Buttons */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '12px', backgroundColor: '#FAF8FC' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                  Header Controls Visible
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {draft.actions.header.tvStatusBadge && <span className="badge badge-online">Online TVs Badge</span>}
                  {draft.actions.header.broadcastAllTvsBtn && <span className="badge badge-warning">Broadcast to All TVs</span>}
                  {draft.actions.header.pairNewTvBtn && <span className="badge badge-purple">Pair New TV</span>}
                  {!draft.actions.header.tvStatusBadge && !draft.actions.header.broadcastAllTvsBtn && !draft.actions.header.pairNewTvBtn && (
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Only Sign Out / Help visible in header.</span>
                  )}
                </div>
              </div>

              <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '12px', backgroundColor: '#FFFFFF' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                  Buttons &amp; Controls Inside Visible Pages
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {previewSidebarItems.map((it) => (
                    <div key={it.label} style={{ fontSize: '12px', paddingBottom: '6px', borderBottom: '1px solid var(--bg-main)' }}>
                      <strong style={{ color: 'var(--dark)' }}>{it.label}:</strong>{' '}
                      {it.buttons.length > 0 ? it.buttons.join(' • ') : <span style={{ color: 'var(--text-muted)' }}>View only</span>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Empty Data Access Warning Confirmation Modal */}
      <ErrorBoundary
        isModal
        resetKey={`scope-warn-${String(Boolean(emptyScopeWarningModal))}`}
        scopeLabel="Data Access Warning"
        onClose={() => setEmptyScopeWarningModal(null)}
      >
      {emptyScopeWarningModal && (
        <div
          className="modal-overlay"
          style={{ zIndex: 1200 }}
          onClick={() => setEmptyScopeWarningModal(null)}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '480px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <AlertTriangle size={18} color="var(--warning)" />
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)' }}>
                  Data Access Warning
                </h3>
              </div>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-main)', margin: 0 }}>
                This user has access to sections that will appear empty because 0 resources are assigned:
              </p>
              <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '12px', color: 'var(--danger)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {emptyScopeWarningModal.map((w, idx) => (
                  <li key={idx} style={{ lineHeight: 1.4 }}>{w}</li>
                ))}
              </ul>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: 0 }}>
                You can configure assigned departments and screens now in Data Access, or save anyway.
              </p>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setEmptyScopeWarningModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setEmptyScopeWarningModal(null);
                  onSelectEditorTab('data');
                }}
              >
                Go to Data Access
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setEmptyScopeWarningModal(null);
                  executeSave();
                }}
              >
                Save anyway
              </button>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>
    </div>
  );
};
