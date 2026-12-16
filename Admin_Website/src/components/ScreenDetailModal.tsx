import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  RefreshCw,
  ExternalLink,
  Tv,
  Play,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Layers,
  Radio,
  Sliders,
  ShieldAlert,
  Send,
  Zap,
  Megaphone,
} from 'lucide-react';
import { AuthUser, Screen, Department, Floor, DeviceCommand, CommandType, Campaign } from '../types';
import { api } from '../services/api';
import { getSocket } from '../services/socket';
import { hasQueueUrlMismatch, formatScreenContentLabel } from '../utils/visitingHours';
import { buildFloorLocationOptions } from '../utils/floorOptions';
import { usePermissions } from '../context/PermissionContext';
import { ScreenSoundControl } from './ScreenSoundControl';
import { AnnouncementModal } from './AnnouncementModal';
import { AutoSpeakModal } from './AutoSpeakModal';
import { ErrorBoundary } from './ErrorBoundary';

interface ScreenDetailModalProps {
  screen: Screen | null;
  departments: Department[];
  floors?: Floor[];
  campaigns: Campaign[];
  currentUser?: AuthUser | null;
  isOpen: boolean;
  onClose: () => void;
  onRefreshList: () => void;
}

export const ScreenDetailModal: React.FC<ScreenDetailModalProps> = ({
  screen,
  departments,
  floors = [],
  campaigns,
  isOpen,
  onClose,
  onRefreshList,
}) => {
  const {
    can,
    filterAllowedDepartments,
    filterAllowedCampaigns,
    canAccessScreen,
  } = usePermissions();
  const canViewDetail = can('screens.detail.view');
  const canCmdReload = can('screens.cmd.reloadQueue');
  const canCmdPlayAd = can('screens.cmd.playAd');
  const canCmdSync = can('screens.cmd.sync');
  const canCmdEmergency = can('screens.perScreenEmergency');
  const canCmdRestart = can('screens.cmd.restart');
  const canCmdSnapshot = can('screens.cmd.snapshot');
  const canCmdClearCache = can('screens.cmd.clearCache');
  const canViewCmdHistory = can('screens.commandHistory.view');
  const canOpenPublicLink = can('screens.publicLink.open');
  const canOpenHmsLink = can('screens.hmsLink.open');
  const canEditNameLoc = can('screens.nameLocation.edit');
  const canEditDept = can('screens.department.edit');
  const canEditQueue = can('screens.queueUrl.edit');
  const canEditPlayback = can('screens.playbackOverride.edit');
  const canEditRotation = can('screens.rotation.edit');
  const canEditThreshold = can('screens.staleThreshold.edit');
  const canControlSound = can('screens.sound.control');
  const canMakeAnnouncement = can('screens.speech.makeAnnouncement');
  const canManageAutoSpeak = can('screens.speech.manageAutoSpeak');
  const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
  const [showAutoSpeakModal, setShowAutoSpeakModal] = useState(false);
  const canShowConfigTab =
    canEditNameLoc || canEditDept || canEditQueue || canEditPlayback || canEditRotation || canEditThreshold;

  const visibleDepartments = useMemo(
    () => filterAllowedDepartments(departments),
    [filterAllowedDepartments, departments]
  );
  const floorOptions = useMemo(
    () => buildFloorLocationOptions(floors, visibleDepartments),
    [floors, visibleDepartments]
  );
  const visibleCampaigns = useMemo(
    () => filterAllowedCampaigns(campaigns),
    [filterAllowedCampaigns, campaigns]
  );

  const [activeTab, setActiveTab] = useState<'control' | 'commands' | 'settings'>('control');
  const [queueUrl, setQueueUrl] = useState(screen?.queueUrl || '');
  const [name, setName] = useState(screen?.name || '');
  const [departmentId, setDepartmentId] = useState(screen?.departmentId || '');
  const [location, setLocation] = useState(screen?.location || '');
  const [staleThreshold, setStaleThreshold] = useState(screen?.staleThresholdSeconds || 180);
  const [currentCampaignId, setCurrentCampaignId] = useState(screen?.currentCampaignId || '');
  const [rotation, setRotation] = useState(screen?.rotation || 0);

  const [isUpdating, setIsUpdating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Command Execution State
  const [activeCommand, setActiveCommand] = useState<DeviceCommand | null>(null);
  const [recentCommands, setRecentCommands] = useState<DeviceCommand[]>([]);
  const [isExecutingCommand, setIsExecutingCommand] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && (!screen || !canViewDetail || !canAccessScreen(screen))) {
      onClose();
    }
  }, [isOpen, screen, canViewDetail, canAccessScreen, onClose]);

  useEffect(() => {
    if (activeTab === 'commands' && !canViewCmdHistory) {
      setActiveTab('control');
    } else if (activeTab === 'settings' && !canShowConfigTab) {
      setActiveTab('control');
    }
  }, [activeTab, canViewCmdHistory, canShowConfigTab]);

  const dept = visibleDepartments.find((d) => d.id === screen?.departmentId) || departments.find((d) => d.id === screen?.departmentId);
  const selectedFormDept = visibleDepartments.find((d) => d.id === departmentId);
  const isOnline = screen?.connectionStatus === 'online';
  const hasSavedUrlMismatch = hasQueueUrlMismatch(screen?.queueUrl || '', dept?.defaultQueueUrl);
  const hasFormUrlMismatch = hasQueueUrlMismatch(queueUrl, selectedFormDept?.defaultQueueUrl);

  const fetchRecentCommands = async () => {
    if (!screen || !canViewCmdHistory) return;
    try {
      const res = await api.get(`/screens/${screen.id}/commands`);
      if (res.data.success && res.data.commands) {
        setRecentCommands(res.data.commands);
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (!screen) return;
    if (canViewCmdHistory) {
      fetchRecentCommands();
    }

    const socket = getSocket();
    const handleCommandUpdate = (data: any) => {
      if (data.screenId === screen.id) {
        setActiveCommand((prev) => {
          if (prev && prev.id === data.commandId) {
            return { ...prev, status: data.status, errorMessage: data.errorMessage };
          }
          return prev;
        });
        if (canViewCmdHistory) {
          fetchRecentCommands();
        }
        if (data.status === 'ACKNOWLEDGED') {
          onRefreshList();
        }
      }
    };

    socket.on('command:status_updated', handleCommandUpdate);
    return () => {
      socket.off('command:status_updated', handleCommandUpdate);
    };
  }, [screen?.id, canViewCmdHistory]);

  if (!isOpen || !screen || !canViewDetail || !canAccessScreen(screen)) return null;

  const dispatchCommand = async (type: CommandType, payload: any = {}) => {
    setIsExecutingCommand(type);
    setFeedback(null);
    try {
      const res = await api.post(`/screens/${screen.id}/command`, {
        commandType: type,
        payload,
      });

      if (res.data.success && res.data.command) {
        setActiveCommand(res.data.command);
        fetchRecentCommands();
        setFeedback(`Command "${type}" dispatched with ID: ${res.data.command.id}`);
      }
    } catch (err: any) {
      setFeedback(`Dispatch error: ${err.message}`);
    } finally {
      setIsExecutingCommand(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsUpdating(true);
    setFeedback(null);
    try {
      const payload: Record<string, any> = {};
      if (canEditNameLoc) {
        if (name !== screen.name) payload.name = name;
        if (location !== screen.location) payload.location = location;
      }
      if (canEditDept && departmentId !== screen.departmentId) {
        payload.departmentId = departmentId;
      }
      if (canEditQueue && queueUrl !== screen.queueUrl) {
        payload.queueUrl = queueUrl;
      }
      if (canEditThreshold && Number(staleThreshold) !== Number(screen.staleThresholdSeconds || 180)) {
        payload.staleThresholdSeconds = Number(staleThreshold);
      }
      if (canEditRotation && Number(rotation) !== Number(screen.rotation || 0)) {
        payload.rotation = Number(rotation);
      }
      if (canEditPlayback && (currentCampaignId || null) !== (screen.currentCampaignId || null)) {
        payload.currentCampaignId = currentCampaignId || null;
      }
      if (Object.keys(payload).length === 0) {
        setFeedback('No changes to save.');
        setIsUpdating(false);
        return;
      }
      await api.patch(`/screens/${screen.id}`, payload);
      setFeedback('Screen settings successfully updated.');
      onRefreshList();
    } catch (err: any) {
      setFeedback(`Update failed: ${err.response?.data?.message || err.message}`);
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '780px', width: '95%' }}
      >
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--primary-subtle)',
                color: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Tv size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--dark)' }}>
                  {screen.name}
                </h3>
                <span className={`badge ${isOnline ? 'badge-online' : 'badge-offline'}`}>
                  <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                  {isOnline ? 'Online' : 'Offline'}
                </span>
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                {dept?.name || 'Department'} • {screen.location} • Code: {screen.code}
              </div>
            </div>
          </div>

          <button className="btn-ghost" onClick={onClose} style={{ padding: '4px' }}>
            <X size={20} />
          </button>
        </div>

        {/* Tab Navigation */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--border)',
            padding: '0 24px',
            backgroundColor: '#FAF8FC',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          {[
            { id: 'control', label: 'Live Control & Preview', show: true },
            { id: 'commands', label: '5-Stage Command Timeline', show: canViewCmdHistory },
            { id: 'settings', label: 'Configuration', show: canShowConfigTab },
          ]
            .filter((tab) => tab.show)
            .map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                style={{
                  padding: '12px 14px',
                  border: 'none',
                  background: 'none',
                  fontSize: '13px',
                  fontWeight: activeTab === tab.id ? 700 : 500,
                  color: activeTab === tab.id ? 'var(--primary)' : 'var(--text-secondary)',
                  borderBottom: activeTab === tab.id ? '2px solid var(--primary)' : '2px solid transparent',
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            ))}
        </div>

        {/* Modal Body */}
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Tab 1: Live Control & Preview */}
          {activeTab === 'control' && (
            <>
              {hasSavedUrlMismatch && dept && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--warning-subtle)',
                    border: '1px solid #FCDFA7',
                    color: '#92400E',
                    fontSize: '12px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px',
                  }}
                >
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <div>
                    <strong>Queue URL mismatch:</strong> This TV&apos;s Queue URL differs from{' '}
                    <strong>{dept.name}</strong>&apos;s default queue URL ({dept.defaultQueueUrl}). Visiting hours
                    follow the assigned department and may not match this doctor.
                  </div>
                </div>
              )}

              {/* Live TV Preview Frame */}
              <div className="tv-preview-frame">
                <div className="tv-preview-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#FFFFFF', fontWeight: 600 }}>
                    <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                    <span>Now Playing: {formatScreenContentLabel(screen.currentContent)}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    {canOpenPublicLink && (
                      <a
                        href={`/display/${screen.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#EF5A7C', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}
                      >
                        <span>Launch Public TV Display</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                    {canOpenHmsLink && screen.queueUrl && (
                      <a
                        href={screen.queueUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#C8BED1', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        <span>Open HMS</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    flex: 1,
                    backgroundColor: '#111019',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                  }}
                >
                  {screen.latestSnapshot ? (
                    <img
                      src={screen.latestSnapshot}
                      alt="Screen Live Feed"
                      style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                    />
                  ) : (
                    <div style={{ textAlign: 'center', padding: '20px' }}>
                      <Tv size={32} color="#454054" style={{ margin: '0 auto 8px' }} />
                      <div style={{ color: '#E4DFEC', fontSize: '14px', fontWeight: 600 }}>
                        {screen.queueUrl ? 'Doctor OPD Queue Display Active' : 'No Content Assigned'}
                      </div>
                      <div style={{ color: '#888296', fontSize: '12px', marginTop: '2px' }}>
                        {screen.queueUrl}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Mode Controls */}
              {(canCmdReload || canCmdPlayAd || canCmdSync || canCmdEmergency) && (
              <div>
                <label className="form-label">Immediate Playback Override</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '8px' }}>
                  {canCmdReload && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => dispatchCommand('RELOAD_QUEUE', { force: true })}
                      disabled={!!isExecutingCommand}
                    >
                      <RefreshCw size={13} className={isExecutingCommand === 'RELOAD_QUEUE' ? 'spin' : ''} />
                      <span>Play Queue</span>
                    </button>
                  )}

                  {canCmdPlayAd && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => dispatchCommand('PLAY_CAMPAIGN', { content: 'ad' })}
                      disabled={!!isExecutingCommand}
                    >
                      <Play size={13} />
                      <span>Play Ad</span>
                    </button>
                  )}

                  {canCmdSync && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => dispatchCommand('SYNC_CONFIG')}
                      disabled={!!isExecutingCommand}
                    >
                      <Layers size={13} />
                      <span>Sync State</span>
                    </button>
                  )}

                  {canCmdEmergency && (
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        dispatchCommand('EMERGENCY_OVERRIDE', {
                          title: 'HOSPITAL OVERRIDE TEST',
                          message: 'Emergency priority broadcast test active.',
                          durationSeconds: 10,
                        })
                      }
                      disabled={!!isExecutingCommand}
                    >
                      <ShieldAlert size={13} />
                      <span>Emergency Alert</span>
                    </button>
                  )}
                </div>
              </div>
              )}

              {/* Device System Controls */}
              {(canCmdRestart || canCmdSnapshot || canCmdClearCache) && (
              <div>
                <label className="form-label">Device Maintenance Controls</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {canCmdRestart && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => dispatchCommand('RESTART_PLAYER', { force: true })}
                      disabled={!!isExecutingCommand}
                    >
                      <RotateCcw size={13} />
                      <span>Restart TV Player</span>
                    </button>
                  )}

                  {canCmdSnapshot && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => dispatchCommand('TAKE_SNAPSHOT')}
                      disabled={!!isExecutingCommand}
                    >
                      <Tv size={13} />
                      <span>Capture Snapshot</span>
                    </button>
                  )}

                  {canCmdClearCache && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => dispatchCommand('CLEAR_CACHE')}
                      disabled={!!isExecutingCommand}
                    >
                      <span>Clear Local Cache</span>
                    </button>
                  )}
                </div>
              </div>
              )}

              {/* Remote TV Sound Control */}
              {canControlSound && (
                <div>
                  <label className="form-label">Sound & Volume Control</label>
                  <ScreenSoundControl screen={screen} onUpdated={onRefreshList} />
                </div>
              )}

              {/* Native Voice & Remote Speech Controls */}
              {(canMakeAnnouncement || canManageAutoSpeak) && (
                <div style={{ padding: '14px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border)', marginTop: '10px' }}>
                  <label className="form-label" style={{ marginBottom: '8px' }}>Speech & Announcements</label>
                  <div style={{ display: 'flex', gap: '12px', fontSize: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
                    <span style={{ color: screen.ttsHindiAvailable === true ? 'var(--success)' : 'var(--danger)', fontWeight: 500 }}>
                      Hindi Voice: {screen.ttsHindiAvailable === true ? 'Available' : 'Not installed on TV'}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>•</span>
                    <span style={{ color: screen.ttsEnglishAvailable === true ? 'var(--success)' : 'var(--danger)', fontWeight: 500 }}>
                      English Voice: {screen.ttsEnglishAvailable === true ? 'Available' : 'Not installed on TV'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    {canMakeAnnouncement && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setShowAnnouncementModal(true)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Megaphone size={14} />
                        <span>Make Announcement</span>
                      </button>
                    )}

                    {canManageAutoSpeak && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setShowAutoSpeakModal(true)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Radio size={14} />
                        <span>Auto-Speak Settings</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Tab 2: 5-Stage Command Execution Timeline */}
          {activeTab === 'commands' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                Audited transactional execution timeline across 5 handshake stages:
              </div>

              {/* Active Command Stage Indicator */}
              {activeCommand && (
                <div
                  style={{
                    padding: '14px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dark)' }}>
                      Active: {activeCommand.commandType} ({activeCommand.id})
                    </span>
                    <span className="badge badge-purple">{activeCommand.status}</span>
                  </div>

                  {/* 5-Stage Visual Stepper */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center' }}>
                    {['CREATED', 'SENT', 'RECEIVED', 'APPLIED', 'ACKNOWLEDGED'].map((stage, i) => {
                      const stages = ['CREATED', 'SENT', 'RECEIVED', 'APPLIED', 'ACKNOWLEDGED'];
                      const currentIdx = stages.indexOf(activeCommand.status);
                      const isPastOrCurrent = currentIdx >= i;

                      return (
                        <div
                          key={stage}
                          style={{
                            flex: '1 1 60px',
                            padding: '6px 2px',
                            borderRadius: '4px',
                            backgroundColor: isPastOrCurrent ? 'var(--primary)' : '#EDE8F2',
                            color: isPastOrCurrent ? '#FFFFFF' : 'var(--text-muted)',
                            fontSize: '10px',
                            fontWeight: 700,
                            textAlign: 'center',
                          }}
                        >
                          {stage}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Recent Commands Table */}
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Command</th>
                      <th>Status</th>
                      <th>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentCommands.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                          No commands dispatched yet
                        </td>
                      </tr>
                    ) : (
                      recentCommands.map((cmd) => (
                        <tr key={cmd.id}>
                          <td>{new Date(cmd.createdAt).toLocaleTimeString()}</td>
                          <td>
                            <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{cmd.commandType}</div>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{cmd.id}</div>
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                cmd.status === 'ACKNOWLEDGED'
                                  ? 'badge-online'
                                  : cmd.status === 'FAILED'
                                  ? 'badge-offline'
                                  : 'badge-purple'
                              }`}
                            >
                              {cmd.status}
                            </span>
                          </td>
                          <td>
                            {cmd.acknowledgedAt && cmd.sentAt
                              ? `${new Date(cmd.acknowledgedAt).getTime() - new Date(cmd.sentAt).getTime()}ms`
                              : '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 3: Settings Form */}
          {activeTab === 'settings' && canShowConfigTab && (
            <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {canEditNameLoc && (
                <>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">TV Name</label>
                    <input
                      type="text"
                      className="form-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Location (Floor)</label>
                    <select
                      className="form-select"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      required
                    >
                      {location && !floorOptions.includes(location) && (
                        <option value={location}>{location} (Current)</option>
                      )}
                      {floorOptions.length === 0 ? (
                        <option value="Unassigned">Unassigned</option>
                      ) : (
                        floorOptions.map((flName) => (
                          <option key={flName} value={flName}>
                            {flName}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </>
              )}

              {canEditDept && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Department</label>
                  <select
                    className="form-select"
                    value={departmentId}
                    onChange={(e) => {
                      const newDeptId = e.target.value;
                      setDepartmentId(newDeptId);
                      const dept = departments.find((d) => d.id === newDeptId);
                      if (dept && dept.defaultQueueUrl) {
                        setQueueUrl(dept.defaultQueueUrl);
                      }
                    }}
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
                    value={queueUrl}
                    onChange={(e) => setQueueUrl(e.target.value)}
                    required
                  />
                  {hasFormUrlMismatch && selectedFormDept && (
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
                          This Queue URL differs from <strong>{selectedFormDept.name}</strong>&apos;s default queue URL (
                          <code>{selectedFormDept.defaultQueueUrl}</code>). Visiting hours belong to the selected
                          department, so this URL may belong to a different doctor.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setQueueUrl(selectedFormDept.defaultQueueUrl)}
                        style={{ flexShrink: 0, fontSize: '11px', padding: '4px 8px' }}
                      >
                        Use Dept URL
                      </button>
                    </div>
                  )}
                </div>
              )}

              {canEditThreshold && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Queue Staleness Threshold (seconds)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={staleThreshold}
                    onChange={(e) => setStaleThreshold(Number(e.target.value))}
                    min={30}
                    max={1200}
                  />
                </div>
              )}

              {canEditPlayback && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Active Campaign (Override)</label>
                  <select
                    className="form-select"
                    value={currentCampaignId}
                    onChange={(e) => setCurrentCampaignId(e.target.value)}
                  >
                    <option value="">None (No Override — Follow Target Scope &amp; Queue)</option>
                    <option value="NONE">Force Queue Only (No Ads)</option>
                    {visibleCampaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {canEditRotation && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Screen Rotation</label>
                  <select
                    className="form-select"
                    value={rotation}
                    onChange={(e) => setRotation(Number(e.target.value))}
                  >
                    <option value={0}>0° (Landscape Default)</option>
                    <option value={90}>90° (Portrait / Vertical)</option>
                    <option value={180}>180° (Upside Down)</option>
                    <option value={270}>270° (Portrait Inverted)</option>
                  </select>
                </div>
              )}

              <button type="submit" className="btn btn-primary" disabled={isUpdating}>
                {isUpdating ? 'Saving...' : 'Save Configuration'}
              </button>
            </form>
          )}

          {feedback && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '12px',
                fontWeight: 500,
                backgroundColor: feedback.includes('error') ? 'var(--danger-subtle)' : 'var(--success-subtle)',
                color: feedback.includes('error') ? 'var(--danger)' : '#0E805E',
                border: `1px solid ${feedback.includes('error') ? '#F8C8CB' : '#C4F0E1'}`,
              }}
            >
              {feedback}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button className="btn btn-outline btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <ErrorBoundary
        isModal
        resetKey={`screen-announce-${screen.id}-${String(showAnnouncementModal)}`}
        scopeLabel="Make Remote Announcement"
        onClose={() => setShowAnnouncementModal(false)}
      >
        {showAnnouncementModal && (
          <AnnouncementModal
            isOpen={showAnnouncementModal}
            targetType="single"
            targetId={screen.id}
            targetName={screen.name}
            screens={[screen]}
            onClose={() => setShowAnnouncementModal(false)}
            onSuccess={() => onRefreshList()}
          />
        )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`screen-autospeak-${screen.id}-${String(showAutoSpeakModal)}`}
        scopeLabel="TV Auto-Speak Settings"
        onClose={() => setShowAutoSpeakModal(false)}
      >
        {showAutoSpeakModal && (
          <AutoSpeakModal
            isOpen={showAutoSpeakModal}
            targetType="single"
            targetId={screen.id}
            targetName={screen.name}
            screens={[screen]}
            initialEnabled={screen.autoSpeakEnabled ?? true}
            initialIntervalMinutes={screen.autoSpeakIntervalMinutes ?? 5}
            initialLanguage={screen.autoSpeakLanguage ?? 'both'}
            onClose={() => setShowAutoSpeakModal(false)}
            onSuccess={() => onRefreshList()}
          />
        )}
      </ErrorBoundary>
    </div>
  );
};
