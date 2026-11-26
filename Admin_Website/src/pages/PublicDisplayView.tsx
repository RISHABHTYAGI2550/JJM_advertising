import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { api, getBackendBaseUrl } from '../services/api';
import { io } from 'socket.io-client';
import { AlertTriangle, Activity, Wifi, WifiOff, Clock } from 'lucide-react';
import { evaluateDoctorSchedule, getKolkataTimeParts } from '../utils/visitingHours';
import { DoctorScheduleStatus } from '../types';

interface PublicDisplayViewProps {
  screenId: string;
}

const CLOCK_OFFSET_STORAGE_KEY = 'jjm_server_clock_offset_ms';
const LAST_NIGHTLY_RESTART_KEY = 'jjm_last_nightly_restart_ist';
const getCachedConfigKey = (screenId: string) => `jjm_display_config_${screenId}`;

export const PublicDisplayView: React.FC<PublicDisplayViewProps> = ({ screenId }) => {
  const [config, setConfig] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeEmergency, setActiveEmergency] = useState<any>(null);
  const [currentMode, setCurrentMode] = useState<'queue' | 'ad'>('queue');
  const [currentAdIndex, setCurrentAdIndex] = useState(0);
  const [isConnected, setIsConnected] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [queueReloadKey, setQueueReloadKey] = useState(0);
  const [overlayScale, setOverlayScale] = useState(1);

  const socketRef = useRef<any>(null);
  const cycleTimerRef = useRef<any>(null);
  const overlayOuterRef = useRef<HTMLDivElement>(null);
  const overlayCardRef = useRef<HTMLDivElement>(null);
  const emergencyAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastSoundEmergencyIdRef = useRef<string | null>(null);

  // Refs so socket connect & heartbeat callbacks never read stale closures
  const configRef = useRef<any>(null);
  const currentContentRef = useRef<string>('queue');
  const doctorStatusRef = useRef<DoctorScheduleStatus>('AVAILABLE');
  const prevDoctorUnavailableRef = useRef<boolean>(false);
  const clockOffsetMsRef = useRef<number>((() => {
    try {
      const saved = localStorage.getItem(CLOCK_OFFSET_STORAGE_KEY);
      return saved ? Number(saved) || 0 : 0;
    } catch {
      return 0;
    }
  })());

  const applyServerConfig = useCallback((nextConfig: any) => {
    if (!nextConfig) return;
    if (typeof nextConfig.serverTime === 'string') {
      const serverMs = Date.parse(nextConfig.serverTime);
      if (!Number.isNaN(serverMs)) {
        const offset = serverMs - Date.now();
        clockOffsetMsRef.current = offset;
        try {
          localStorage.setItem(CLOCK_OFFSET_STORAGE_KEY, String(offset));
        } catch {}
      }
    }
    configRef.current = nextConfig;
    setConfig(nextConfig);
    setActiveEmergency(nextConfig.settings?.emergencyAnnouncement || null);
    try {
      localStorage.setItem(getCachedConfigKey(screenId), JSON.stringify(nextConfig));
    } catch {}
  }, [screenId]);

  // Fetch initial / reconnected configuration using public /display/:screenId/config only
  const fetchConfig = useCallback(async () => {
    try {
      const res = await api.get(`/display/${screenId}/config`);
      if (res.data.success && res.data.config) {
        applyServerConfig(res.data.config);
        setError(null);
      } else {
        setError(res.data.message || 'Screen configuration not found');
      }
    } catch (err: any) {
      if (!configRef.current && !err?.response) {
        try {
          const cachedRaw = localStorage.getItem(getCachedConfigKey(screenId));
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            configRef.current = cached;
            setConfig(cached);
            setActiveEmergency(cached.settings?.emergencyAnnouncement || null);
            setError(null);
            return;
          }
        } catch {}
        setError(err.response?.data?.message || 'Failed to connect to hospital display server');
      }
    } finally {
      setLoading(false);
    }
  }, [screenId, applyServerConfig]);

  useEffect(() => {
    const scheduleTimer = setInterval(() => setNowTick(Date.now()), 2_000);
    return () => clearInterval(scheduleTimer);
  }, []);

  useEffect(() => {
    fetchConfig();

    const socket = io(getBackendBaseUrl(), {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 999,
      reconnectionDelay: 1500,
    });
    socketRef.current = socket;

    let hasConnectedOnce = false;

    socket.on('connect', () => {
      setIsConnected(true);
      socket.emit('screen:register', {
        screenId,
        appVersion: '2.0.0-WebPlayer',
        configVersion: configRef.current?.configVersion || 1,
      });

      if (hasConnectedOnce) {
        fetchConfig();
      }
      hasConnectedOnce = true;
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
    });

    socket.on('config:update', (data: any) => {
      if (data?.config) {
        applyServerConfig(data.config);
      } else {
        fetchConfig();
      }
    });

    socket.on('emergency:update', (data: any) => {
      const ann = data?.announcement !== undefined ? data.announcement : data;
      setActiveEmergency(ann && ann.active !== false ? ann : null);
    });

    socket.on('emergency:dismiss', () => {
      setActiveEmergency(null);
    });

    return () => {
      socket.disconnect();
    };
  }, [screenId, fetchConfig, applyServerConfig]);

  // Dynamic heartbeat interval driven by settings.heartbeatSeconds
  const heartbeatSeconds = Math.max(5, Number(config?.settings?.heartbeatSeconds) || 15);
  useEffect(() => {
    const sendHeartbeat = () => {
      const socket = socketRef.current;
      if (socket?.connected) {
        socket.emit('screen:heartbeat', {
          screenId,
          currentContent: currentContentRef.current,
          doctorStatus: doctorStatusRef.current,
          playerVersion: '2.0.0-WebPlayer',
          appliedConfigVersion: configRef.current?.configVersion || 1,
          queueConnected: true,
        });
      }
    };
    const timer = setInterval(sendHeartbeat, heartbeatSeconds * 1000);
    return () => clearInterval(timer);
  }, [screenId, heartbeatSeconds]);

  // Stop any emergency sound/speech helper
  const stopEmergencyAudio = useCallback(() => {
    try {
      if (emergencyAudioRef.current) {
        emergencyAudioRef.current.pause();
        emergencyAudioRef.current.currentTime = 0;
      }
    } catch {}
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, []);

  // Emergency Sound Master Switch + bundled offline WAV + Web Speech TTS (respecting browser autoplay policies)
  const emergencySoundEnabled = config?.settings?.emergencySoundEnabled !== false;
  useEffect(() => {
    if (!activeEmergency || !emergencySoundEnabled) {
      stopEmergencyAudio();
      if (!activeEmergency) {
        lastSoundEmergencyIdRef.current = null;
      }
      return;
    }

    const emergencyKey = String(activeEmergency.id || `${activeEmergency.title}:${activeEmergency.message}`);
    if (lastSoundEmergencyIdRef.current === emergencyKey) {
      return;
    }
    lastSoundEmergencyIdRef.current = emergencyKey;

    if (activeEmergency.playBeep !== false) {
      try {
        const audio = emergencyAudioRef.current || new Audio('/audio/emergency_beep.wav');
        emergencyAudioRef.current = audio;
        audio.currentTime = 0;
        audio.play().catch(() => {
          // Browser autoplay may block unmuted audio before user interaction
        });
      } catch {}
    }

    if (activeEmergency.useTts !== false && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(`Attention please. ${activeEmergency.message || ''}`);
        utterance.rate = 0.92;
        window.speechSynthesis.speak(utterance);
      } catch {}
    }
  }, [activeEmergency, emergencySoundEnabled, stopEmergencyAudio]);

  useEffect(() => stopEmergencyAudio, [stopEmergencyAudio]);

  // Evaluate doctor status in Asia/Kolkata using server-corrected time
  const correctedNow = new Date(nowTick + clockOffsetMsRef.current);
  const kolkataParts = getKolkataTimeParts(correctedNow);
  const istMinutes = kolkataParts.minutes;
  const currentIstHHmm = `${String(Math.floor(istMinutes / 60)).padStart(2, '0')}:${String(istMinutes % 60).padStart(2, '0')}`;

  // Nightly Player Restart once per IST day at configured time without restart loops
  useEffect(() => {
    if (!config?.settings?.nightlyRestartEnabled) return;
    const targetTime = String(config.settings.nightlyRestartTime || '').trim();
    if (!targetTime || currentIstHHmm !== targetTime) return;

    try {
      const lastRestartDate = localStorage.getItem(LAST_NIGHTLY_RESTART_KEY);
      if (lastRestartDate === kolkataParts.dateStr) return;
      localStorage.setItem(LAST_NIGHTLY_RESTART_KEY, kolkataParts.dateStr);
    } catch {}

    setCurrentAdIndex(0);
    setQueueReloadKey((prev) => prev + 1);
    fetchConfig();
  }, [config, currentIstHHmm, kolkataParts.dateStr, fetchConfig]);

  const doctorSettings = config?.settings?.doctor;
  const doctorEval = doctorSettings
    ? evaluateDoctorSchedule(
        {
          name: doctorSettings.departmentName || config?.departmentName,
          doctorName: doctorSettings.name,
          scheduleEnabled: doctorSettings.scheduleEnabled,
          visitingDays: doctorSettings.visitingDays,
          visitingSlots: doctorSettings.visitingSlots,
          offHoursTitle: doctorSettings.offHoursTitle,
          offHoursMessage: doctorSettings.offHoursMessage,
          leaveEnabled: doctorSettings.leaveEnabled,
          leaveFrom: doctorSettings.leaveFrom,
          leaveTill: doctorSettings.leaveTill,
          leaveTitle: doctorSettings.leaveTitle,
          leaveMessage: doctorSettings.leaveMessage,
          leaveShowTiming: doctorSettings.leaveShowTiming,
          leaveTimingText: doctorSettings.leaveTimingText,
        },
        correctedNow
      )
    : null;

  const doctorStatus: DoctorScheduleStatus = doctorEval?.status || 'AVAILABLE';
  const isDoctorUnavailable = doctorStatus === 'ON_LEAVE' || doctorStatus === 'OFF_HOURS';

  // Reload queue once when doctor transitions from unavailable -> available
  useEffect(() => {
    if (prevDoctorUnavailableRef.current && !isDoctorUnavailable) {
      setQueueReloadKey((prev) => prev + 1);
    }
    prevDoctorUnavailableRef.current = isDoctorUnavailable;
  }, [isDoctorUnavailable]);

  // Keep refs updated for heartbeats
  doctorStatusRef.current = doctorStatus;
  if (activeEmergency) {
    currentContentRef.current = 'emergency';
  } else if (currentMode === 'ad') {
    currentContentRef.current = 'ad';
  } else if (doctorStatus === 'ON_LEAVE') {
    currentContentRef.current = 'on_leave';
  } else if (doctorStatus === 'OFF_HOURS') {
    currentContentRef.current = 'off_hours';
  } else {
    currentContentRef.current = 'queue';
  }

  // Playlist / Rotation Engine (ads keep their normal rotation; only queue slots show doctor notice when unavailable)
  useEffect(() => {
    if (!config || activeEmergency) return;

    const playlistItems: any[] = Array.isArray(config.playlist)
      ? config.playlist
      : config.playlist?.items || [];
    const ads = playlistItems.filter((it: any) => it.type === 'image' || it.type === 'video');
    const hasQueue = playlistItems.some((it: any) => it.type === 'queue');

    if (config.settings?.isPaused || ads.length === 0) {
      setCurrentMode('queue');
      return;
    }

    if (!hasQueue) {
      setCurrentMode('ad');
      if (ads.length > 1) {
        const currentAd = ads[currentAdIndex % ads.length];
        const adDuration = (currentAd?.duration || currentAd?.durationSeconds || config.settings?.defaultAdDuration || 15) * 1000;
        cycleTimerRef.current = setTimeout(() => {
          setCurrentAdIndex((prev) => (prev + 1) % ads.length);
        }, adDuration);
      }
      return () => {
        if (cycleTimerRef.current) clearTimeout(cycleTimerRef.current);
      };
    }

    if (currentMode === 'queue') {
      const queueItem = playlistItems.find((it: any) => it.type === 'queue');
      const queueDuration = (queueItem?.duration || config.settings?.queueDurationSeconds || 20) * 1000;
      cycleTimerRef.current = setTimeout(() => {
        setCurrentMode('ad');
      }, queueDuration);
    } else {
      const currentAd = ads[currentAdIndex % ads.length];
      const adDuration = (currentAd?.duration || currentAd?.durationSeconds || config.settings?.defaultAdDuration || 15) * 1000;
      cycleTimerRef.current = setTimeout(() => {
        setCurrentAdIndex((prev) => (prev + 1) % ads.length);
        setCurrentMode('queue');
      }, adDuration);
    }

    return () => {
      if (cycleTimerRef.current) clearTimeout(cycleTimerRef.current);
    };
  }, [config, currentMode, currentAdIndex, activeEmergency]);

  const showDoctorOverlay = Boolean(
    !activeEmergency && currentMode === 'queue' && isDoctorUnavailable && doctorEval
  );

  useLayoutEffect(() => {
    if (!showDoctorOverlay) {
      setOverlayScale(1);
      return;
    }
    const updateScale = () => {
      const outer = overlayOuterRef.current;
      const card = overlayCardRef.current;
      if (!outer || !card) return;
      const availW = Math.max(200, outer.clientWidth - 40);
      const availH = Math.max(200, outer.clientHeight - 40);
      const naturalW = card.scrollWidth;
      const naturalH = card.scrollHeight;
      if (naturalW > 0 && naturalH > 0) {
        const nextScale = Math.min(1, availW / naturalW, availH / naturalH);
        setOverlayScale(nextScale);
      }
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [showDoctorOverlay, doctorEval?.title, doctorEval?.message, doctorEval?.timing, doctorEval?.showTiming]);

  const hospitalName = config?.settings?.hospitalName || 'JJM Hospital';
  const hospitalBranch = config?.settings?.hospitalBranch || 'Kashipur, Uttarakhand';
  const supportPhone = config?.settings?.supportPhone || '';

  if (loading) {
    return (
      <div
        style={{
          width: '100vw',
          height: '100vh',
          backgroundColor: '#0D0B18',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#FFFFFF',
          fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
        }}
      >
        <Activity size={48} color="#6B3A8A" className="spin" style={{ marginBottom: 16 }} />
        <h2 style={{ fontSize: '20px', fontWeight: 600 }}>Connecting to {hospitalName} Display Server...</h2>
        <p style={{ fontSize: '13px', color: '#777486', marginTop: 6 }}>Screen ID: {screenId}</p>
      </div>
    );
  }

  if (error || !config) {
    return (
      <div
        style={{
          width: '100vw',
          height: '100vh',
          backgroundColor: '#0D0B18',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#FFFFFF',
          fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
          padding: '24px',
          textAlign: 'center',
        }}
      >
        <AlertTriangle size={54} color="#E85B61" style={{ marginBottom: 16 }} />
        <h2 style={{ fontSize: '22px', fontWeight: 700 }}>Hospital Display Offline</h2>
        <p style={{ fontSize: '14px', color: '#A09CAE', marginTop: 8, maxWidth: '420px' }}>
          {error || 'Screen configuration could not be resolved. Please verify pairing status in the Admin Console.'}
        </p>
        <button
          onClick={fetchConfig}
          style={{
            marginTop: 20,
            padding: '10px 24px',
            backgroundColor: '#6B3A8A',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '8px',
            cursor: 'pointer',
            fontWeight: 600,
          }}
        >
          Retry Connection
        </button>
      </div>
    );
  }

  const playlistItems: any[] = Array.isArray(config.playlist)
    ? config.playlist
    : config.playlist?.items || [];
  const ads = playlistItems.filter((it: any) => it.type === 'image' || it.type === 'video');
  const currentAd = ads.length > 0 ? ads[currentAdIndex % ads.length] : null;

  const rawMediaUrl = currentAd?.mediaUrl || currentAd?.url || '';
  const resolvedMediaUrl = rawMediaUrl.startsWith('/')
    ? `${getBackendBaseUrl()}${rawMediaUrl}`
    : rawMediaUrl;

  const kolkataClock = kolkataParts.timeLabel;
  const isPowerOff = config.settings?.powerState === 'off';

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        backgroundColor: '#000000',
        overflow: 'hidden',
        fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', system-ui, sans-serif",
      }}
    >
      {/* LAYER 1: Doctor OPD Live Queue (replaced by doctor status overlay when unavailable) */}
      <iframe
        key={`queue-${config.queueUrl}-${queueReloadKey}`}
        src={config.queueUrl}
        title={`${hospitalName} Queue`}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          display: currentMode === 'queue' && !activeEmergency && !isDoctorUnavailable ? 'block' : 'none',
        }}
      />

      {/* LAYER 2: Advertisement / Campaign Overlay (keeps normal rotation) */}
      {currentMode === 'ad' && currentAd && resolvedMediaUrl && !activeEmergency && (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#000000',
          }}
        >
          {currentAd.type === 'video' ? (
            <video
              key={resolvedMediaUrl}
              src={resolvedMediaUrl}
              autoPlay
              muted={currentAd.muted !== false}
              loop
              playsInline
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : (
            <img
              key={resolvedMediaUrl}
              src={resolvedMediaUrl}
              alt={currentAd.title || 'Hospital Advertisement'}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          )}
        </div>
      )}

      {/* LAYER 2.5: Branded Doctor On-Leave / Off-Hours Overlay (replaces ONLY the queue slot) */}
      {showDoctorOverlay && doctorEval && (
        <div
          ref={overlayOuterRef}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 5000,
            background: 'linear-gradient(135deg, #1E102E 0%, #4A2368 55%, #6B3A8A 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            boxSizing: 'border-box',
            color: '#FFFFFF',
            textAlign: 'center',
            overflow: 'hidden',
          }}
        >
          <div
            ref={overlayCardRef}
            style={{
              maxWidth: '920px',
              width: '100%',
              backgroundColor: 'rgba(15, 8, 26, 0.48)',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              borderRadius: '24px',
              padding: 'clamp(20px, 3.5vw, 44px) clamp(20px, 4vw, 48px)',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.4)',
              backdropFilter: 'blur(12px)',
              transform: `scale(${overlayScale})`,
              transformOrigin: 'center center',
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                fontSize: 'clamp(13px, 1.5vw, 18px)',
                fontWeight: 700,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#D8B4FE',
                marginBottom: '6px',
              }}
            >
              {hospitalName}
            </div>
            {(hospitalBranch || supportPhone) && (
              <div style={{ fontSize: 'clamp(11px, 1.2vw, 14px)', color: '#C4B5FD', marginBottom: '12px' }}>
                {hospitalBranch}
                {hospitalBranch && supportPhone ? ' • ' : ''}
                {supportPhone ? `Helpline: ${supportPhone}` : ''}
              </div>
            )}

            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '10px',
                padding: '8px 18px',
                borderRadius: '999px',
                backgroundColor: 'rgba(192, 132, 252, 0.18)',
                border: '1px solid rgba(192, 132, 252, 0.38)',
                color: '#E9D5FF',
                fontSize: 'clamp(14px, 1.6vw, 18px)',
                fontWeight: 700,
                marginBottom: '18px',
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              <Clock size={18} />
              <span>{config.departmentName}</span>
              {doctorSettings?.name && (
                <>
                  <span>•</span>
                  <span>{doctorSettings.name}</span>
                </>
              )}
            </div>

            <h1
              style={{
                fontSize: 'clamp(26px, 3.6vw, 44px)',
                fontWeight: 800,
                margin: 0,
                color: '#FFFFFF',
                lineHeight: 1.2,
                overflowWrap: 'anywhere',
              }}
            >
              {doctorEval.title}
            </h1>

            <p
              style={{
                fontSize: 'clamp(17px, 2.2vw, 26px)',
                fontWeight: 500,
                color: '#F3E8FF',
                marginTop: '18px',
                marginBottom: 0,
                lineHeight: 1.5,
                whiteSpace: 'pre-line',
                overflowWrap: 'anywhere',
              }}
            >
              {doctorEval.message}
            </p>

            {(doctorEval.status === 'OFF_HOURS' || (doctorEval.status === 'ON_LEAVE' && doctorEval.showTiming)) &&
              doctorEval.timing && (
                <div
                  style={{
                    marginTop: '22px',
                    padding: '14px 22px',
                    borderRadius: '14px',
                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    display: 'inline-block',
                    maxWidth: '100%',
                  }}
                >
                  <div
                    style={{
                      fontSize: '12px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      color: '#D8B4FE',
                      fontWeight: 700,
                      marginBottom: '4px',
                    }}
                  >
                    Regular Visiting Hours
                  </div>
                  <div
                    style={{
                      fontSize: 'clamp(15px, 1.8vw, 20px)',
                      fontWeight: 700,
                      color: '#FFFFFF',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {doctorEval.timing}
                  </div>
                </div>
              )}

            <div
              style={{
                marginTop: '22px',
                paddingTop: '16px',
                borderTop: '1px solid rgba(255, 255, 255, 0.16)',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: '18px',
                fontSize: 'clamp(13px, 1.4vw, 16px)',
                color: '#D8B4FE',
                fontWeight: 600,
              }}
            >
              {doctorEval.status === 'OFF_HOURS' && (
                <>
                  <span>Next Visit: {doctorEval.next}</span>
                  <span>•</span>
                </>
              )}
              <span>{kolkataClock}</span>
            </div>
          </div>
        </div>
      )}

      {/* LAYER 3: Emergency Broadcast Override */}
      {activeEmergency && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 9999,
            backgroundColor: activeEmergency.severity === 'warning' ? '#D97706' : '#DC2626',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '48px',
            color: '#FFFFFF',
            textAlign: 'center',
            boxShadow: 'inset 0 0 80px rgba(0,0,0,0.5)',
          }}
        >
          <div
            style={{
              fontSize: '18px',
              fontWeight: 800,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              color: 'rgba(255, 255, 255, 0.9)',
              marginBottom: '12px',
            }}
          >
            {hospitalName}
            {hospitalBranch ? ` • ${hospitalBranch}` : ''}
          </div>
          <AlertTriangle size={96} color="#FFFFFF" style={{ marginBottom: 20 }} />
          <h1
            style={{
              fontSize: '44px',
              fontWeight: 900,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              margin: 0,
            }}
          >
            {activeEmergency.title || 'EMERGENCY ANNOUNCEMENT'}
          </h1>
          <p
            style={{
              fontSize: '26px',
              fontWeight: 600,
              maxWidth: '850px',
              marginTop: '20px',
              lineHeight: 1.4,
              whiteSpace: 'pre-line',
            }}
          >
            {activeEmergency.message}
          </p>
          {supportPhone && (
            <div
              style={{
                marginTop: '28px',
                padding: '10px 22px',
                borderRadius: '999px',
                backgroundColor: 'rgba(0, 0, 0, 0.25)',
                fontSize: '18px',
                fontWeight: 700,
              }}
            >
              Emergency Helpline: {supportPhone}
            </div>
          )}
        </div>
      )}

      {/* LAYER 4: Power Off */}
      {isPowerOff && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 10000, backgroundColor: '#000000' }} />
      )}

      {/* Connection Indicator Pill (Subtle bottom-right) */}
      {!isPowerOff && (
        <div
          style={{
            position: 'absolute',
            bottom: '12px',
            right: '12px',
            padding: '4px 10px',
            borderRadius: '16px',
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '11px',
            fontWeight: 600,
            color: isConnected ? '#18B88A' : '#F2A93B',
            zIndex: 6000,
            pointerEvents: 'none',
          }}
        >
          {isConnected ? <Wifi size={12} /> : <WifiOff size={12} />}
          <span>{isConnected ? 'LIVE' : 'RECONNECTING'}</span>
        </div>
      )}
    </div>
  );
};
