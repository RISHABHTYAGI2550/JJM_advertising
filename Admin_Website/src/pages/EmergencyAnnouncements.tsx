import React, { useState, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  Send,
  XCircle,
  Clock,
  ShieldAlert,
  Radio,
  Tv,
  CheckCircle2,
  Volume2,
  VolumeX,
  Languages,
  Play,
  Sliders,
} from 'lucide-react';
import { AuthUser, EmergencyAnnouncement, Screen, Department } from '../types';
import { api } from '../services/api';
import { usePermissions } from '../context/PermissionContext';

interface EmergencyAnnouncementsProps {
  screens: Screen[];
  currentUser?: AuthUser | null;
  onRefresh: () => void;
}

export const EmergencyAnnouncements: React.FC<EmergencyAnnouncementsProps> = ({
  screens,
  currentUser,
  onRefresh,
}) => {
  const { can, canAny, filterAllowedScreens, filterAllowedDepartments } = usePermissions();
  const canBroadcastAll = can('emergency.broadcastAll');
  const canBroadcastScoped = can('emergency.broadcastScoped');
  const canSeverity = can('emergency.severityControls');
  const canTargetScope = can('emergency.targetScopeControls');
  const canDurationLang = can('emergency.durationControls');
  const canAudio = can('emergency.audioControls');
  const canVoiceControl = can('emergency.voice.control');
  const canSeeScreenBadge = canAny([
    'screens.view',
    'liveFeeds.view',
    'emergency.broadcastScoped',
    'emergency.broadcastAll',
  ]);
  const canLoadDepts = canAny([
    'departments.view',
    'emergency.broadcastScoped',
    'emergency.broadcastAll',
  ]);

  const visibleScreens = useMemo(
    () => filterAllowedScreens(screens),
    [filterAllowedScreens, screens]
  );

  const defaultScope: 'ALL' | 'DEPARTMENT' | 'SCREEN' = canBroadcastAll ? 'ALL' : 'DEPARTMENT';

  const [activeAnnouncement, setActiveAnnouncement] = useState<EmergencyAnnouncement | null>(null);
  const isActiveGlobal = Boolean(
    activeAnnouncement &&
      (activeAnnouncement.targetType === 'ALL' || activeAnnouncement.targetIds?.some((t) => t.toUpperCase() === 'ALL'))
  );
  const canDismiss = isActiveGlobal
    ? can('emergency.dismissAll')
    : canAny(['emergency.dismissScoped', 'emergency.dismissAll']);
  const [alertType, setAlertType] = useState<'critical' | 'warning' | 'info'>('critical');
  const [duration, setDuration] = useState<number>(30); // in seconds, 0 = manual
  const [language, setLanguage] = useState<'en' | 'hi' | 'both'>('both');
  const [targetType, setTargetType] = useState<'ALL' | 'DEPARTMENT' | 'SCREEN'>(defaultScope);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [priority, setPriority] = useState<'critical' | 'high' | 'normal'>('critical');
  const [departments, setDepartments] = useState<Department[]>([]);

  const visibleDepartments = useMemo(
    () => filterAllowedDepartments(departments),
    [filterAllowedDepartments, departments]
  );

  useEffect(() => {
    if (targetType === 'ALL' && !canBroadcastAll && canBroadcastScoped) {
      setTargetType('DEPARTMENT');
      setSelectedTargetIds([]);
    } else if (targetType !== 'ALL' && !canBroadcastScoped && canBroadcastAll) {
      setTargetType('ALL');
      setSelectedTargetIds([]);
    }
  }, [targetType, canBroadcastAll, canBroadcastScoped]);
  const [playBeep, setPlayBeep] = useState<boolean>(true);
  const [useTts, setUseTts] = useState<boolean>(true);
  const [textHindi, setTextHindi] = useState<string>('');
  const [textEnglish, setTextEnglish] = useState<string>('');
  const [repeatEnabled, setRepeatEnabled] = useState<boolean>(true);
  const [repeatIntervalSeconds, setRepeatIntervalSeconds] = useState<number>(60);
  const [emergencyVolume, setEmergencyVolume] = useState<number>(100);
  const [globalSoundEnabled, setGlobalSoundEnabled] = useState<boolean | null>(null);
  const [activeVoiceLoading, setActiveVoiceLoading] = useState<boolean>(false);

  const [heading, setHeading] = useState('CODE RED: MEDICAL EMERGENCY / आपातकालीन सूचना');
  const [message, setMessage] = useState(
    'Trauma resuscitation team report immediately to Casualty Ward 1. Non-critical OPD consultations are temporarily paused.'
  );

  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [broadcasting, setBroadcasting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canControlVoiceOnActive = useMemo(() => {
    if (!activeAnnouncement || !canVoiceControl) return false;
    if (currentUser?.isSuperAdmin) return true;
    if (isActiveGlobal) {
      return canBroadcastAll || can('emergency.dismissAll');
    }
    const targets = activeAnnouncement.targetIds || [];
    if (activeAnnouncement.targetType === 'DEPARTMENT') {
      const allowedDeptIds = new Set(visibleDepartments.map((d) => d.id));
      const touchesOutside = targets.some((did) => !allowedDeptIds.has(did));
      if (touchesOutside) return canBroadcastAll || can('emergency.dismissAll');
      return true;
    }
    if (activeAnnouncement.targetType === 'SCREEN') {
      const allowedScreenIds = new Set(visibleScreens.map((s) => s.id));
      const touchesOutside = targets.some((sid) => !allowedScreenIds.has(sid));
      if (touchesOutside) return canBroadcastAll || can('emergency.dismissAll');
      return true;
    }
    return true;
  }, [
    activeAnnouncement,
    canVoiceControl,
    currentUser,
    isActiveGlobal,
    canBroadcastAll,
    can,
    visibleDepartments,
    visibleScreens,
  ]);

  const fetchActive = async () => {
    try {
      const res = await api.get('/emergency');
      if (res.data.success && (res.data.announcement?.isActive || res.data.announcement?.active)) {
        setActiveAnnouncement(res.data.announcement);
      } else {
        setActiveAnnouncement(null);
      }
    } catch (_) {}
  };

  const fetchDepartments = async () => {
    if (!canLoadDepts) return;
    try {
      const res = await api.get('/departments');
      if (res.data.success) {
        setDepartments(res.data.departments);
      }
    } catch (_) {}
  };

  const fetchSettings = async () => {
    try {
      const res = await api.get('/settings');
      if (res.data?.success && res.data?.settings) {
        setGlobalSoundEnabled(res.data.settings.emergencySoundEnabled !== false);
      }
    } catch (_) {}
  };

  useEffect(() => {
    fetchActive();
    fetchSettings();
    if (canLoadDepts) {
      fetchDepartments();
    }
    const pollInterval = setInterval(fetchActive, 3000);
    return () => clearInterval(pollInterval);
  }, [canLoadDepts]);

  const handleSpeakNow = async () => {
    setActiveVoiceLoading(true);
    setFeedback(null);
    try {
      const res = await api.post('/emergency/speak-now');
      if (res.data?.success && res.data?.announcement) {
        setActiveAnnouncement(res.data.announcement);
        setFeedback('Voice broadcast "Speak Now" triggered on active displays.');
      } else if (res.data?.message) {
        setFeedback(`Speak Now error: ${res.data.message}`);
      }
    } catch (err: any) {
      setFeedback(`Speak Now error: ${err.response?.data?.message || err.message}`);
    } finally {
      setActiveVoiceLoading(false);
    }
  };

  const handleToggleVoiceStop = async () => {
    setActiveVoiceLoading(true);
    setFeedback(null);
    const isStopping = !activeAnnouncement?.voiceStopped;
    try {
      const endpoint = isStopping ? '/emergency/stop-voice' : '/emergency/resume-voice';
      const res = await api.post(endpoint);
      if (res.data?.success && res.data?.announcement) {
        setActiveAnnouncement(res.data.announcement);
        setFeedback(
          isStopping
            ? 'Voice playback stopped. Visual emergency alert remains on displays.'
            : 'Voice playback resumed.'
        );
      } else if (res.data?.message) {
        setFeedback(`Voice toggle error: ${res.data.message}`);
      }
    } catch (err: any) {
      setFeedback(`Voice toggle error: ${err.response?.data?.message || err.message}`);
    } finally {
      setActiveVoiceLoading(false);
    }
  };

  const handleUpdateRepeatInterval = async (intervalSec: number, enabled = true) => {
    setActiveVoiceLoading(true);
    setFeedback(null);
    try {
      const res = await api.post('/emergency/repeat-interval', {
        repeatIntervalSeconds: Math.max(15, intervalSec),
        repeatEnabled: enabled,
      });
      if (res.data?.success && res.data?.announcement) {
        setActiveAnnouncement(res.data.announcement);
        setFeedback(
          `Repeat interval updated to ${res.data.announcement.repeatIntervalSeconds ?? intervalSec}s (enabled: ${res.data.announcement.repeatEnabled ?? enabled}).`
        );
      } else if (res.data?.message) {
        setFeedback(`Repeat update error: ${res.data.message}`);
      }
    } catch (err: any) {
      setFeedback(`Repeat update error: ${err.response?.data?.message || err.message}`);
    } finally {
      setActiveVoiceLoading(false);
    }
  };

  // Countdown timer for active announcement
  useEffect(() => {
    if (!activeAnnouncement) {
      setRemainingSeconds(null);
      return;
    }

    if (activeAnnouncement.expiresAt) {
      const interval = setInterval(() => {
        const diffMs = (activeAnnouncement.expiresAt || 0) - Date.now();
        const diffSec = Math.max(0, Math.ceil(diffMs / 1000));
        setRemainingSeconds(diffSec);

        if (diffSec <= 0) {
          setActiveAnnouncement(null);
          clearInterval(interval);
          onRefresh();
        }
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [activeAnnouncement, onRefresh]);

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setBroadcasting(true);
    setFeedback(null);
    try {
      const res = await api.post('/emergency/broadcast', {
        title: heading,
        message,
        severity: alertType,
        displayMode: 'takeover',
        highlightScreen: true,
        playBeep,
        useTts,
        language,
        textHindi: textHindi.trim() || undefined,
        textEnglish: textEnglish.trim() || undefined,
        repeatEnabled,
        repeatIntervalSeconds,
        emergencyVolume,
        durationSeconds: duration > 0 ? duration : null,
        targetType,
        targetIds: targetType === 'ALL' ? ['all'] : selectedTargetIds,
      });

      if (res.data.success) {
        setActiveAnnouncement(res.data.announcement);
        setFeedback('Emergency alert broadcasted instantly across targeted displays.');
        onRefresh();
      }
    } catch (err: any) {
      setFeedback(`Broadcast error: ${err.message}`);
    } finally {
      setBroadcasting(false);
    }
  };

  const handleDismiss = async () => {
    if (!confirm('Are you sure you want to dismiss the active emergency broadcast? All screens will restore normal OPD queue playback.')) {
      return;
    }
    setCancelling(true);
    try {
      await api.post('/emergency/dismiss');
      setActiveAnnouncement(null);
      setFeedback('Active emergency alert cancelled. Normal playback restored.');
      onRefresh();
    } catch (err: any) {
      alert(`Error dismissing: ${err.message}`);
    } finally {
      setCancelling(false);
    }
  };

  // Color mapping based on selected alert type
  const alertTheme = {
    critical: {
      color: '#E85B61',
      bg: '#FDEDEE',
      border: '#F8C8CB',
      label: 'Critical Code Alert',
    },
    warning: {
      color: '#F2A93B',
      bg: '#FEF7EC',
      border: '#FCDFA7',
      label: 'Warning Advisory',
    },
    info: {
      color: '#4D8DCE',
      bg: '#F0F6FD',
      border: '#C2DCFA',
      label: 'Information Notice',
    },
  }[alertType];

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Emergency Broadcast Center
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Instant audio-visual alert takeover across all hospital screens and OPD consultation displays.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {canSeeScreenBadge && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: visibleScreens.length > 0 ? 'var(--success-subtle)' : 'var(--warning-subtle)',
                border: `1px solid ${visibleScreens.length > 0 ? '#C4F0E1' : '#FCDFA7'}`,
                fontSize: '12px',
                fontWeight: 600,
                color: visibleScreens.length > 0 ? '#0E805E' : '#A36B15',
              }}
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: visibleScreens.length > 0 ? 'var(--success)' : 'var(--warning)',
                }}
              />
              <span>{visibleScreens.length} Connected Screens Ready</span>
            </div>
          )}

          {activeAnnouncement && canDismiss && (
            <button
              onClick={handleDismiss}
              className="btn btn-danger btn-sm"
              disabled={cancelling}
            >
              <XCircle size={15} />
              <span>Dismiss Active Alert ({remainingSeconds ? `${remainingSeconds}s` : 'Active'})</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Emergency Alert Banner & Remote Control Bar */}
      {activeAnnouncement && (
        <div
          style={{
            backgroundColor: '#FFF1F2',
            border: '2px solid #FDA4AF',
            borderRadius: 'var(--radius-lg)',
            padding: '18px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            boxShadow: '0 4px 12px rgba(225, 29, 72, 0.08)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
              <span
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '50%',
                  backgroundColor: '#E11D48',
                  boxShadow: '0 0 0 4px rgba(225, 29, 72, 0.2)',
                  display: 'inline-block',
                  marginTop: '5px',
                  flexShrink: 0,
                }}
              />
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '16px', fontWeight: 700, color: '#9F1239' }}>
                    Active Alert: {activeAnnouncement.title}
                  </span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor: '#FFE4E6',
                      color: '#BE123C',
                      textTransform: 'uppercase',
                    }}
                  >
                    {activeAnnouncement.severity || 'Critical'}
                  </span>
                  {remainingSeconds !== null && (
                    <span style={{ fontSize: '12px', fontWeight: 600, color: '#BE123C' }}>
                      ⏱️ Auto-clears in {remainingSeconds}s
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '13px', color: '#4C0519', marginTop: '4px', maxWidth: '800px', lineHeight: 1.4 }}>
                  {activeAnnouncement.message}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {canControlVoiceOnActive && (
                <>
                  <button
                    type="button"
                    onClick={handleSpeakNow}
                    disabled={activeVoiceLoading}
                    className="btn btn-sm btn-outline"
                    style={{ backgroundColor: '#FFFFFF', borderColor: '#FECDD3', color: '#9F1239', fontWeight: 600 }}
                    title="Trigger immediate sequential siren and voice playback on all active TVs"
                  >
                    <Volume2 size={14} />
                    <span>Speak Now</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleVoiceStop}
                    disabled={activeVoiceLoading}
                    className="btn btn-sm btn-outline"
                    style={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#FECDD3',
                      color: activeAnnouncement.voiceStopped ? '#059669' : '#DC2626',
                      fontWeight: 600,
                    }}
                    title={
                      activeAnnouncement.voiceStopped
                        ? 'Resume voice repeats on active emergency'
                        : 'Silence voice speech immediately while keeping the on-screen emergency takeover'
                    }
                  >
                    {activeAnnouncement.voiceStopped ? <Play size={14} /> : <VolumeX size={14} />}
                    <span>{activeAnnouncement.voiceStopped ? 'Resume Voice' : 'Stop Voice'}</span>
                  </button>
                </>
              )}

              {canDismiss && (
                <button
                  type="button"
                  onClick={handleDismiss}
                  disabled={cancelling}
                  className="btn btn-sm btn-danger"
                  style={{ fontWeight: 600 }}
                >
                  <XCircle size={14} />
                  <span>Dismiss Emergency</span>
                </button>
              )}
            </div>
          </div>

          {/* Voice & Repeat Status Line */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
              paddingTop: '10px',
              borderTop: '1px solid rgba(225, 29, 72, 0.15)',
              fontSize: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', color: '#881337', flexWrap: 'wrap' }}>
              <span>
                <strong>Target:</strong>{' '}
                {activeAnnouncement.targetType === 'ALL'
                  ? 'Hospital-Wide (All TVs)'
                  : activeAnnouncement.targetIds?.join(', ')}
              </span>
              <span>
                <strong>Voice Status:</strong>{' '}
                {activeAnnouncement.voiceStopped ? (
                  <span style={{ color: '#B91C1C', fontWeight: 600 }}>Silenced (Screen Active)</span>
                ) : activeAnnouncement.repeatEnabled ? (
                  <span style={{ color: '#047857', fontWeight: 600 }}>
                    Active (Repeats every {activeAnnouncement.repeatIntervalSeconds || 60}s)
                  </span>
                ) : (
                  <span style={{ color: '#4B5563', fontWeight: 600 }}>Spoken Once</span>
                )}
              </span>
              <span>
                <strong>Language:</strong>{' '}
                {activeAnnouncement.language === 'hi'
                  ? 'Hindi'
                  : activeAnnouncement.language === 'en'
                  ? 'English'
                  : 'Bilingual (Hindi + English)'}
              </span>
            </div>

            {canControlVoiceOnActive && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '11px', color: '#881337', fontWeight: 600 }}>Adjust Repeat:</span>
                {[
                  { label: '15s', sec: 15 },
                  { label: '30s', sec: 30 },
                  { label: '1m', sec: 60 },
                  { label: '2m', sec: 120 },
                  { label: '5m', sec: 300 },
                ].map((preset) => (
                  <button
                    key={preset.sec}
                    type="button"
                    onClick={() => handleUpdateRepeatInterval(preset.sec, true)}
                    disabled={activeVoiceLoading}
                    className="btn btn-xs"
                    style={{
                      fontSize: '11px',
                      padding: '2px 8px',
                      backgroundColor:
                        activeAnnouncement.repeatIntervalSeconds === preset.sec && activeAnnouncement.repeatEnabled
                          ? '#BE123C'
                          : '#FFFFFF',
                      color:
                        activeAnnouncement.repeatIntervalSeconds === preset.sec && activeAnnouncement.repeatEnabled
                          ? '#FFFFFF'
                          : '#881337',
                      border: '1px solid #FDA4AF',
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateRepeatInterval(activeAnnouncement.repeatIntervalSeconds || 60, false)
                  }
                  disabled={activeVoiceLoading}
                  className="btn btn-xs"
                  style={{
                    fontSize: '11px',
                    padding: '2px 8px',
                    backgroundColor: !activeAnnouncement.repeatEnabled ? '#BE123C' : '#FFFFFF',
                    color: !activeAnnouncement.repeatEnabled ? '#FFFFFF' : '#881337',
                    border: '1px solid #FDA4AF',
                  }}
                >
                  Once
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main 2-Column Interface: Left Config, Right Live TV Preview */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '24px' }}>
        {/* Left: Emergency Configuration Form */}
        <div className="card">
          <div className="card-header">
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                Emergency Configuration
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Define urgency, language, duration, and target hospital fleet.
              </p>
            </div>
            <ShieldAlert size={18} color={alertTheme.color} />
          </div>

          <form onSubmit={handleBroadcast} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Global Emergency Sound Warning Banner */}
            {globalSoundEnabled === false && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: '#FFFBEB',
                  border: '1px solid #FCD34D',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  color: '#92400E',
                  fontSize: '12px',
                  lineHeight: '1.4',
                }}
              >
                <AlertTriangle size={18} style={{ color: '#D97706', flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong>Global Emergency Sound is Disabled:</strong> TV emergency audio is turned OFF hospital-wide in Settings &gt; TV Policy. TVs will display the takeover alert visually, but will not play the alert chime or voice notes.
                </div>
              </div>
            )}

            {/* 1. Alert Type */}
            {canSeverity && (
            <div>
              <label className="form-label">Alert Severity Level</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '8px' }}>
                {(['critical', 'warning', 'info'] as const).map((type) => {
                  const isSel = alertType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        setAlertType(type);
                        if (type === 'critical') {
                          setHeading('CODE RED: MEDICAL EMERGENCY / आपातकालीन सूचना');
                          setPriority('critical');
                        } else if (type === 'warning') {
                          setHeading('HOSPITAL ADVISORY / महत्वपूर्ण सूचना');
                          setPriority('high');
                        } else {
                          setHeading('DOCTOR SCHEDULE NOTICE / सूचना');
                          setPriority('normal');
                        }
                      }}
                      className={isSel ? 'btn btn-sm' : 'btn btn-outline btn-sm'}
                      style={{
                        backgroundColor: isSel
                          ? type === 'critical'
                            ? 'var(--danger)'
                            : type === 'warning'
                            ? 'var(--warning)'
                            : 'var(--info)'
                          : '#FFFFFF',
                        color: isSel ? '#FFFFFF' : 'var(--text-main)',
                        borderColor: isSel ? 'transparent' : 'var(--border)',
                        textTransform: 'capitalize',
                      }}
                    >
                      {type}
                    </button>
                  );
                })}
              </div>
            </div>
            )}

            {/* 2. Target Displays */}
            {canTargetScope && (
            <div>
              <label className="form-label">Target Scope</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '8px' }}>
                {(['ALL', 'DEPARTMENT', 'SCREEN'] as const)
                  .filter((t) => (t === 'ALL' ? canBroadcastAll : canBroadcastScoped))
                  .map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTargetType(t);
                        setSelectedTargetIds([]);
                      }}
                      className={targetType === t ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                    >
                      {t === 'ALL' ? 'All TVs' : t === 'DEPARTMENT' ? 'Departments' : 'Selected TV'}
                    </button>
                  ))}
              </div>
            </div>
            )}

            {targetType === 'DEPARTMENT' && (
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
                  {visibleDepartments.length === 0 && (
                    <div style={{ padding: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>No departments available</div>
                  )}
                  {visibleDepartments.map((d) => (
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
                      <span style={{ fontSize: '14px', color: 'var(--dark)', fontWeight: 500 }}>{d.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {targetType === 'SCREEN' && (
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
                  {visibleScreens.length === 0 && (
                    <div style={{ padding: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>No screens available</div>
                  )}
                  {visibleScreens.map((s) => (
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

            {/* 3. Duration & 4. Language */}
            {canDurationLang && (
            <>
            <div>
              <label className="form-label">Display Duration</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(60px, 1fr))', gap: '6px' }}>
                {[
                  { label: '10 sec', sec: 10 },
                  { label: '30 sec', sec: 30 },
                  { label: '1 min', sec: 60 },
                  { label: '5 min', sec: 300 },
                  { label: 'Manual', sec: 0 },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setDuration(item.sec)}
                    className={duration === item.sec ? 'btn btn-secondary btn-sm' : 'btn btn-outline btn-sm'}
                    style={{ fontSize: '11px', padding: '6px 4px' }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="form-label">Language Mode</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '8px' }}>
                {[
                  { id: 'both', label: 'English + Hindi' },
                  { id: 'en', label: 'English Only' },
                  { id: 'hi', label: 'Hindi Only' },
                ].map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => setLanguage(lang.id as any)}
                    className={language === lang.id ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
                    style={{ fontSize: '12px' }}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Separate Hindi Voice Text */}
            {(language === 'hi' || language === 'both') && (
              <div>
                <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Hindi Voice Announcement (Optional)</span>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 400 }}>Defaults to message body if blank</span>
                </label>
                <textarea
                  className="form-textarea"
                  rows={2}
                  value={textHindi}
                  onChange={(e) => setTextHindi(e.target.value)}
                  placeholder="हिंदी में बोले जाने वाला संदेश लिखें... (उदा: ध्यान दें, आपातकालीन स्थिति...)"
                />
              </div>
            )}

            {/* Optional Separate English Voice Text */}
            {(language === 'en' || language === 'both') && (
              <div>
                <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>English Voice Announcement (Optional)</span>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 400 }}>Defaults to message body if blank</span>
                </label>
                <textarea
                  className="form-textarea"
                  rows={2}
                  value={textEnglish}
                  onChange={(e) => setTextEnglish(e.target.value)}
                  placeholder="Enter English voice text... (e.g. Attention please, emergency team report immediately...)"
                />
              </div>
            )}

            {/* Repeat Schedule */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Voice Repeat Schedule</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setRepeatEnabled(true)}
                    className={repeatEnabled ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs'}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    Repeat ON
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepeatEnabled(false)}
                    className={!repeatEnabled ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs'}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    Speak Once
                  </button>
                </div>
              </div>

              {repeatEnabled && (
                <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(60px, 1fr))', gap: '6px' }}>
                    {[
                      { label: '15 sec', sec: 15 },
                      { label: '30 sec', sec: 30 },
                      { label: '1 min', sec: 60 },
                      { label: '2 min', sec: 120 },
                      { label: '5 min', sec: 300 },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => setRepeatIntervalSeconds(item.sec)}
                        className={repeatIntervalSeconds === item.sec ? 'btn btn-secondary btn-sm' : 'btn btn-outline btn-sm'}
                        style={{ fontSize: '11px', padding: '5px 4px' }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {duration > 0 && duration <= repeatIntervalSeconds && (
                    <div style={{ fontSize: '11px', color: '#B45309', backgroundColor: '#FEF3C7', padding: '6px 10px', borderRadius: '4px', fontWeight: 500 }}>
                      ℹ️ This will be spoken only once (broadcast duration is shorter than repeat interval).
                    </div>
                  )}
                </div>
              )}
            </div>
            </>
            )}

            {/* Audio Settings */}
            {canAudio ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Audio &amp; Voice Options</label>
                <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px' }}>
                    <input
                      type="checkbox"
                      checked={playBeep}
                      onChange={(e) => setPlayBeep(e.target.checked)}
                      style={{ accentColor: 'var(--primary)', width: '16px', height: '16px' }}
                    />
                    <span>Play Siren / Alert Chime First</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px' }}>
                    <input
                      type="checkbox"
                      checked={useTts}
                      onChange={(e) => setUseTts(e.target.checked)}
                      style={{ accentColor: 'var(--primary)', width: '16px', height: '16px' }}
                    />
                    <span>Speak Voice Announcement (TTS)</span>
                  </label>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-main)' }}>
                      Emergency Broadcast Volume: <strong>{emergencyVolume}%</strong>
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                      Overrides TV mute &amp; volume; restores when dismissed
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={emergencyVolume}
                    onChange={(e) => setEmergencyVolume(Number(e.target.value))}
                    style={{ width: '100%', accentColor: 'var(--primary)' }}
                  />
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '6px 0' }}>
                🔒 Siren &amp; voice overrides require Audio Controls permission (standard 100% siren and voice note will be broadcasted).
              </div>
            )}

            {/* 5. Heading */}
            <div>
              <label className="form-label">Alert Heading</label>
              <input
                type="text"
                className="form-input"
                value={heading}
                onChange={(e) => setHeading(e.target.value)}
                required
              />
            </div>

            {/* 6. Message Body */}
            <div>
              <label className="form-label">Alert Message Details</label>
              <textarea
                className="form-textarea"
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Enter clear instructions for hospital patients, doctors, and staff..."
                required
              />
            </div>

            {/* Feedback Message */}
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

            {/* Primary Action Button */}
            {(targetType === 'ALL' ? canBroadcastAll : canBroadcastScoped) && (
              <button
                type="submit"
                className="btn btn-danger btn-lg"
                disabled={broadcasting}
                style={{
                  width: '100%',
                  marginTop: '4px',
                  backgroundColor: alertType === 'critical' ? 'var(--danger)' : alertTheme.color,
                  borderColor: alertType === 'critical' ? 'var(--danger)' : alertTheme.color,
                }}
              >
                <Send size={16} />
                <span>{broadcasting ? 'Transmitting Alert...' : 'BROADCAST EMERGENCY'}</span>
              </button>
            )}
          </form>
        </div>

        {/* Right: Live TV Preview */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-header">
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                Live TV Preview
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Simulated real-time visual appearance on 55" Hospital OPD displays.
              </p>
            </div>
            <Tv size={18} color="var(--text-secondary)" />
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* The Realistic TV Bezel Frame */}
            <div className="tv-preview-frame">
              {/* TV Top Bar */}
              <div
                style={{
                  backgroundColor: alertTheme.color,
                  color: '#FFFFFF',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontWeight: 700,
                  fontSize: '12px',
                  letterSpacing: '0.04em',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertTriangle size={15} />
                  <span>JJM HOSPITAL • PRIORITY OVERRIDE</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '10px' }}>
                  <Volume2 size={13} />
                  <span>ALARM ACTIVE</span>
                </div>
              </div>

              {/* TV Screen Content Area */}
              <div
                style={{
                  flex: 1,
                  backgroundColor: '#15131E',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '24px',
                  textAlign: 'center',
                  gap: '12px',
                }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '50%',
                    backgroundColor: alertTheme.bg,
                    border: `2px solid ${alertTheme.color}`,
                    color: alertTheme.color,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AlertTriangle size={24} />
                </div>

                <div
                  style={{
                    color: '#FFFFFF',
                    fontSize: '16px',
                    fontWeight: 800,
                    letterSpacing: '-0.01em',
                    lineHeight: 1.3,
                    maxWidth: '85%',
                  }}
                >
                  {heading || 'EMERGENCY NOTIFICATION'}
                </div>

                <div
                  style={{
                    color: '#E0DBE8',
                    fontSize: '12px',
                    lineHeight: 1.5,
                    maxWidth: '88%',
                  }}
                >
                  {message || 'Emergency broadcast message details will be displayed here in full clarity for patients and doctors.'}
                </div>
              </div>

              {/* TV Bottom Ticker Bar */}
              <div
                style={{
                  backgroundColor: '#201D2C',
                  borderTop: '1px solid rgba(255, 255, 255, 0.1)',
                  padding: '6px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '10px',
                  color: '#A8A2B5',
                }}
              >
                <span>Target: {targetType === 'ALL' ? 'All Hospital Displays' : selectedTargetIds.join(', ')}</span>
                <span>Auto-Revert: {duration === 0 ? 'Manual Clear' : `${duration}s`}</span>
              </div>
            </div>

            {/* Diagnostic Information */}
            <div
              style={{
                backgroundColor: 'var(--bg-subtle)',
                padding: '14px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '12px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Delivery Protocol:</span>
                <span style={{ fontWeight: 600, color: 'var(--dark)' }}>Socket.IO Fast-Path Direct Emits</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Queue Protection:</span>
                <span style={{ fontWeight: 600, color: '#0E805E' }}>State Preserved (Zero Lost Tokens)</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Auto-Recovery:</span>
                <span style={{ fontWeight: 600, color: 'var(--dark)' }}>Instant Return to OPD Doctor Queue</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
