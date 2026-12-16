import React, { useState, useEffect } from 'react';
import {
  Tv,
  Megaphone,
  Image as ImageIcon,
  CheckCircle2,
  AlertTriangle,
  Play,
  Pause,
  Power,
  Sliders,
  Send,
  Radio,
  Clock,
  ExternalLink,
  ShieldAlert,
  Building2,
  Info,
} from 'lucide-react';
import { AuthUser, Screen, Department, MediaItem, Campaign } from '../types';
import { formatScreenContentLabel } from '../utils/visitingHours';
import { api } from '../services/api';
import { usePermissions } from '../context/PermissionContext';

interface DashboardProps {
  screens: Screen[];
  departments: Department[];
  media: MediaItem[];
  campaigns: Campaign[];
  currentUser?: AuthUser | null;
  onSelectScreen: (screen: Screen) => void;
  onOpenPairModal: () => void;
  onOpenGlobalModal: () => void;
  onNavigateToLiveFeeds?: () => void;
  onRefresh?: () => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  screens,
  departments,
  media,
  campaigns,
  currentUser,
  onSelectScreen,
  onOpenPairModal,
  onOpenGlobalModal,
  onNavigateToLiveFeeds,
  onRefresh,
}) => {
  const {
    user: ctxUser,
    can,
    canAccessPage: canOpenPage,
    filterAllowedScreens,
    filterAllowedDepartments,
    filterAllowedMedia,
    filterAllowedCampaigns,
  } = usePermissions();

  const activeUser = currentUser || ctxUser;
  const allowedScreens = filterAllowedScreens(screens);
  const allowedDepts = filterAllowedDepartments(departments);
  const allowedMedia = filterAllowedMedia(media);
  const allowedCampaigns = filterAllowedCampaigns(campaigns);

  const canViewKpis = can('dashboard.kpis.view');
  const canSeeCampaignsKpi = can('campaigns.view');
  const canSeeMediaKpi = can('media.view') || can('dashboard.broadcastWidget');
  const canOneClick = can('dashboard.oneClickBroadcast') && can('campaigns.globalBroadcast');
  const canPair = can('dashboard.pairNew');
  const canBroadcastWidget = can('dashboard.broadcastWidget');
  const canTargetAll = can('dashboard.broadcastWidget.allTvs') && can('campaigns.globalBroadcast');
  const canTargetDept = can('dashboard.broadcastWidget.dept');
  const canTargetScreen = can('dashboard.broadcastWidget.screen');
  const canLiveStatus = can('dashboard.liveStatus.view');
  const canViewLiveFeedsLink = can('dashboard.liveFeedsLink') && canOpenPage('live-feeds');
  const canViewScreenOverview = can('dashboard.screenOverview.view');
  const canQuickControls = can('dashboard.quickControls');
  const canQuickPause = canQuickControls && can('screens.pause.toggle');
  const canQuickPower = canQuickControls && can('screens.power.toggle');
  const canScreenManageLink = can('dashboard.screenManageLink') && can('screens.detail.view');

  const onlineCount = allowedScreens.filter((s) => s.connectionStatus === 'online').length;
  const offlineCount = allowedScreens.length - onlineCount;
  const staleScreens = allowedScreens.filter((s) => s.healthStatus === 'QUEUE_STALE');
  const activeCampaignsCount = allowedCampaigns.filter((c) => c.status === 'active').length;

  // Broadcast state (auto-pick first allowed target)
  const defaultTarget: 'all' | 'department' | 'screen' = canTargetAll
    ? 'all'
    : canTargetDept
    ? 'department'
    : 'screen';
  const getInitialTargetsForMode = (mode: 'all' | 'department' | 'screen'): string[] => {
    if (mode === 'department') return allowedDepts[0]?.id ? [allowedDepts[0].id] : [];
    if (mode === 'screen') return allowedScreens[0]?.id ? [allowedScreens[0].id] : [];
    return [];
  };
  const [broadcastTarget, setBroadcastTarget] = useState<'all' | 'department' | 'screen'>(defaultTarget);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>(() => getInitialTargetsForMode(defaultTarget));
  const [broadcastTitle, setBroadcastTitle] = useState('Hospital General Awareness Broadcast');
  const [broadcastMediaId, setBroadcastMediaId] = useState(allowedMedia[0]?.id || '');
  const [broadcastDuration, setBroadcastDuration] = useState(30);
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastFeedback, setBroadcastFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (
      (broadcastTarget === 'all' && !canTargetAll) ||
      (broadcastTarget === 'department' && !canTargetDept) ||
      (broadcastTarget === 'screen' && !canTargetScreen)
    ) {
      setBroadcastTarget(defaultTarget);
      setSelectedTargetIds(
        defaultTarget === 'department'
          ? (allowedDepts[0]?.id ? [allowedDepts[0].id] : [])
          : defaultTarget === 'screen'
          ? (allowedScreens[0]?.id ? [allowedScreens[0].id] : [])
          : []
      );
    }
  }, [broadcastTarget, canTargetAll, canTargetDept, canTargetScreen, defaultTarget]);

  const handleCreateBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBroadcasting(true);
    setBroadcastFeedback(null);
    try {
      const selectedMedia = allowedMedia.find((m) => m.id === broadcastMediaId) || allowedMedia[0];
      if (!selectedMedia) {
        throw new Error('Please upload or select an accessible media asset first');
      }

      if (broadcastTarget === 'all') {
        await api.post('/campaigns/broadcast-global', {
          name: broadcastTitle,
          mediaId: selectedMedia.id,
          mediaUrl: selectedMedia.url,
          priority: 80,
          duration: Number(broadcastDuration),
        });
      } else {
        const isVideo = selectedMedia.type === 'video';
        const validSet = new Set(
          broadcastTarget === 'department'
            ? allowedDepts.map((d) => d.id)
            : allowedScreens.map((s) => s.id)
        );
        const finalTargetIds = Array.from(new Set(selectedTargetIds.filter((id) => validSet.has(id))));
        if (finalTargetIds.length === 0) {
          throw new Error(`Please select at least one ${broadcastTarget === 'department' ? 'department' : 'screen'}.`);
        }
        
        await api.post('/campaigns', {
          name: broadcastTitle,
          type: broadcastTarget,
          contentType: isVideo ? 'single_video_only' : 'single_image_only',
          mediaId: selectedMedia.id,
          mediaUrl: selectedMedia.url,
          priority: 85,
          intervalMinutes: 1,
          displayDurationSeconds: Number(broadcastDuration),
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          status: 'active',
          targetIds: finalTargetIds,
        });
      }

      setBroadcastFeedback('Broadcast successfully initiated across selected hospital displays.');
      onRefresh?.();
      setTimeout(() => setBroadcastFeedback(null), 5000);
    } catch (err: any) {
      setBroadcastFeedback(`Error creating broadcast: ${err?.response?.data?.message || err.message}`);
    } finally {
      setIsBroadcasting(false);
    }
  };

  const handleTogglePause = async (screenId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.post(`/screens/${screenId}/toggle-pause`);
      onRefresh?.();
    } catch (err: any) {
      alert(`Failed to pause/resume screen: ${err.message}`);
    }
  };

  const handleTogglePower = async (screen: Screen, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const nextState = screen.powerState === 'off' ? 'on' : 'off';
      await api.post(`/screens/${screen.id}/power`, { state: nextState });
      onRefresh?.();
    } catch (err: any) {
      alert(`Failed to change power state: ${err.message}`);
    }
  };

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Top Banner / Heading */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Hospital Overview
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Monitor, control and broadcast content across all connected hospital displays.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          {canOneClick && (
            <button className="btn btn-secondary btn-sm" onClick={onOpenGlobalModal}>
              <Megaphone size={14} />
              <span>1-Click Broadcast</span>
            </button>
          )}
          {canPair && (
            <button className="btn btn-primary btn-sm" onClick={onOpenPairModal}>
              <Tv size={14} />
              <span>Pair New TV</span>
            </button>
          )}
        </div>
      </div>

      {/* Data Access Empty Scope Helper */}
      {!activeUser?.isSuperAdmin &&
        allowedDepts.length === 0 &&
        allowedScreens.length === 0 &&
        allowedCampaigns.length === 0 &&
        allowedMedia.length === 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: '#EFF6FF',
              border: '1px solid #BFDBFE',
              color: '#1E40AF',
              fontSize: '13px',
              lineHeight: 1.5,
            }}
          >
            <Info size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>No Data Access Assigned Yet:</strong> Your account currently has 0 departments, TVs, media
              assets, or campaigns assigned in Data Access. Ask your Super Admin to grant resource access under{' '}
              <strong>Users &amp; Roles → Permissions → Data Access</strong>.
            </div>
          </div>
        )}

      {/* KPI Cards */}
      {canViewKpis && (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '16px',
        }}
      >
        {/* Total TVs */}
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Total TVs
            </span>
            <div style={{ color: 'var(--primary)', backgroundColor: 'var(--primary-subtle)', padding: '6px', borderRadius: 'var(--radius-sm)' }}>
              <Tv size={16} />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--dark)', lineHeight: 1.1 }}>
            {allowedScreens.length}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            {activeUser?.isSuperAdmin ? 'Across OPDs & departments' : 'In your assigned scope'}
          </div>
        </div>

        {/* Online TVs */}
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Online TVs
            </span>
            <span className="badge badge-online">
              <span className="status-dot online" />
              Live
            </span>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#0E805E', lineHeight: 1.1 }}>
            {onlineCount} <span style={{ fontSize: '16px', fontWeight: 500, color: 'var(--text-muted)' }}>/ {allowedScreens.length}</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            {offlineCount === 0 ? 'All screens operational' : `${offlineCount} screen${offlineCount === 1 ? '' : 's'} offline`}
          </div>
        </div>

        {/* Offline TVs */}
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Offline TVs
            </span>
            <div style={{ color: offlineCount > 0 ? 'var(--danger)' : 'var(--text-muted)', backgroundColor: offlineCount > 0 ? 'var(--danger-subtle)' : '#F1EDF5', padding: '6px', borderRadius: 'var(--radius-sm)' }}>
              <AlertTriangle size={16} />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: offlineCount > 0 ? 'var(--danger)' : 'var(--text-main)', lineHeight: 1.1 }}>
            {offlineCount}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            {offlineCount === 0 ? 'Zero device alerts' : 'Check Wi-Fi or TV power'}
          </div>
        </div>

        {/* Departments */}
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Departments
            </span>
            <div style={{ color: 'var(--primary)', backgroundColor: 'var(--primary-subtle)', padding: '6px', borderRadius: 'var(--radius-sm)' }}>
              <Building2 size={16} />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--dark)', lineHeight: 1.1 }}>
            {allowedDepts.length}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            {activeUser?.isSuperAdmin ? 'Active hospital OPDs' : 'Assigned OPDs & clinics'}
          </div>
        </div>

        {/* Active Campaigns */}
        {canSeeCampaignsKpi && (
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Active Campaigns
            </span>
            <div style={{ color: 'var(--primary)', backgroundColor: 'var(--primary-subtle)', padding: '6px', borderRadius: 'var(--radius-sm)' }}>
              <Megaphone size={16} />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--dark)', lineHeight: 1.1 }}>
            {activeCampaignsCount < 10 ? `0${activeCampaignsCount}` : activeCampaignsCount}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            Currently broadcasting
          </div>
        </div>
        )}

        {/* Media Assets */}
        {canSeeMediaKpi && (
        <div className="card" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Media Assets
            </span>
            <div style={{ color: 'var(--info)', backgroundColor: 'var(--info-subtle)', padding: '6px', borderRadius: 'var(--radius-sm)' }}>
              <ImageIcon size={16} />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--dark)', lineHeight: 1.1 }}>
            {allowedMedia.length}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
            Images + Videos in library
          </div>
        </div>
        )}
      </div>
      )}

      {/* Main Control Area (Broadcast Control + Live System Status) */}
      {(canBroadcastWidget || canLiveStatus) && (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px' }}>
        {/* Left: Hospital Broadcast Control */}
        {canBroadcastWidget && (canTargetAll || canTargetDept || canTargetScreen) && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                Hospital Broadcast Control
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Deploy instant informational or emergency content across targeted screens.
              </p>
            </div>
            <Radio size={18} color="var(--primary)" />
          </div>

          <form onSubmit={handleCreateBroadcast} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Target Selection */}
            <div>
              <label className="form-label">Broadcast Target</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '8px' }}>
                {canTargetAll && (
                  <button
                    type="button"
                    onClick={() => {
                      setBroadcastTarget('all');
                      setSelectedTargetIds([]);
                    }}
                    className={broadcastTarget === 'all' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                    style={{ width: '100%' }}
                  >
                    All TVs ({allowedScreens.length})
                  </button>
                )}
                {canTargetDept && (
                  <button
                    type="button"
                    onClick={() => {
                      setBroadcastTarget('department');
                      setSelectedTargetIds(allowedDepts[0]?.id ? [allowedDepts[0].id] : []);
                    }}
                    className={broadcastTarget === 'department' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                    style={{ width: '100%' }}
                  >
                    Department
                  </button>
                )}
                {canTargetScreen && (
                  <button
                    type="button"
                    onClick={() => {
                      setBroadcastTarget('screen');
                      setSelectedTargetIds(allowedScreens[0]?.id ? [allowedScreens[0].id] : []);
                    }}
                    className={broadcastTarget === 'screen' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                    style={{ width: '100%' }}
                  >
                    Single Screen
                  </button>
                )}
              </div>
            </div>

            {/* Target Dropdown if department or screen selected */}
            {broadcastTarget === 'department' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Select Departments</label>
                <div style={{ 
                  border: '1px solid var(--border)', 
                  borderRadius: 'var(--radius-md)', 
                  padding: '4px', 
                  maxHeight: '160px', 
                  overflowY: 'auto', 
                  backgroundColor: 'var(--bg-subtle)' 
                }}>
                  {allowedDepts.length === 0 && (
                    <div style={{ padding: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>No departments available</div>
                  )}
                  {allowedDepts.map((d) => (
                    <label 
                      key={d.id} 
                      style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '10px', 
                        padding: '8px', 
                        cursor: 'pointer', 
                        borderBottom: '1px solid var(--border)',
                        backgroundColor: selectedTargetIds.includes(d.id) ? 'rgba(99,102,241,0.05)' : 'transparent'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedTargetIds.includes(d.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedTargetIds([...selectedTargetIds, d.id]);
                          } else {
                            setSelectedTargetIds(selectedTargetIds.filter(id => id !== d.id));
                          }
                        }}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--primary)', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '14px', color: 'var(--dark)', fontWeight: 500 }}>
                        {d.name} <span style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>({d.code})</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {broadcastTarget === 'screen' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Select Screens</label>
                <div style={{ 
                  border: '1px solid var(--border)', 
                  borderRadius: 'var(--radius-md)', 
                  padding: '4px', 
                  maxHeight: '160px', 
                  overflowY: 'auto', 
                  backgroundColor: 'var(--bg-subtle)' 
                }}>
                  {allowedScreens.length === 0 && (
                    <div style={{ padding: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>No screens available</div>
                  )}
                  {allowedScreens.map((s) => (
                    <label 
                      key={s.id} 
                      style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '10px', 
                        padding: '8px', 
                        cursor: 'pointer', 
                        borderBottom: '1px solid var(--border)',
                        backgroundColor: selectedTargetIds.includes(s.id) ? 'rgba(99,102,241,0.05)' : 'transparent'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedTargetIds.includes(s.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedTargetIds([...selectedTargetIds, s.id]);
                          } else {
                            setSelectedTargetIds(selectedTargetIds.filter(id => id !== s.id));
                          }
                        }}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--primary)', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '14px', color: 'var(--dark)', fontWeight: 500 }}>
                        {s.name} <span style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>({s.location})</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Broadcast Title */}
            <div>
              <label className="form-label">Broadcast Name / Heading</label>
              <input
                type="text"
                className="form-input"
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="e.g. Free Eye Health Checkup OPD Announcement"
                required
              />
            </div>

            {/* Media Selector & Duration */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
              <div>
                <label className="form-label">Select Media Asset</label>
                <select
                  className="form-select"
                  value={broadcastMediaId}
                  onChange={(e) => setBroadcastMediaId(e.target.value)}
                  required
                >
                  {allowedMedia.length === 0 ? (
                    <option value="">No media in library</option>
                  ) : (
                    allowedMedia.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.type.toUpperCase()})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="form-label">Duration (sec)</label>
                <select
                  className="form-select"
                  value={broadcastDuration}
                  onChange={(e) => setBroadcastDuration(Number(e.target.value))}
                >
                  <option value={15}>15 sec</option>
                  <option value={30}>30 sec</option>
                  <option value={60}>1 min</option>
                  <option value={120}>2 min</option>
                </select>
              </div>
            </div>

            {/* Feedback notification */}
            {broadcastFeedback && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                  fontWeight: 500,
                  backgroundColor: broadcastFeedback.includes('Error') ? 'var(--danger-subtle)' : 'var(--success-subtle)',
                  color: broadcastFeedback.includes('Error') ? 'var(--danger)' : '#0E805E',
                  border: `1px solid ${broadcastFeedback.includes('Error') ? '#F8C8CB' : '#C4F0E1'}`,
                }}
              >
                {broadcastFeedback}
              </div>
            )}

            {(canTargetAll || canTargetDept || canTargetScreen) && (
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isBroadcasting || allowedMedia.length === 0}
                style={{ marginTop: '4px' }}
              >
                <Send size={15} />
                <span>{isBroadcasting ? 'Dispatching Command...' : 'Create Broadcast'}</span>
              </button>
            )}
          </form>
        </div>
        )}

        {/* Right: Live System Status */}
        {canLiveStatus && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header">
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                Live System Status
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Real-time operational telemetry of the signage and queue pipeline.
              </p>
            </div>
            <span className="badge badge-online">
              <span className="status-dot online" />
              Connected
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1 }}>
            {/* Status Item 1: Fleet Sync */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', backgroundColor: 'var(--bg-subtle)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Tv size={16} color="var(--primary)" />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    Display Fleet Synchronization
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                    {onlineCount} of {allowedScreens.length} TVs transmitting continuous heartbeat
                  </div>
                </div>
              </div>
              <span className="badge badge-purple">
                {allowedScreens.length > 0 ? Math.round((onlineCount / allowedScreens.length) * 100) : 0}% Synced
              </span>
            </div>

            {/* Status Item 2: Doctor Queue Integration */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', backgroundColor: 'var(--bg-subtle)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Clock size={16} color={staleScreens.length > 0 ? 'var(--warning)' : 'var(--success)'} />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    Doctor OPD Queue Integration
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                    {staleScreens.length > 0
                      ? `Stale queue detected on: ${staleScreens.map((s) => s.name).join(', ')} (quiet clinics with no new patients can also appear unchanged)`
                      : 'All connected queues active (note: quiet clinics with no new patients appear unchanged)'}
                  </div>
                </div>
              </div>
              <span className={`badge ${staleScreens.length > 0 ? 'badge-warning' : 'badge-online'}`}>
                {staleScreens.length > 0 ? `${staleScreens.length} Stale` : 'Active'}
              </span>
            </div>

            {/* Status Item 3: Storage Engine */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', backgroundColor: 'var(--bg-subtle)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <CheckCircle2 size={16} color="var(--primary)" />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    SQLite Storage & 5-Stage ACK
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                    WAL journal active, commands transaction-audited
                  </div>
                </div>
              </div>
              <span className="badge badge-neutral">
                ACID WAL
              </span>
            </div>

            {/* Quick Emergency Note */}
            <div style={{ marginTop: 'auto', padding: '12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--danger-subtle)', border: '1px solid #F8C8CB', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert size={18} color="var(--danger)" />
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#B53237' }}>
                  Emergency Announcement Control
                </div>
              </div>
              {canOneClick && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={onOpenGlobalModal}
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                >
                  Instant Alert
                </button>
              )}
            </div>
          </div>
        </div>
        )}
      </div>
      )}

      {/* Live Screen Overview Grid */}
      {canViewScreenOverview && (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <div>
            <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--dark)' }}>
              Live Screen Overview
            </h2>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Click any TV card to open its dedicated command center and diagnostics.
            </p>
          </div>

          {onNavigateToLiveFeeds && canViewLiveFeedsLink && (
            <button className="btn btn-outline btn-sm" onClick={onNavigateToLiveFeeds}>
              <ExternalLink size={13} />
              <span>CCTV Matrix View</span>
            </button>
          )}
        </div>

        {allowedScreens.length === 0 ? (
          <div className="card" style={{ padding: '36px', textAlign: 'center' }}>
            <Tv size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
              {screens.length === 0 ? 'No TV Displays Paired Yet' : 'No TV Displays in Your Scope'}
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px', maxWidth: '400px', margin: '4px auto 16px' }}>
              {screens.length === 0
                ? 'Power on the Android TV player app and use the 6-digit pairing code to connect your first screen.'
                : 'No TV screens are currently assigned within your Data Access scope.'}
            </p>
            {canPair && (
              <button className="btn btn-primary btn-sm" onClick={onOpenPairModal}>
                <Tv size={14} />
                <span>{screens.length === 0 ? 'Pair Your First TV' : 'Pair New TV'}</span>
              </button>
            )}
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
              gap: '16px',
            }}
          >
            {allowedScreens.map((screen) => {
              const dept = allowedDepts.find((d) => d.id === screen.departmentId);
              const isOnline = screen.connectionStatus === 'online';
              const isPaused = screen.isPaused;
              const isPowerOff = screen.powerState === 'off';

              return (
                <div
                  key={screen.id}
                  className="card"
                  onClick={() => { if (canScreenManageLink) onSelectScreen(screen); }}
                  style={{
                    padding: '16px',
                    cursor: canScreenManageLink ? 'pointer' : 'default',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    borderLeft: `4px solid ${isOnline ? 'var(--success)' : 'var(--danger)'}`,
                  }}
                >
                  {/* Card Header: Name + Department + Status */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>
                          {screen.name}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '1px' }}>
                          {dept?.name || 'OPD Department'} • {screen.location || 'Consultation Room'}
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                        <span className={`badge ${isOnline ? 'badge-online' : 'badge-offline'}`}>
                          <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                          {isOnline ? 'Online' : 'Offline'}
                        </span>
                        {screen.healthStatus === 'QUEUE_STALE' && (
                          <span className="badge badge-warning" style={{ fontSize: '10px' }}>
                            Stale Queue
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Metadata summary */}
                    <div
                      style={{
                        margin: '12px 0',
                        padding: '10px',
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
                        <div style={{ fontWeight: 600, color: 'var(--text-main)', marginTop: '1px' }}>
                          {formatScreenContentLabel(screen.currentContent)}
                        </div>
                      </div>

                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Queue Link:</span>
                        <div style={{ fontWeight: 600, color: '#0E805E', marginTop: '1px' }}>
                          {screen.queueUrl ? 'Connected' : 'Unassigned'}
                        </div>
                      </div>

                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Config Version:</span>
                        <div style={{ fontWeight: 600, color: 'var(--primary)', marginTop: '1px' }}>
                          v{screen.appliedConfigVersion || 1} / v{screen.targetConfigVersion || 1}
                        </div>
                      </div>

                      <div>
                        <span style={{ color: 'var(--text-muted)' }}>Last Sync:</span>
                        <div style={{ fontWeight: 500, color: 'var(--text-secondary)', marginTop: '1px' }}>
                          {screen.lastHeartbeat
                            ? new Date(screen.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                            : 'Pending'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Actions footer */}
                  {(canQuickPause || canQuickPower || canScreenManageLink) && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingTop: '10px',
                        borderTop: '1px solid var(--border)',
                      }}
                    >
                      {(canQuickPause || canQuickPower) ? (
                        <div style={{ display: 'flex', gap: '6px' }}>
                          {canQuickPause && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={(e) => handleTogglePause(screen.id, e)}
                              title={isPaused ? 'Resume Playback' : 'Pause Playback'}
                              style={{ padding: '4px 8px' }}
                            >
                              {isPaused ? <Play size={13} color="var(--success)" /> : <Pause size={13} color="var(--warning)" />}
                            </button>
                          )}

                          {canQuickPower && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={(e) => handleTogglePower(screen, e)}
                              title={isPowerOff ? 'Power ON Display' : 'Power OFF Display'}
                              style={{ padding: '4px 8px' }}
                            >
                              <Power size={13} color={isPowerOff ? 'var(--danger)' : 'var(--text-secondary)'} />
                            </button>
                          )}
                        </div>
                      ) : <span />}

                      {canScreenManageLink && (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={(e) => { e.stopPropagation(); onSelectScreen(screen); }}
                          style={{ padding: '4px 12px', fontSize: '11px' }}
                        >
                          <Sliders size={12} />
                          <span>Control</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}
    </div>
  );
};
