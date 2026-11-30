import React, { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from 'react';
import { api, getBackendBaseUrl } from '../services/api';
import { io } from 'socket.io-client';
import { AlertTriangle, Activity, Wifi, WifiOff, Clock, CalendarOff } from 'lucide-react';
import { buildEffectivePlaylist, evaluateDoctorSchedule, getKolkataTimeParts } from '../utils/visitingHours';
import { getDoctorNoticeTheme } from '../utils/doctorThemes';
import { generateNoticeSpeechTexts } from '../utils/noticeSpeech';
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
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isConnected, setIsConnected] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [queueReloadKey, setQueueReloadKey] = useState(0);
  const [overlayScale, setOverlayScale] = useState(1);
  const [audioInteractionNeeded, setAudioInteractionNeeded] = useState(false);

  const socketRef = useRef<any>(null);
  const cycleTimerRef = useRef<any>(null);
  const overlayOuterRef = useRef<HTMLDivElement>(null);
  const overlayCardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const emergencyAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastSoundEmergencyIdRef = useRef<string | null>(null);
  const audioUnlockedRef = useRef<boolean>(false);
  const activeEmergencyRef = useRef<any>(null);
  const emergencyRepeatTimerRef = useRef<any>(null);
  const emergencyVoiceStoppedRef = useRef<boolean>(false);
  const emergencyVersionRef = useRef<number>(0);
  const isEmergencyAudioPlayingRef = useRef<boolean>(false);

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
      if (!configRef.current && (!err?.response || err.response.status >= 500)) {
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

  const unlockAudio = useCallback(() => {
    audioUnlockedRef.current = true;
    setAudioInteractionNeeded(false);
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const dummyUtterance = new SpeechSynthesisUtterance('');
        dummyUtterance.volume = 0;
        window.speechSynthesis.speak(dummyUtterance);
      }
    } catch {}
  }, []);

  const speakUtteranceWeb = useCallback((text: string, lang: string, volume = 1.0) => {
    return new Promise<void>((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        resolve();
        return;
      }
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang;
        u.rate = 0.9;
        u.pitch = 1.0;
        u.volume = Math.max(0, Math.min(1, volume));
        u.onend = () => resolve();
        u.onerror = (e) => {
          if ((e as any)?.error === 'not-allowed') {
            setAudioInteractionNeeded(true);
          }
          resolve();
        };
        window.speechSynthesis.speak(u);
      } catch {
        resolve();
      }
    });
  }, []);

  const executeWebSpeech = useCallback(
    async (opts: {
      language: 'hi' | 'en' | 'both';
      textHindi?: string;
      textEnglish?: string;
      repeatCount?: number;
    }) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
      } catch {}

      const repeat = Math.max(1, opts.repeatCount || 1);
      const needHi = (opts.language === 'hi' || opts.language === 'both') && !!opts.textHindi;
      const needEn = (opts.language === 'en' || opts.language === 'both') && !!opts.textEnglish;

      for (let r = 0; r < repeat; r++) {
        if (needHi && opts.textHindi) {
          await speakUtteranceWeb(opts.textHindi, 'hi-IN');
        }
        if (needHi && needEn) {
          await new Promise((res) => setTimeout(res, 500));
        }
        if (needEn && opts.textEnglish) {
          await speakUtteranceWeb(opts.textEnglish, 'en-IN');
        }
        if (r < repeat - 1) {
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    },
    [speakUtteranceWeb]
  );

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
      const em = ann && ann.active !== false ? ann : null;
      activeEmergencyRef.current = em;
      setActiveEmergency(em);
    });

    socket.on('emergency:dismiss', () => {
      activeEmergencyRef.current = null;
      setActiveEmergency(null);
    });

    socket.on('emergency:voice_control', (data: any) => {
      const action = data?.action;
      const emergId = data?.emergencyId;
      const ver = Number(data?.version) || 0;

      if (!activeEmergencyRef.current || activeEmergencyRef.current.id !== emergId) return;
      emergencyVersionRef.current = ver;

      if (action === 'speak_now') {
        emergencyVoiceStoppedRef.current = false;
        try {
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
          }
        } catch {}
        triggerWebEmergencyCycle(activeEmergencyRef.current);
      } else if (action === 'stop_voice') {
        emergencyVoiceStoppedRef.current = true;
        stopEmergencyAudio();
      } else if (action === 'resume_voice') {
        emergencyVoiceStoppedRef.current = false;
        triggerWebEmergencyCycle(activeEmergencyRef.current);
      } else if (action === 'update_repeat') {
        if (emergencyRepeatTimerRef.current) {
          clearInterval(emergencyRepeatTimerRef.current);
          emergencyRepeatTimerRef.current = null;
        }
        const updated = {
          ...activeEmergencyRef.current,
          repeatEnabled:
            data.repeatEnabled !== undefined
              ? data.repeatEnabled
              : activeEmergencyRef.current.repeatEnabled,
          repeatIntervalSeconds:
            data.repeatIntervalSeconds !== undefined
              ? data.repeatIntervalSeconds
              : activeEmergencyRef.current.repeatIntervalSeconds,
        };
        activeEmergencyRef.current = updated;
        setActiveEmergency(updated);

        const repEnabled = updated.repeatEnabled !== false;
        const repSec = Math.max(15, Number(updated.repeatIntervalSeconds) || 60);
        if (repEnabled && !emergencyVoiceStoppedRef.current) {
          emergencyRepeatTimerRef.current = setInterval(() => {
            if (activeEmergencyRef.current && !emergencyVoiceStoppedRef.current) {
              triggerWebEmergencyCycle(activeEmergencyRef.current);
            }
          }, repSec * 1000);
        }
      }
    });

    socket.on('command:received', async ({ commandId, commandType, payload }: any) => {
      if (commandType === 'SPEAK_TEXT') {
        const lang = payload?.language || 'both';
        const textHi = payload?.textHindi || payload?.text;
        const textEn = payload?.textEnglish || payload?.text;
        const repeat = payload?.repeatCount || 1;

        socket.emit('screen:command_applied', { commandId });
        await executeWebSpeech({
          language: lang,
          textHindi: textHi,
          textEnglish: textEn,
          repeatCount: repeat,
        });
        socket.emit('screen:command_ack', { commandId, result: { spoken: true } });
      } else if (commandType === 'STOP_SPEECH') {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        socket.emit('screen:command_applied', { commandId });
        socket.emit('screen:command_ack', { commandId, result: { stopped: true } });
      } else if (commandType === 'RELOAD_QUEUE') {
        setQueueReloadKey((prev) => prev + 1);
        socket.emit('screen:command_applied', { commandId });
        socket.emit('screen:command_ack', { commandId, result: { reloaded: true } });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [screenId, fetchConfig, applyServerConfig, executeWebSpeech]);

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

  const triggerWebEmergencyCycle = useCallback(
    async (ann: any) => {
      if (!ann || isEmergencyAudioPlayingRef.current || emergencyVoiceStoppedRef.current) return;
      isEmergencyAudioPlayingRef.current = true;

      try {
        const soundEnabled = configRef.current?.settings?.emergencySoundEnabled !== false;
        if (!soundEnabled) return;

        const playBeep = ann.playBeep !== false;
        const useTts = ann.useTts !== false;
        const voiceStopped = emergencyVoiceStoppedRef.current || ann.voiceStopped === true;

        // 1. SIREN / BEEP FIRST
        if (playBeep) {
          await new Promise<void>((resolve) => {
            try {
              const audio = emergencyAudioRef.current || new Audio('/audio/emergency_beep.wav');
              emergencyAudioRef.current = audio;
              audio.currentTime = 0;
              const vol =
                typeof ann.emergencyVolume === 'number'
                  ? Math.max(0, Math.min(100, ann.emergencyVolume)) / 100
                  : 1.0;
              audio.volume = vol;

              const onEnd = () => {
                audio.removeEventListener('ended', onEnd);
                resolve();
              };
              audio.addEventListener('ended', onEnd);
              audio.play().catch(() => {
                setAudioInteractionNeeded(true);
                resolve();
              });

              setTimeout(() => {
                audio.removeEventListener('ended', onEnd);
                resolve();
              }, 2500);
            } catch {
              resolve();
            }
          });

          // Delay 300ms so beep and speech never clash or overlap
          await new Promise((res) => setTimeout(res, 300));
        }

        if (emergencyVoiceStoppedRef.current || !activeEmergencyRef.current) return;

        // 2. TTS SPEECH SECOND (Never overlapping with siren)
        if (useTts && !voiceStopped && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const rawMsg = ann.message || '';
          const textHindi = (ann.textHindi || '').trim();
          const textEnglish = (ann.textEnglish || '').trim();
          const lang = ann.language || 'both';

          const hindiMsg = textHindi || rawMsg;
          const englishMsg = textEnglish || rawMsg;
          const isIdentical = hindiMsg.trim() === englishMsg.trim();
          const emergVol =
            typeof ann.emergencyVolume === 'number'
              ? Math.max(0, Math.min(100, ann.emergencyVolume)) / 100
              : 1.0;

          if (lang === 'hi') {
            if (hindiMsg) await speakUtteranceWeb(hindiMsg, 'hi-IN', emergVol);
          } else if (lang === 'en') {
            if (englishMsg) await speakUtteranceWeb(englishMsg, 'en-IN', emergVol);
          } else {
            // both
            if (isIdentical) {
              if (hindiMsg) await speakUtteranceWeb(hindiMsg, 'hi-IN', emergVol);
            } else {
              if (hindiMsg) await speakUtteranceWeb(hindiMsg, 'hi-IN', emergVol);
              if (!emergencyVoiceStoppedRef.current && activeEmergencyRef.current) {
                await new Promise((res) => setTimeout(res, 600));
                if (englishMsg) await speakUtteranceWeb(englishMsg, 'en-IN', emergVol);
              }
            }
          }
        }
      } finally {
        isEmergencyAudioPlayingRef.current = false;
      }
    },
    [speakUtteranceWeb]
  );

  // Emergency Sound Master Switch + bundled offline WAV + Web Speech TTS (respecting browser autoplay policies)
  const emergencySoundEnabled = config?.settings?.emergencySoundEnabled !== false;
  useEffect(() => {
    activeEmergencyRef.current = activeEmergency;
    if (!activeEmergency || !emergencySoundEnabled) {
      if (emergencyRepeatTimerRef.current) {
        clearInterval(emergencyRepeatTimerRef.current);
        emergencyRepeatTimerRef.current = null;
      }
      stopEmergencyAudio();
      if (!activeEmergency) {
        lastSoundEmergencyIdRef.current = null;
        emergencyVersionRef.current = 0;
      }
      return;
    }

    const emergencyId = String(activeEmergency.id || `${activeEmergency.title}:${activeEmergency.message}`);
    const version = Number(activeEmergency.version) || 1;

    if (lastSoundEmergencyIdRef.current === emergencyId && emergencyVersionRef.current === version) {
      return;
    }
    lastSoundEmergencyIdRef.current = emergencyId;
    emergencyVersionRef.current = version;
    emergencyVoiceStoppedRef.current = activeEmergency.voiceStopped === true;

    triggerWebEmergencyCycle(activeEmergency);

    if (emergencyRepeatTimerRef.current) {
      clearInterval(emergencyRepeatTimerRef.current);
      emergencyRepeatTimerRef.current = null;
    }

    const repeatEnabled = activeEmergency.repeatEnabled !== false;
    const repeatSec = Math.max(15, Number(activeEmergency.repeatIntervalSeconds) || 60);

    if (repeatEnabled && !emergencyVoiceStoppedRef.current) {
      emergencyRepeatTimerRef.current = setInterval(() => {
        if (activeEmergencyRef.current && !emergencyVoiceStoppedRef.current) {
          triggerWebEmergencyCycle(activeEmergencyRef.current);
        }
      }, repeatSec * 1000);
    }

    return () => {
      if (emergencyRepeatTimerRef.current) {
        clearInterval(emergencyRepeatTimerRef.current);
        emergencyRepeatTimerRef.current = null;
      }
    };
  }, [activeEmergency, emergencySoundEnabled, stopEmergencyAudio, triggerWebEmergencyCycle]);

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

    setCurrentIndex(0);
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
  const isPaused = Boolean(config?.settings?.isPaused);
  const isPowerOff = config?.settings?.powerState === 'off';

  const rawPlaylistItems = useMemo<any[]>(() => {
    if (!config) return [];
    return Array.isArray(config.playlist) ? config.playlist : config.playlist?.items || [];
  }, [config]);

  const effectivePlaylist = useMemo(
    () => buildEffectivePlaylist(rawPlaylistItems, doctorStatus, isPaused, 20),
    [rawPlaylistItems, doctorStatus, isPaused]
  );

  // Reset playback index cleanly when config, availability status, or pause changes
  useEffect(() => {
    setCurrentIndex(0);
  }, [config, doctorStatus, isPaused]);

  // Reload queue once when doctor transitions from unavailable -> available
  useEffect(() => {
    if (prevDoctorUnavailableRef.current && !isDoctorUnavailable) {
      setQueueReloadKey((prev) => prev + 1);
    }
    prevDoctorUnavailableRef.current = isDoctorUnavailable;
  }, [isDoctorUnavailable]);

  // TV Notice Auto-Speak timer
  useEffect(() => {
    if (!isDoctorUnavailable || isPowerOff || isPaused || activeEmergency) {
      return;
    }
    const autoSpeakConf = config?.settings?.autoSpeak;
    if (autoSpeakConf?.enabled === false) return;

    const intervalMinutes = Math.max(1, autoSpeakConf?.intervalMinutes || 5);
    const lang = (autoSpeakConf?.language || 'both') as 'hi' | 'en' | 'both';

    const triggerNoticeSpeech = () => {
      const docSettings = config?.settings?.doctor;
      let hi = docSettings?.speechTextHindi;
      let en = docSettings?.speechTextEnglish;
      if (!hi && !en) {
        const gen = generateNoticeSpeechTexts({
          status: doctorStatus,
          doctorName: docSettings?.name,
          departmentName: config?.departmentName,
          leaveFrom: docSettings?.leaveFrom,
          leaveTill: docSettings?.leaveTill,
          leaveMessage: docSettings?.leaveMessage,
          visitingHours: docSettings?.timingText,
          nextVisit: docSettings?.nextVisit,
        });
        hi = gen.hindi;
        en = gen.english;
      }

      executeWebSpeech({
        language: lang,
        textHindi: hi,
        textEnglish: en,
        repeatCount: 1,
      });
    };

    const timer = setInterval(triggerNoticeSpeech, intervalMinutes * 60 * 1000);
    return () => clearInterval(timer);
  }, [isDoctorUnavailable, isPowerOff, isPaused, activeEmergency, config, doctorStatus, executeWebSpeech]);

  const safeIndex = effectivePlaylist.length > 0 ? currentIndex % effectivePlaylist.length : 0;
  const currentItem = effectivePlaylist.length > 0 ? effectivePlaylist[safeIndex] : null;
  const isAdSlot = Boolean(
    !activeEmergency &&
      !isPowerOff &&
      currentItem &&
      currentItem.type !== 'queue' &&
      currentItem.type !== 'notice'
  );
  const isQueueSlot = Boolean(
    !activeEmergency && !isPowerOff && !isDoctorUnavailable && currentItem?.type === 'queue'
  );
  const showDoctorOverlay = Boolean(
    !activeEmergency && !isPowerOff && isDoctorUnavailable && doctorEval && currentItem?.type === 'notice'
  );

  // Pause & mute video element whenever leaving video slide (e.g., notice template, emergency, power off)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (!isAdSlot || currentItem?.type !== 'video') {
      try {
        vid.muted = true;
        vid.pause();
      } catch {}
    }
  }, [isAdSlot, currentItem?.type]);

  // Keep refs updated for heartbeats
  doctorStatusRef.current = doctorStatus;
  if (activeEmergency) {
    currentContentRef.current = 'emergency';
  } else if (isAdSlot) {
    currentContentRef.current = 'ad';
  } else if (doctorStatus === 'ON_LEAVE') {
    currentContentRef.current = 'on_leave';
  } else if (doctorStatus === 'OFF_HOURS') {
    currentContentRef.current = 'off_hours';
  } else {
    currentContentRef.current = 'queue';
  }

  // Playlist / Rotation Engine driven by effectivePlaylist (never skips notice in fullscreen-only or mixed campaigns)
  useEffect(() => {
    if (cycleTimerRef.current) {
      clearTimeout(cycleTimerRef.current);
      cycleTimerRef.current = null;
    }
    if (!config || activeEmergency || isPowerOff || effectivePlaylist.length <= 1) {
      return;
    }

    const activeIdx = currentIndex % effectivePlaylist.length;
    const activeItem = effectivePlaylist[activeIdx];
    const durationSec = activeItem && activeItem.duration > 0 ? activeItem.duration : 20;

    cycleTimerRef.current = setTimeout(() => {
      setCurrentIndex((prev) => (prev + 1) % effectivePlaylist.length);
    }, durationSec * 1000);

    return () => {
      if (cycleTimerRef.current) {
        clearTimeout(cycleTimerRef.current);
        cycleTimerRef.current = null;
      }
    };
  }, [config, activeEmergency, isPowerOff, effectivePlaylist, currentIndex]);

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
  }, [
    showDoctorOverlay,
    doctorEval?.status,
    doctorEval?.title,
    doctorEval?.message,
    doctorEval?.timing,
    doctorEval?.showTiming,
    doctorEval?.next,
  ]);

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

  const rawMediaUrl = currentItem?.mediaUrl || (currentItem as any)?.url || '';
  const resolvedMediaUrl = rawMediaUrl.startsWith('/')
    ? `${getBackendBaseUrl()}${rawMediaUrl}`
    : rawMediaUrl;

  const kolkataClock = kolkataParts.timeLabel;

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
      {/* LAYER 1: Doctor OPD Live Queue (never mounted/loaded while doctor is unavailable) */}
      {!isDoctorUnavailable && !isPowerOff && (
        <iframe
          key={`queue-${config.queueUrl}-${queueReloadKey}`}
          src={config.queueUrl}
          title={`${hospitalName} Queue`}
          style={{
            width: '100%',
            height: '100%',
            border: 'none',
            display: isQueueSlot ? 'block' : 'none',
          }}
        />
      )}

      {/* LAYER 2: Advertisement / Campaign Overlay (keeps normal rotation) */}
      {isAdSlot && currentItem && resolvedMediaUrl && (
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
          {currentItem.type === 'video' ? (
            <video
              ref={videoRef}
              key={resolvedMediaUrl}
              src={resolvedMediaUrl}
              autoPlay
              muted={currentItem.muted !== false}
              loop
              playsInline
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : (
            <img
              key={resolvedMediaUrl}
              src={resolvedMediaUrl}
              alt={currentItem.title || 'Hospital Advertisement'}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          )}
        </div>
      )}

      {/* LAYER 2.5: Branded Doctor On-Leave / Off-Hours Overlay (replaces ONLY the queue slot) */}
      {showDoctorOverlay && doctorEval && (() => {
        const theme = getDoctorNoticeTheme(doctorEval.status);
        const StatusIcon = theme.iconKind === 'leave' ? CalendarOff : Clock;
        return (
        <div
          ref={overlayOuterRef}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 5000,
            background: theme.backgroundGradient,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            boxSizing: 'border-box',
            color: theme.titleColor,
            textAlign: 'center',
            overflow: 'hidden',
          }}
        >
          <div
            ref={overlayCardRef}
            style={{
              maxWidth: '920px',
              width: '100%',
              backgroundColor: theme.cardBackground,
              border: `1.5px solid ${theme.cardBorder}`,
              borderRadius: '24px',
              padding: 'clamp(20px, 3.5vw, 44px) clamp(20px, 4vw, 48px)',
              boxShadow: theme.cardShadow,
              backdropFilter: theme.cardBackdropBlur ? 'blur(12px)' : undefined,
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
                color: theme.hospitalColor,
                marginBottom: '6px',
              }}
            >
              {hospitalName}
            </div>
            {(hospitalBranch || supportPhone) && (
              <div style={{ fontSize: 'clamp(11px, 1.2vw, 14px)', color: theme.subBrandColor, fontWeight: 600, marginBottom: '12px' }}>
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
                backgroundColor: theme.pillBackground,
                border: `1px solid ${theme.pillBorder}`,
                color: theme.pillText,
                fontSize: 'clamp(14px, 1.6vw, 18px)',
                fontWeight: 700,
                marginBottom: '18px',
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              <StatusIcon size={18} color={theme.iconColor} />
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
                color: theme.titleColor,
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
                color: theme.messageColor,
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
                    backgroundColor: theme.timingBoxBackground,
                    border: `1px solid ${theme.timingBoxBorder}`,
                    display: 'inline-block',
                    maxWidth: '100%',
                  }}
                >
                  <div
                    style={{
                      fontSize: '12px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      color: theme.timingLabelColor,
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
                      color: theme.timingValueColor,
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
                borderTop: `1px solid ${theme.footerBorder}`,
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: '18px',
                fontSize: 'clamp(13px, 1.4vw, 16px)',
                color: theme.footerTextColor,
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
        );
      })()}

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
      {/* Audio Unlock Button for browser autoplay policies */}
      {audioInteractionNeeded && (
        <button
          onClick={unlockAudio}
          style={{
            position: 'fixed',
            bottom: '20px',
            right: '20px',
            zIndex: 9999,
            backgroundColor: 'rgba(30, 41, 59, 0.95)',
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.2)',
            borderRadius: '9999px',
            padding: '10px 18px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <span>🔊 Tap to enable TV sound</span>
        </button>
      )}
    </div>
  );
};
