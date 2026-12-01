import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  VolumeX,
  Tv,
  CheckCircle2,
  AlertTriangle,
  Settings,
  Info,
} from 'lucide-react';
import { api } from '../services/api';
import { BulkDispatchApiResponse, BulkDispatchResult, DeviceCommand, Screen } from '../types';
import { getApiErrorMessage, parseBulkDispatchResult } from '../utils/dispatchResults';

export interface AutoSpeakModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetType: 'single' | 'department' | 'floor' | 'all';
  targetId?: string;
  targetName?: string;
  screens?: Screen[];
  departmentIds?: string[];
  initialEnabled?: boolean;
  initialIntervalMinutes?: number;
  initialLanguage?: 'hi' | 'en' | 'both';
  onSuccess?: () => void;
}

export const AutoSpeakModal: React.FC<AutoSpeakModalProps> = ({
  isOpen,
  onClose,
  targetType,
  targetId,
  targetName,
  screens = [],
  departmentIds,
  initialEnabled = true,
  initialIntervalMinutes = 5,
  initialLanguage = 'both',
  onSuccess,
}) => {
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [intervalMinutes, setIntervalMinutes] = useState<number>(initialIntervalMinutes);
  const [language, setLanguage] = useState<'hi' | 'en' | 'both'>(initialLanguage);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [results, setResults] = useState<BulkDispatchResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEnabled(initialEnabled);
      setIntervalMinutes(initialIntervalMinutes);
      setLanguage(initialLanguage);
      setError(null);
      setSuccessMsg(null);
      setResults(null);
    }
  }, [isOpen, targetId, initialEnabled, initialIntervalMinutes, initialLanguage]);

  const targetScreens = useMemo(() => {
    if (!screens) return [];
    if (targetType === 'single' && targetId) {
      return screens.filter((s) => s.id === targetId);
    }
    if (targetType === 'department' && targetId) {
      return screens.filter((s) => s.departmentId === targetId);
    }
    if (targetType === 'floor' && departmentIds) {
      const allowedDeptIds = new Set(departmentIds);
      return screens.filter((s) => s.departmentId && allowedDeptIds.has(s.departmentId));
    }
    return screens;
  }, [screens, targetType, targetId, departmentIds]);

  const singleScreen = targetType === 'single' && targetScreens.length === 1 ? targetScreens[0] : null;

  const mutedScreens = useMemo(
    () => targetScreens.filter((s) => s.actualMuted === true),
    [targetScreens]
  );

  if (!isOpen) return null;

  const handleSave = async () => {
    setError(null);
    setSuccessMsg(null);
    setResults(null);

    if (targetScreens.length === 0) {
      setError('No target TV screens found for this selection');
      return;
    }

    const safeInterval = Math.max(1, intervalMinutes || 5);

    try {
      setSubmitting(true);
      if (targetType === 'single' && targetId) {
        const res = await api.post<{
          success?: boolean;
          message?: string;
          screen?: Screen;
          command?: DeviceCommand | null;
        }>(`/screens/${targetId}/auto-speak`, {
          enabled,
          intervalMinutes: safeInterval,
          language,
        });
        if (res.data?.success) {
          setSuccessMsg(
            res.data.command
              ? 'Auto-speak settings sent to TV'
              : 'Auto-speak settings saved (TV is offline and will apply on reconnect)'
          );
          if (onSuccess) onSuccess();
        } else {
          setError(res.data?.message || 'Failed to apply auto-speak settings');
        }
      } else {
        const res = await api.post<BulkDispatchApiResponse>('/screens/bulk/auto-speak', {
          targetType,
          targetId,
          enabled,
          intervalMinutes: safeInterval,
          language,
        });
        if (res.data?.success) {
          const parsed = parseBulkDispatchResult(res.data);
          setResults(parsed);
          setSuccessMsg(
            res.data.message ||
              `Auto-speak updated (${parsed.summary.applied} online, ${parsed.summary.pendingOffline} offline${
                parsed.summary.failed > 0 ? `, ${parsed.summary.failed} failed` : ''
              })`
          );
          if (onSuccess) onSuccess();
        } else {
          setError(res.data?.message || 'Failed to apply auto-speak settings');
        }
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to update auto-speak settings'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 1100 }} onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '560px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                backgroundColor: '#DBEAFE',
                color: '#1D4ED8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Settings size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                TV Auto-Speak Settings
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Target:{' '}
                <strong style={{ color: 'var(--dark)' }}>
                  {targetName || (targetType === 'all' ? 'All Hospital TVs' : targetType)}
                </strong>{' '}
                ({targetScreens.length} TV{targetScreens.length !== 1 ? 's' : ''})
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            style={{ padding: '6px' }}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Zero TVs info */}
          {targetScreens.length === 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: '#EFF6FF',
                border: '1px solid #BFDBFE',
                color: '#1E40AF',
                fontSize: '12px',
                lineHeight: 1.5,
              }}
            >
              <Info size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
              <div>
                <strong>No target TVs found:</strong> Assign at least one TV to configure auto-speak settings.
              </div>
            </div>
          )}

          {/* Muted Warning */}
          {mutedScreens.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: '#FEF3C7',
                border: '1px solid #FDE68A',
                color: '#92400E',
                fontSize: '12px',
                lineHeight: 1.5,
              }}
            >
              <VolumeX size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
              <div>
                <strong>Mute Warning: </strong>
                {mutedScreens.length === 1
                  ? `TV "${mutedScreens[0].name}" is currently muted.`
                  : `${mutedScreens.length} target TVs are currently muted.`}{' '}
                Speech will be silent unless unmuted.
              </div>
            </div>
          )}

          {/* Voice Availability Badges (Single Screen) */}
          {singleScreen && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, 1fr)',
                gap: '10px',
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                fontSize: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Hindi Voice:</span>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 600,
                    backgroundColor: singleScreen.ttsHindiAvailable === true ? '#D1FAE5' : '#FEE2E2',
                    color: singleScreen.ttsHindiAvailable === true ? '#065F46' : '#B91C1C',
                  }}
                >
                  {singleScreen.ttsHindiAvailable === true ? 'Available' : 'Not installed'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-secondary)' }}>English Voice:</span>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 600,
                    backgroundColor: singleScreen.ttsEnglishAvailable === true ? '#D1FAE5' : '#FEE2E2',
                    color: singleScreen.ttsEnglishAvailable === true ? '#065F46' : '#B91C1C',
                  }}
                >
                  {singleScreen.ttsEnglishAvailable === true ? 'Available' : 'Not installed'}
                </span>
              </div>
            </div>
          )}

          {/* ON/OFF Toggle */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dark)' }}>
                Auto-Speak Notice Announcements
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Automatically speaks doctor leave and off-hours notices periodically while active.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled(!enabled)}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                width: '44px',
                height: '24px',
                borderRadius: '999px',
                border: 'none',
                cursor: 'pointer',
                backgroundColor: enabled ? 'var(--primary)' : '#CBD5E1',
                transition: 'background-color 0.2s',
                flexShrink: 0,
                padding: 0,
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  width: '18px',
                  height: '18px',
                  borderRadius: '50%',
                  backgroundColor: '#FFFFFF',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                  transform: enabled ? 'translateX(23px)' : 'translateX(3px)',
                  transition: 'transform 0.2s',
                }}
              />
            </button>
          </div>

          {enabled && (
            <>
              {/* Repeat Interval */}
              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    marginBottom: '8px',
                  }}
                >
                  Repeat Interval (Minutes)
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
                  {[1, 3, 5, 10, 15].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setIntervalMinutes(mins)}
                      className={`btn btn-sm ${intervalMinutes === mins ? 'btn-primary' : 'btn-outline'}`}
                      style={{ width: '100%', padding: '7px 4px' }}
                    >
                      {mins} min
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Custom minutes:</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="form-input"
                    style={{ width: '80px', padding: '5px 8px', fontSize: '12px' }}
                  />
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>(Minimum 1 minute)</span>
                </div>
                <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '6px 0 0' }}>
                  Interval is counted from the completion of the previous speech. Speech never overlaps.
                </p>
              </div>

              {/* Language Selection */}
              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    marginBottom: '8px',
                  }}
                >
                  Spoken Language
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  {[
                    { key: 'hi', label: 'Hindi Only' },
                    { key: 'en', label: 'English Only' },
                    { key: 'both', label: 'Both (Hindi + En)' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setLanguage(opt.key as 'hi' | 'en' | 'both')}
                      className={`btn btn-sm ${language === opt.key ? 'btn-primary' : 'btn-outline'}`}
                      style={{ width: '100%' }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
              fontSize: '11px',
              color: 'var(--text-secondary)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div>• Runs 24/7 on each TV while notice status is active (on leave or off-hours).</div>
            <div>• Runs locally on the TV so it survives short network drops and restarts.</div>
            <div>• Suppressed automatically when TV is powered off, paused, or when doctor becomes available.</div>
          </div>

          {error && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#FEE2E2',
                border: '1px solid #FECACA',
                color: '#B91C1C',
                fontSize: '12px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#D1FAE5',
                border: '1px solid #A7F3D0',
                color: '#065F46',
                fontSize: '12px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span>{successMsg}</span>
            </div>
          )}

          {results && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: '8px',
                backgroundColor: '#fff',
                overflow: 'hidden',
                fontSize: '12px',
              }}
            >
              <div
                style={{
                  padding: '10px 12px',
                  backgroundColor: 'var(--bg-subtle)',
                  borderBottom: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  fontWeight: 600,
                }}
              >
                <span>Per-TV Update Results</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px' }}>
                  <span style={{ color: '#0E805E' }}>Applied: {results.summary.applied}</span>
                  <span style={{ color: '#D97706' }}>Pending (Offline): {results.summary.pendingOffline}</span>
                  {results.summary.failed > 0 && (
                    <span style={{ color: 'var(--danger)' }}>Failed: {results.summary.failed}</span>
                  )}
                </div>
              </div>
              <div style={{ maxHeight: '160px', overflowY: 'auto' }}>
                {results.results.map((it) => (
                  <div
                    key={it.screenId}
                    style={{
                      padding: '8px 12px',
                      borderBottom: '1px solid var(--border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <Tv size={13} color="var(--text-muted)" />
                      <span
                        style={{
                          fontWeight: 500,
                          color: 'var(--dark)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {it.screenName}
                      </span>
                    </div>
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: 600,
                        backgroundColor:
                          it.status === 'applied'
                            ? '#D1FAE5'
                            : it.status === 'pending-offline'
                            ? '#FEF3C7'
                            : '#FEE2E2',
                        color:
                          it.status === 'applied'
                            ? '#065F46'
                            : it.status === 'pending-offline'
                            ? '#92400E'
                            : '#B91C1C',
                      }}
                    >
                      {it.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button type="button" onClick={onClose} className="btn btn-outline btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={submitting || targetScreens.length === 0}
            className="btn btn-primary btn-sm"
            title={targetScreens.length === 0 ? 'No target TVs found' : 'Save auto-speak settings'}
          >
            {submitting ? 'Applying...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
};
