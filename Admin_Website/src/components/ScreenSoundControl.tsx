import React, { useState, useEffect, useRef } from 'react';
import { Volume2, VolumeX, Volume1, AlertTriangle, Loader2 } from 'lucide-react';
import { Screen } from '../types';
import { api } from '../services/api';

interface ScreenSoundControlProps {
  screen: Screen;
  onUpdated?: () => void;
  compact?: boolean;
}

export const ScreenSoundControl: React.FC<ScreenSoundControlProps> = ({
  screen,
  onUpdated,
  compact = false,
}) => {
  const initialVolume = screen.desiredVolume ?? screen.actualVolume ?? 100;
  const initialMuted = screen.desiredMuted ?? screen.actualMuted ?? false;

  const [localVolume, setLocalVolume] = useState<number>(initialVolume);
  const [localMuted, setLocalMuted] = useState<boolean>(initialMuted);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    if (!isDraggingRef.current) {
      setLocalVolume(screen.desiredVolume ?? screen.actualVolume ?? 100);
      setLocalMuted(screen.desiredMuted ?? screen.actualMuted ?? false);
    }
  }, [screen.desiredVolume, screen.actualVolume, screen.desiredMuted, screen.actualMuted]);

  const sendSoundUpdate = async (vol: number, muted: boolean) => {
    setIsSending(true);
    setErrorMsg(null);
    try {
      await api.post(`/screens/${screen.id}/sound`, {
        volume: vol,
        muted: muted,
      });
      onUpdated?.();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Failed to update sound';
      setErrorMsg(msg);
    } finally {
      setIsSending(false);
    }
  };

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    isDraggingRef.current = true;
    setLocalVolume(Number(e.target.value));
  };

  const handleSliderCommit = () => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      sendSoundUpdate(localVolume, localMuted);
    }
  };

  const handleMuteToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !localMuted;
    setLocalMuted(nextMuted);
    sendSoundUpdate(localVolume, nextMuted);
  };

  const isOnline = screen.connectionStatus === 'online';
  const effectiveError = errorMsg || screen.soundErrorMessage;

  const desiredText = screen.desiredMuted
    ? 'Muted'
    : screen.desiredVolume != null
    ? `${screen.desiredVolume}%`
    : 'Default';
  const actualText = screen.actualMuted
    ? 'Muted'
    : screen.actualVolume != null
    ? `${screen.actualVolume}%`
    : 'Unknown';

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        padding: compact ? '8px 10px' : '10px 12px',
        backgroundColor: 'var(--bg-main)',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        fontSize: '11px',
      }}
    >
      {/* Top Header: Title & Badges */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600, color: 'var(--dark)' }}>
          {localMuted ? (
            <VolumeX size={13} color="var(--danger)" />
          ) : localVolume === 0 ? (
            <Volume1 size={13} color="var(--text-secondary)" />
          ) : (
            <Volume2 size={13} color="var(--primary)" />
          )}
          <span>Sound Control</span>
          {isSending && <Loader2 size={11} className="spin" style={{ color: 'var(--primary)' }} />}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          {!isOnline && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 600,
                padding: '1px 6px',
                borderRadius: '4px',
                backgroundColor: '#FEF3C7',
                color: '#92400E',
                border: '1px solid #FCD34D',
              }}
              title="Screen is offline; new sound settings will apply when it reconnects"
            >
              Pending (TV offline)
            </span>
          )}
          {screen.isVolumeFixed && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 600,
                padding: '1px 6px',
                borderRadius: '4px',
                backgroundColor: '#EDE9FE',
                color: '#5B21B6',
                border: '1px solid #DDD6FE',
              }}
              title="System volume locked by hardware/soundbar. App media audio is scaled internally."
            >
              System volume locked
            </span>
          )}
        </div>
      </div>

      {/* Slider & Mute Row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={handleMuteToggle}
          title={localMuted ? 'Unmute Sound' : 'Mute Sound'}
          style={{
            padding: '3px 8px',
            fontSize: '11px',
            color: localMuted ? 'var(--danger)' : 'var(--text-secondary)',
            borderColor: localMuted ? 'var(--danger)' : 'var(--border)',
            flexShrink: 0,
          }}
        >
          {localMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          <span>{localMuted ? 'Unmute' : 'Mute'}</span>
        </button>

        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={localVolume}
          disabled={localMuted}
          onChange={handleSliderChange}
          onMouseUp={handleSliderCommit}
          onTouchEnd={handleSliderCommit}
          onKeyUp={handleSliderCommit}
          style={{
            flex: 1,
            cursor: localMuted ? 'not-allowed' : 'pointer',
            accentColor: 'var(--primary)',
            opacity: localMuted ? 0.5 : 1,
          }}
          aria-label="Screen Volume"
        />

        <span
          style={{
            minWidth: '32px',
            textAlign: 'right',
            fontWeight: 600,
            color: localMuted ? 'var(--text-muted)' : 'var(--dark)',
            fontSize: '11px',
          }}
        >
          {localMuted ? '0%' : `${localVolume}%`}
        </span>
      </div>

      {/* State Diagnostics Line */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          color: 'var(--text-secondary)',
          fontSize: '10px',
        }}
      >
        <span>
          Desired: <strong style={{ color: 'var(--text-main)' }}>{desiredText}</strong>
        </span>
        <span>
          Actual: <strong style={{ color: screen.actualMuted ? 'var(--danger)' : 'var(--text-main)' }}>{actualText}</strong>
        </span>
      </div>

      {/* Error reason if any */}
      {effectiveError && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '10px',
            color: 'var(--danger)',
            backgroundColor: 'rgba(239,68,68,0.08)',
            padding: '3px 6px',
            borderRadius: '4px',
          }}
        >
          <AlertTriangle size={11} style={{ flexShrink: 0 }} />
          <span style={{ wordBreak: 'break-word' }}>Sound error: {effectiveError}</span>
        </div>
      )}
    </div>
  );
};
