import React, { useState } from 'react';
import {
  Tv,
  Plus,
  Search,
  RotateCcw,
  Sliders,
  Play,
  Pause,
  Power,
  Trash2,
  ExternalLink,
  Layers,
  LayoutGrid,
  List,
  Edit2,
  X,
  Radio,
  Maximize,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Volume2,
  VolumeX,
  Megaphone,
} from 'lucide-react';
import { AuthUser, Screen, Department } from '../types';
import { api } from '../services/api';
import { hasQueueUrlMismatch, formatScreenContentLabel } from '../utils/visitingHours';
import { usePermissions } from '../context/PermissionContext';
import { ScreenSoundControl } from '../components/ScreenSoundControl';
import { BulkSoundModal } from '../components/BulkSoundModal';
import { AnnouncementModal } from '../components/AnnouncementModal';
import { AutoSpeakModal } from '../components/AutoSpeakModal';
import { ErrorBoundary } from '../components/ErrorBoundary';

interface ScreensPageProps {
  screens: Screen[];
  departments: Department[];
  currentUser?: AuthUser | null;
  onSelectScreen: (screen: Screen) => void;
  onOpenPairModal: () => void;
  onRefreshScreens: () => void;
  onOpenLiveFeed?: (screen: Screen) => void;
}

export const ScreensPage: React.FC<ScreensPageProps> = ({
  screens,
  departments,
  onSelectScreen,
  onOpenPairModal,
  onRefreshScreens,
}) => {
  const {
    user,
    can,
    canAny,
    filterAllowedScreens,
    filterAllowedDepartments,
    canAccessScreen,
  } = usePermissions();
  const canToggleViewMode = can('screens.viewMode.toggle');
  const canPair = can('screens.pair');
  const canViewDetail = can('screens.detail.view');
  const canEditNameLoc = can('screens.nameLocation.edit');
  const canEditDept = can('screens.department.edit');
  const canEditQueue = can('screens.queueUrl.edit');
  const canQuickEditModal = canEditNameLoc || canEditDept || canEditQueue;
  const canTogglePause = can('screens.pause.toggle');
  const canTogglePower = can('screens.power.toggle');
  const canRestartPlayer = can('screens.cmd.restart');
  const canTestPacket = canAny(['screens.perScreenEmergency', 'screens.cmd.testPacket']);
  const canMinimizeApp = can('screens.cmd.minimizeApp');
  const canBringFront = can('screens.cmd.bringToFront');
  const canOpenPublicLink = can('screens.publicLink.open');
  const canDelete = can('screens.delete');
  const canControlSound = can('screens.sound.control');
  const canControlSoundAll = can('screens.sound.controlAll');
  const canMakeAnnouncement = can('screens.speech.makeAnnouncement');
  const canManageAutoSpeak = can('screens.speech.manageAutoSpeak');
  const canAnnounceAllTvs = can('screens.speech.announceAllTvs');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedDoctor, setSelectedDoctor] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [showBulkSoundModal, setShowBulkSoundModal] = useState(false);
  const [announcementTarget, setAnnouncementTarget] = useState<{
    type: 'single' | 'department' | 'floor' | 'all';
    id?: string;
    name?: string;
  } | null>(null);
  const [autoSpeakTarget, setAutoSpeakTarget] = useState<{
    type: 'single' | 'department' | 'floor' | 'all';
    id?: string;
    name?: string;
    screen?: Screen;
  } | null>(null);

  // Edit screen modal state
  const [editingScreen, setEditingScreen] = useState<Screen | null>(null);
  const [editName, setEditName] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDepartmentId, setEditDepartmentId] = useState('');
  const [editQueueUrl, setEditQueueUrl] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const visibleScreens = React.useMemo(
    () => filterAllowedScreens(screens),
    [filterAllowedScreens, screens]
  );
  const visibleDepartments = React.useMemo(
    () => filterAllowedDepartments(departments),
    [filterAllowedDepartments, departments]
  );

  React.useEffect(() => {
    if (editingScreen && (!canQuickEditModal || !canAccessScreen(editingScreen))) {
      setEditingScreen(null);
    }
  }, [editingScreen, canQuickEditModal, canAccessScreen]);

  // Statistics
  const totalScreens = visibleScreens.length;
  const onlineScreens = visibleScreens.filter((s) => s.connectionStatus === 'online').length;
  const offlineScreens = totalScreens - onlineScreens;
  const needsAttention = visibleScreens.filter(
    (s) => s.healthStatus === 'UPDATE_REQUIRED' || s.healthStatus === 'QUEUE_STALE' || s.connectionStatus === 'offline'
  ).length;

  // Extract unique doctors from queue URLs or names for doctor filter
  const doctorList = Array.from(
    new Set(
      visibleScreens
        .map((s) => {
          const match = s.queueUrl?.match(/DOC\d+/i) || s.name.match(/Doctor\s*\d+|Dr\.\s*\w+/i);
          return match ? match[0] : null;
        })
        .filter(Boolean)
    )
  );

  // Filtered screens
  const filteredScreens = visibleScreens.filter((screen) => {
    const matchesSearch =
      screen.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      screen.location.toLowerCase().includes(searchTerm.toLowerCase()) ||
      screen.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      screen.queueUrl.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesDept = selectedDept === 'all' || screen.departmentId === selectedDept;

    const matchesStatus =
      selectedStatus === 'all' ||
      (selectedStatus === 'online' && screen.connectionStatus === 'online') ||
      (selectedStatus === 'offline' && screen.connectionStatus === 'offline') ||
      (selectedStatus === 'attention' &&
        (screen.healthStatus === 'UPDATE_REQUIRED' || screen.healthStatus === 'QUEUE_STALE'));

    const matchesDoctor =
      selectedDoctor === 'all' ||
      (screen.queueUrl && screen.queueUrl.includes(selectedDoctor)) ||
      screen.name.includes(selectedDoctor);

    return matchesSearch && matchesDept && matchesStatus && matchesDoctor;
  });

  const handleOpenEdit = (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingScreen(screen);
    setEditName(screen.name);
    setEditLocation(screen.location);
    setEditDepartmentId(screen.departmentId);
    setEditQueueUrl(screen.queueUrl || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScreen) return;
    setEditSaving(true);
    try {
      const payload: Record<string, any> = {};
      if (canEditNameLoc) {
        if (editName !== editingScreen.name) payload.name = editName;
        if (editLocation !== editingScreen.location) payload.location = editLocation;
      }
      if (canEditDept && editDepartmentId !== editingScreen.departmentId) {
        payload.departmentId = editDepartmentId;
      }
      if (canEditQueue && editQueueUrl !== (editingScreen.queueUrl || '')) {
        payload.queueUrl = editQueueUrl;
      }
      if (Object.keys(payload).length === 0) {
        setEditingScreen(null);
        return;
      }
      await api.patch(`/screens/${editingScreen.id}`, payload);
      setEditingScreen(null);
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to save screen settings: ${err.response?.data?.message || err.message}`);
    } finally {
      setEditSaving(false);
    }
  };

  const handleTogglePause = async (screenId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.post(`/screens/${screenId}/toggle-pause`);
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to toggle screen playback: ${err.message}`);
    }
  };

  const handleTogglePower = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const nextState = screen.powerState === 'off' ? 'on' : 'off';
      await api.post(`/screens/${screen.id}/power`, { state: nextState });
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to change power state: ${err.message}`);
    }
  };

  const handleRestartScreen = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`Send restart command to "${screen.name}"?`)) return;
    try {
      await api.post(`/screens/${screen.id}/command`, {
        commandType: 'RESTART_PLAYER',
        payload: { force: true },
      });
      alert('Restart command dispatched to TV.');
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to restart: ${err.message}`);
    }
  };

  const handleTestScreen = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.post(`/screens/${screen.id}/command`, {
        commandType: 'EMERGENCY_OVERRIDE',
        payload: {
          title: 'TV DISPLAY CONNECTION TEST',
          message: 'System test packet received successfully. Display engine operational.',
          durationSeconds: 6,
        },
      });
      alert('Test alert dispatched to screen.');
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to test: ${err.message}`);
    }
  };

  const handleCloseApp = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`Are you sure you want to MINIMIZE the TV app on "${screen.name}"?`)) return;
    try {
      await api.post(`/screens/${screen.id}/command`, {
        commandType: 'CLOSE_APP',
      });
      alert('App minimized to background.');
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to close app: ${err.message}`);
    }
  };

  const handleOpenApp = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.post(`/screens/${screen.id}/command`, {
        commandType: 'OPEN_APP',
      });
      alert('Open App command dispatched.');
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to open app: ${err.message}`);
    }
  };

  const handleUnpairScreen = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    if (
      !confirm(
        `Are you sure you want to unpair "${screen.name}"?\n\nThe TV will return to the 6-digit pairing code screen.`
      )
    ) {
      return;
    }
    try {
      await api.post(`/screens/${screen.id}/unpair`);
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to unpair: ${err.message}`);
    }
  };

  const handleDeleteScreen = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    if (
      !confirm(
        `Are you sure you want to DELETE "${screen.name}" entirely from the database?\n\nThis will also unpair the TV and wipe its cache permanently.`
      )
    ) {
      return;
    }
    try {
      await api.delete(`/screens/${screen.id}`);
      onRefreshScreens();
    } catch (err: any) {
      alert(`Failed to delete: ${err.message}`);
    }
  };

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Screens / TVs Management
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Control and monitor connected hospital display units across all OPD wards.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {canControlSoundAll && (
            <button
              className="btn btn-secondary"
              onClick={() => setShowBulkSoundModal(true)}
              title="Control Sound on ALL Hospital TVs"
            >
              <Volume2 size={15} />
              <span>All TVs Sound</span>
            </button>
          )}

          {canAnnounceAllTvs && (
            <button
              className="btn btn-secondary"
              onClick={() => setAnnouncementTarget({ type: 'all', name: 'All Hospital TVs' })}
              title="Broadcast Custom Announcement on ALL Hospital TVs"
            >
              <Megaphone size={15} />
              <span>All TVs Announcement</span>
            </button>
          )}

          {canManageAutoSpeak && (
            <button
              className="btn btn-secondary"
              onClick={() => setAutoSpeakTarget({ type: 'all', name: 'All Hospital TVs' })}
              title="Configure Notice Auto-Speak for ALL Hospital TVs"
            >
              <Radio size={15} />
              <span>All TVs Auto-Speak</span>
            </button>
          )}

          {canPair && (
            <button className="btn btn-primary" onClick={onOpenPairModal}>
              <Plus size={15} />
              <span>Pair New TV</span>
            </button>
          )}
        </div>
      </div>

      {/* Top Statistics Cards (4 Cards) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Total Screens
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--dark)', marginTop: '6px' }}>
            {totalScreens}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Registered displays
          </div>
        </div>

        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Online
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#0E805E', marginTop: '6px' }}>
            {onlineScreens}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Transmitting heartbeats
          </div>
        </div>

        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Offline
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: offlineScreens > 0 ? 'var(--danger)' : 'var(--text-main)', marginTop: '6px' }}>
            {offlineScreens}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Unreachable / disconnected
          </div>
        </div>

        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Needs Attention
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: needsAttention > 0 ? 'var(--warning)' : 'var(--text-main)', marginTop: '6px' }}>
            {needsAttention}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Version drift or stale queue
          </div>
        </div>
      </div>

      {/* Filter and Search Bar Section */}
      <div className="card" style={{ padding: '16px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          {/* Search Input */}
          <div className="search-bar" style={{ flex: '1 1 240px' }}>
            <Search size={16} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Search by TV name, location, doctor, or code..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          {/* Department Filter */}
          <select
            className="form-select"
            style={{ width: 'auto', minWidth: '150px' }}
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
          >
            <option value="all">All Departments</option>
            {visibleDepartments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            className="form-select"
            style={{ width: 'auto', minWidth: '140px' }}
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
            <option value="attention">Needs Attention</option>
          </select>

          {/* Doctor Filter if doctors exist */}
          {doctorList.length > 0 && (
            <select
              className="form-select"
              style={{ width: 'auto', minWidth: '130px' }}
              value={selectedDoctor}
              onChange={(e) => setSelectedDoctor(e.target.value)}
            >
              <option value="all">All Doctors</option>
              {doctorList.map((doc) => (
                <option key={doc} value={doc!}>
                  {doc}
                </option>
              ))}
            </select>
          )}

          {/* View Mode Switcher: Grid vs Table */}
          {canToggleViewMode && (
          <div style={{ display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
            <button
              onClick={() => setViewMode('grid')}
              style={{
                padding: '8px 12px',
                border: 'none',
                backgroundColor: viewMode === 'grid' ? 'var(--primary-subtle)' : '#FFFFFF',
                color: viewMode === 'grid' ? 'var(--primary)' : 'var(--text-secondary)',
                cursor: 'pointer',
              }}
              title="Grid View"
            >
              <LayoutGrid size={16} />
            </button>
            <button
              onClick={() => setViewMode('table')}
              style={{
                padding: '8px 12px',
                border: 'none',
                borderLeft: '1px solid var(--border)',
                backgroundColor: viewMode === 'table' ? 'var(--primary-subtle)' : '#FFFFFF',
                color: viewMode === 'table' ? 'var(--primary)' : 'var(--text-secondary)',
                cursor: 'pointer',
              }}
              title="Table View"
            >
              <List size={16} />
            </button>
          </div>
          )}
        </div>
      </div>

      {/* Main Content: Table or Grid */}
      {visibleScreens.length === 0 && !user?.isSuperAdmin ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
          <Tv size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
            No screens assigned
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            No departments/screens assigned. Contact your administrator.
          </p>
        </div>
      ) : filteredScreens.length === 0 ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
          <Tv size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
            No Matching Screens Found
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Try resetting your search filters or pair a new TV screen.
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        /* Grid View */
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: '18px',
          }}
        >
          {filteredScreens.map((screen) => {
            const dept = departments.find((d) => d.id === screen.departmentId);
            const isOnline = screen.connectionStatus === 'online';
            const isPaused = screen.isPaused;
            const isPowerOff = screen.powerState === 'off';
            const urlMismatch = hasQueueUrlMismatch(screen.queueUrl, dept?.defaultQueueUrl);

            return (
              <div
                key={screen.id}
                className="card"
                onClick={() => { if (canViewDetail) onSelectScreen(screen); }}
                style={{
                  padding: '18px',
                  cursor: canViewDetail ? 'pointer' : 'default',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '14px',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)' }}>
                        {screen.name}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {dept?.name || 'Department'} • {screen.location}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                      <span className={`badge ${isOnline ? 'badge-online' : 'badge-offline'}`}>
                        <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                        {isOnline ? 'Online' : 'Offline'}
                      </span>
                      {isOnline && (
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 600,
                            padding: '2px 6px',
                            borderRadius: '4px',
                            backgroundColor: (() => {
                              const meta = typeof screen.deviceMetadata === 'string' ? JSON.parse(screen.deviceMetadata || '{}') : screen.deviceMetadata || {};
                              return meta.isForeground === false ? '#FEF3C7' : '#E0E7FF';
                            })(),
                            color: (() => {
                              const meta = typeof screen.deviceMetadata === 'string' ? JSON.parse(screen.deviceMetadata || '{}') : screen.deviceMetadata || {};
                              return meta.isForeground === false ? '#92400E' : '#3730A3';
                            })(),
                          }}
                        >
                          {(() => {
                            const meta = typeof screen.deviceMetadata === 'string' ? JSON.parse(screen.deviceMetadata || '{}') : screen.deviceMetadata || {};
                            return meta.isForeground === false ? 'App in Background' : 'App is Open';
                          })()}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Metadata info */}
                  <div
                    style={{
                      margin: '12px 0 0',
                      padding: '10px 12px',
                      backgroundColor: 'var(--bg-main)',
                      borderRadius: 'var(--radius-sm)',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
                      gap: '8px',
                      fontSize: '11px',
                    }}
                  >
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Now Showing:</span>
                      <div style={{ fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>
                        {formatScreenContentLabel(screen.currentContent)}
                      </div>
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Player Version:</span>
                      <div style={{ fontWeight: 600, color: 'var(--primary)', marginTop: '2px' }}>
                        v{screen.playerVersion || '1.0.0'}
                      </div>
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Queue URL:</span>
                      <div style={{ fontWeight: 500, color: 'var(--text-secondary)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {screen.queueUrl || 'None'}
                      </div>
                      {urlMismatch && (
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            marginTop: '4px',
                            fontSize: '10px',
                            fontWeight: 600,
                            color: '#A36B15',
                          }}
                          title={`Differs from ${dept?.name}'s default queue URL (${dept?.defaultQueueUrl})`}
                        >
                          <AlertTriangle size={11} />
                          <span>Differs from dept URL</span>
                        </div>
                      )}
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Last Seen:</span>
                      <div style={{ fontWeight: 500, color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {screen.lastHeartbeat
                          ? new Date(screen.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'Pending'}
                      </div>
                    </div>
                  </div>

                  {canControlSound && (
                    <div style={{ marginTop: '10px' }}>
                      <ScreenSoundControl screen={screen} onUpdated={onRefreshScreens} />
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '8px', fontSize: '11px', marginTop: '6px', flexWrap: 'wrap' }}>
                    <span style={{ color: screen.ttsHindiAvailable === true ? 'var(--success)' : 'var(--danger)', fontWeight: 500 }}>
                      Hindi Voice: {screen.ttsHindiAvailable === true ? 'Available' : 'Not installed'}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>•</span>
                    <span style={{ color: screen.ttsEnglishAvailable === true ? 'var(--success)' : 'var(--danger)', fontWeight: 500 }}>
                      English Voice: {screen.ttsEnglishAvailable === true ? 'Available' : 'Not installed'}
                    </span>
                  </div>
                </div>

                {/* Actions Toolbar */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border)',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {canMakeAnnouncement && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAnnouncementTarget({ type: 'single', id: screen.id, name: screen.name });
                        }}
                        title="Make Remote Announcement"
                        style={{ color: 'var(--primary)', borderColor: 'var(--primary)' }}
                      >
                        <Megaphone size={13} />
                      </button>
                    )}

                    {canManageAutoSpeak && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAutoSpeakTarget({
                            type: 'single',
                            id: screen.id,
                            name: screen.name,
                            screen,
                          });
                        }}
                        title="Auto-Speak Settings"
                        style={{ color: 'var(--info, #3b82f6)', borderColor: 'var(--info, #3b82f6)' }}
                      >
                        <Radio size={13} />
                      </button>
                    )}

                    {canQuickEditModal && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleOpenEdit(screen, e)}
                        title="Edit Screen Details"
                      >
                        <Edit2 size={13} />
                      </button>
                    )}

                    {canTogglePause && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleTogglePause(screen.id, e)}
                        title={isPaused ? 'Resume Playback' : 'Pause Playback'}
                      >
                        {isPaused ? <Play size={13} color="var(--success)" /> : <Pause size={13} color="var(--warning)" />}
                      </button>
                    )}

                    {canTogglePower && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleTogglePower(screen, e)}
                        title={isPowerOff ? 'Power ON Display' : 'Power OFF Standby'}
                      >
                        <Power size={13} color={isPowerOff ? 'var(--danger)' : 'var(--text-secondary)'} />
                      </button>
                    )}

                    {canOpenPublicLink && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          window.open(`/display/${screen.id}`, '_blank');
                        }}
                        title="Open Live TV Display URL"
                      >
                        <ExternalLink size={13} color="var(--primary)" />
                      </button>
                    )}

                    {canRestartPlayer && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleRestartScreen(screen, e)}
                        title="Reboot TV Player"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}

                    {canTestPacket && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleTestScreen(screen, e)}
                        title="Send Test Packet"
                      >
                        <Radio size={13} />
                      </button>
                    )}

                    {canMinimizeApp && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleCloseApp(screen, e)}
                        title="Minimize TV App"
                        style={{ color: 'var(--warning)', borderColor: 'var(--warning)' }}
                      >
                        <X size={13} />
                      </button>
                    )}

                    {canBringFront && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleOpenApp(screen, e)}
                        title="Bring App to Foreground"
                        style={{ color: 'var(--primary)', borderColor: 'var(--primary)' }}
                      >
                        <Maximize size={13} />
                      </button>
                    )}

                    {canDelete && (
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={(e) => handleDeleteScreen(screen, e)}
                        title="Delete TV from System"
                        style={{ color: 'var(--danger)', borderColor: 'rgba(239,68,68,0.3)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  {canViewDetail && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => onSelectScreen(screen)}
                    >
                      <Sliders size={13} />
                      <span>Control</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>TV Name & Code</th>
                <th>Department</th>
                <th>Location</th>
                <th>Current Content</th>
                <th>Queue URL</th>
                <th>Version</th>
                <th>Last Seen</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredScreens.map((screen) => {
                const dept = departments.find((d) => d.id === screen.departmentId);
                const isOnline = screen.connectionStatus === 'online';

                return (
                  <tr key={screen.id} onClick={() => { if (canViewDetail) onSelectScreen(screen); }} style={{ cursor: canViewDetail ? 'pointer' : 'default' }}>
                    <td>
                      <span className={`badge ${isOnline ? 'badge-online' : 'badge-offline'}`}>
                        <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                        {isOnline ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{screen.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{screen.code}</div>
                    </td>
                    <td>{dept?.name || 'Department'}</td>
                    <td>{screen.location}</td>
                    <td>
                      <span className="badge badge-neutral">
                        {formatScreenContentLabel(screen.currentContent)}
                      </span>
                    </td>
                    <td style={{ maxWidth: '180px' }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {screen.queueUrl || '-'}
                      </div>
                      {hasQueueUrlMismatch(screen.queueUrl, dept?.defaultQueueUrl) && (
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '10px',
                            fontWeight: 600,
                            color: '#A36B15',
                            marginTop: '2px',
                          }}
                          title={`Differs from ${dept?.name}'s default queue URL (${dept?.defaultQueueUrl})`}
                        >
                          <AlertTriangle size={11} />
                          <span>Differs from dept URL</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="badge badge-purple">
                        v{screen.playerVersion || '1.0.0'}
                      </span>
                    </td>
                    <td>
                      {screen.lastHeartbeat
                        ? new Date(screen.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : 'Pending'}
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        {canOpenPublicLink && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              window.open(`/display/${screen.id}`, '_blank');
                            }}
                            title="Launch Public TV Display"
                          >
                            <ExternalLink size={13} color="var(--primary)" />
                          </button>
                        )}
                        {canMakeAnnouncement && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAnnouncementTarget({ type: 'single', id: screen.id, name: screen.name });
                            }}
                            title="Make Announcement"
                            style={{ color: 'var(--primary)', borderColor: 'var(--primary)' }}
                          >
                            <Megaphone size={13} />
                          </button>
                        )}
                        {canManageAutoSpeak && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAutoSpeakTarget({
                                type: 'single',
                                id: screen.id,
                                name: screen.name,
                                screen,
                              });
                            }}
                            title="Auto-Speak Settings"
                            style={{ color: 'var(--info, #3b82f6)', borderColor: 'var(--info, #3b82f6)' }}
                          >
                            <Radio size={13} />
                          </button>
                        )}
                        {canQuickEditModal && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => handleOpenEdit(screen, e)}
                            title="Edit"
                          >
                            <Edit2 size={13} />
                          </button>
                        )}
                        {canViewDetail && (
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => onSelectScreen(screen)}
                          >
                            <Sliders size={13} />
                            <span>Control</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => handleDeleteScreen(screen, e)}
                            title="Delete TV from System"
                            style={{ color: 'var(--danger)', borderColor: 'rgba(239,68,68,0.3)' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit Screen Modal */}
      <ErrorBoundary
        isModal
        resetKey={`edit-screen-${editingScreen?.id || 'none'}`}
        scopeLabel="Edit TV Screen Settings"
        onClose={() => setEditingScreen(null)}
      >
      {editingScreen && (
        <div className="modal-overlay" onClick={() => setEditingScreen(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                Edit TV Screen Settings
              </h3>
              <button
                className="btn-ghost"
                onClick={() => setEditingScreen(null)}
                style={{ padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {canEditNameLoc && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">TV Display Name</label>
                      <input
                        type="text"
                        className="form-input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        required
                      />
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Location / Consultation Room</label>
                      <input
                        type="text"
                        className="form-input"
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        required
                      />
                    </div>
                  </>
                )}

                {canEditDept && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Hospital Department</label>
                    <select
                      className="form-select"
                      value={editDepartmentId}
                      onChange={(e) => setEditDepartmentId(e.target.value)}
                      required
                    >
                      {visibleDepartments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {canEditQueue && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Doctor OPD Queue URL</label>
                    <input
                      type="url"
                      className="form-input"
                      value={editQueueUrl}
                      onChange={(e) => setEditQueueUrl(e.target.value)}
                      placeholder="https://hms.jjmhospitalkashipur.com/qd/DOC038"
                      required
                    />
                  {(() => {
                    const selectedEditDept = departments.find((d) => d.id === editDepartmentId);
                    if (!hasQueueUrlMismatch(editQueueUrl, selectedEditDept?.defaultQueueUrl) || !selectedEditDept) {
                      return null;
                    }
                    return (
                      <div
                        style={{
                          marginTop: '8px',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--warning-subtle)',
                          border: '1px solid #FCDFA7',
                          color: '#92400E',
                          fontSize: '12px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: '10px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                          <span>
                            Queue URL differs from <strong>{selectedEditDept.name}</strong>&apos;s default URL (
                            <code>{selectedEditDept.defaultQueueUrl}</code>). Visiting hours follow the assigned
                            department, so this URL may belong to a different doctor.
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setEditQueueUrl(selectedEditDept.defaultQueueUrl)}
                          style={{ flexShrink: 0, fontSize: '11px', padding: '4px 8px' }}
                        >
                          Use Dept URL
                        </button>
                      </div>
                    );
                  })()}
                </div>
                )}
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setEditingScreen(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={editSaving}
                >
                  {editSaving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`screens-bulk-sound-${String(showBulkSoundModal)}`}
        scopeLabel="All TVs Sound Control"
        onClose={() => setShowBulkSoundModal(false)}
      >
      {showBulkSoundModal && (
        <BulkSoundModal
          isOpen={showBulkSoundModal}
          targetType="all"
          screens={visibleScreens}
          onClose={() => setShowBulkSoundModal(false)}
          onSuccess={() => onRefreshScreens()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`screens-announce-${announcementTarget?.type || 'none'}-${announcementTarget?.id || 'all'}`}
        scopeLabel="Make Remote Announcement"
        onClose={() => setAnnouncementTarget(null)}
      >
      {announcementTarget && (
        <AnnouncementModal
          isOpen={!!announcementTarget}
          targetType={announcementTarget.type}
          targetId={announcementTarget.id}
          targetName={announcementTarget.name}
          screens={visibleScreens}
          onClose={() => setAnnouncementTarget(null)}
          onSuccess={() => {
            onRefreshScreens();
          }}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`screens-autospeak-${autoSpeakTarget?.type || 'none'}-${autoSpeakTarget?.id || 'all'}`}
        scopeLabel="TV Auto-Speak Settings"
        onClose={() => setAutoSpeakTarget(null)}
      >
      {autoSpeakTarget && (
        <AutoSpeakModal
          isOpen={!!autoSpeakTarget}
          targetType={autoSpeakTarget.type}
          targetId={autoSpeakTarget.id}
          targetName={autoSpeakTarget.name}
          screens={visibleScreens}
          initialEnabled={autoSpeakTarget.screen?.autoSpeakEnabled ?? true}
          initialIntervalMinutes={autoSpeakTarget.screen?.autoSpeakIntervalMinutes ?? 5}
          initialLanguage={autoSpeakTarget.screen?.autoSpeakLanguage ?? 'both'}
          onClose={() => setAutoSpeakTarget(null)}
          onSuccess={() => onRefreshScreens()}
        />
      )}
      </ErrorBoundary>
    </div>
  );
};
