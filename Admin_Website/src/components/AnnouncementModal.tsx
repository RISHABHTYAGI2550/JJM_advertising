import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Megaphone,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Tv,
  Square,
  AlertCircle,
  VolumeX,
  Info,
} from 'lucide-react';
import { api } from '../services/api';
import { BulkDispatchApiResponse, BulkDispatchResult, Screen } from '../types';
import { getApiErrorMessage, parseBulkDispatchResult } from '../utils/dispatchResults';

export interface AnnouncementModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetType: 'single' | 'department' | 'floor' | 'all';
  targetId?: string;
  targetName?: string;
  screens?: Screen[];
  departmentIds?: string[];
  onSuccess?: () => void;
}

export const AnnouncementModal: React.FC<AnnouncementModalProps> = ({
  isOpen,
  onClose,
  targetType,
  targetId,
  targetName,
  screens = [],
  departmentIds,
  onSuccess,
}) => {
  const [language, setLanguage] = useState<'hi' | 'en' | 'both'>('both');
  const [textHindi, setTextHindi] = useState('');
  const [textEnglish, setTextEnglish] = useState('');
  const [repeatCount, setRepeatCount] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [results, setResults] = useState<BulkDispatchResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSuccessMsg(null);
      setResults(null);
    }
  }, [isOpen, targetType, targetId]);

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

  const onlineCount = useMemo(
    () => targetScreens.filter((s) => s.connectionStatus === 'online').length,
    [targetScreens]
  );
  const mutedScreens = useMemo(
    () => targetScreens.filter((s) => s.actualMuted === true),
    [targetScreens]
  );
  const missingHindiCount = useMemo(
    () => targetScreens.filter((s) => s.ttsHindiAvailable === false).length,
    [targetScreens]
  );
  const missingEnglishCount = useMemo(
    () => targetScreens.filter((s) => s.ttsEnglishAvailable === false).length,
    [targetScreens]
  );

  const singleScreen = targetType === 'single' && targetScreens.length === 1 ? targetScreens[0] : null;

  if (!isOpen) return null;

  const handleSpeak = async () => {
    setError(null);
    setSuccessMsg(null);
    setResults(null);

    if (targetScreens.length === 0) {
      setError('No target TV screens found for this selection');
      return;
    }

    const needsHi = language === 'hi' || language === 'both';
    const needsEn = language === 'en' || language === 'both';

    if (needsHi && !textHindi.trim()) {
      setError('Please enter the Hindi announcement text');
      return;
    }
    if (needsEn && !textEnglish.trim()) {
      setError('Please enter the English announcement text');
      return;
    }

    try {
      setSubmitting(true);
      const res = await api.post<BulkDispatchApiResponse>('/screens/announcements', {
        targetType,
        targetId,
        language,
        textHindi: needsHi ? textHindi.trim() : undefined,
        textEnglish: needsEn ? textEnglish.trim() : undefined,
        repeatCount,
      });

      if (res.data?.success) {
        const parsed = parseBulkDispatchResult(res.data);
        setResults(parsed);
        setSuccessMsg(
          res.data.message ||
            `Announcement dispatched (${parsed.summary.applied} online, ${parsed.summary.pendingOffline} offline${
              parsed.summary.failed > 0 ? `, ${parsed.summary.failed} failed` : ''
            })`
        );
        if (onSuccess) onSuccess();
      } else {
        setError(res.data?.message || 'Failed to dispatch announcement');
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to dispatch announcement'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStop = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      setStopping(true);
      const res = await api.post<BulkDispatchApiResponse>('/screens/bulk/stop-speech', {
        targetType,
        targetId,
      });
      if (res.data?.success) {
        const stoppedCount = typeof res.data.stoppedCount === 'number' ? res.data.stoppedCount : 0;
        setSuccessMsg(
          res.data.message ||
            (stoppedCount > 0
              ? `Stop speech sent to ${stoppedCount} online TV(s)`
              : 'No online target TVs were available to stop speech')
        );
        if (onSuccess) onSuccess();
      } else {
        setError(res.data?.message || 'Failed to stop speech');
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to stop speech'));
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 1100 }} onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '600px',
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
                backgroundColor: 'var(--primary-subtle)',
                color: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Megaphone size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                Make Remote Announcement
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Target:{' '}
                <strong style={{ color: 'var(--dark)' }}>
                  {targetName || (targetType === 'all' ? 'All Hospital TVs' : targetType)}
                </strong>{' '}
                ({targetScreens.length} TV{targetScreens.length !== 1 ? 's' : ''}, {onlineCount} online)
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
          {/* Zero TVs Info */}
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
                <strong>No target TVs found:</strong> There are currently 0 TV screens assigned to this selection.
                Assign or connect TVs before sending an announcement.
              </div>
            </div>
          )}

          {/* Muted Warning Banner */}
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
                  ? `TV "${mutedScreens[0].name}" is currently muted. It will speak silently unless unmuted.`
                  : `${mutedScreens.length} target TVs are currently muted. They will speak silently unless unmuted.`}
              </div>
            </div>
          )}

          {/* Voice Availability Info */}
          {singleScreen ? (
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
          ) : (
            (missingHindiCount > 0 || missingEnglishCount > 0) && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                }}
              >
                <AlertCircle size={16} color="#D97706" style={{ flexShrink: 0, marginTop: '1px' }} />
                <div>
                  {missingHindiCount > 0 && <span>Hindi voice not installed on {missingHindiCount} TV(s). </span>}
                  {missingEnglishCount > 0 && <span>English voice not installed on {missingEnglishCount} TV(s). </span>}
                  <span>Speech will fail explicitly on TVs missing the selected language voice.</span>
                </div>
              </div>
            )
          )}

          {/* Language Selector */}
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
              Announcement Language
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
              {[
                { key: 'hi', label: 'Hindi Only' },
                { key: 'en', label: 'English Only' },
                { key: 'both', label: 'Both (Hindi + English)' },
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
            <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '6px 0 0' }}>
              {language === 'both'
                ? 'Plays Hindi first, followed by English. Typed text is never auto-translated.'
                : `Plays announcement in ${language === 'hi' ? 'Hindi (hi-IN)' : 'English (en-IN)'}.`}
            </p>
          </div>

          {/* Hindi Message */}
          {(language === 'hi' || language === 'both') && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label
                  style={{
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--dark)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: '#F59E0B',
                      display: 'inline-block',
                    }}
                  />
                  Hindi Message
                </label>
                <span
                  style={{
                    fontSize: '11px',
                    color: textHindi.length > 450 ? '#D97706' : 'var(--text-muted)',
                  }}
                >
                  {textHindi.length}/500
                </span>
              </div>
              <textarea
                className="form-textarea"
                value={textHindi}
                onChange={(e) => setTextHindi(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="उदा: टोकन नंबर 25, रूम नंबर 3 में आएं।"
                style={{ width: '100%' }}
              />
            </div>
          )}

          {/* English Message */}
          {(language === 'en' || language === 'both') && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label
                  style={{
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--dark)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: '#3B82F6',
                      display: 'inline-block',
                    }}
                  />
                  English Message
                </label>
                <span
                  style={{
                    fontSize: '11px',
                    color: textEnglish.length > 450 ? '#D97706' : 'var(--text-muted)',
                  }}
                >
                  {textEnglish.length}/500
                </span>
              </div>
              <textarea
                className="form-textarea"
                value={textEnglish}
                onChange={(e) => setTextEnglish(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="Example: Token number 25, please proceed to room number 3."
                style={{ width: '100%' }}
              />
            </div>
          )}

          {/* Repeat Count */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '12px 14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dark)' }}>Repeat Count</div>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                How many times each announcement should be spoken
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {[1, 2, 3, 5].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setRepeatCount(cnt)}
                  className={`btn btn-sm ${repeatCount === cnt ? 'btn-primary' : 'btn-outline'}`}
                  style={{ minWidth: '40px', padding: '5px 8px' }}
                >
                  {cnt}x
                </button>
              ))}
            </div>
          </div>

          <p
            style={{
              fontSize: '11px',
              color: 'var(--text-secondary)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              margin: 0,
            }}
          >
            <Clock size={14} style={{ flexShrink: 0 }} />
            <span>
              Live delivery only: Offline TVs will automatically expire after 60 seconds. Ad & queue audio will duck
              during speech.
            </span>
          </p>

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
              {results.warning && (
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: '#FEF3C7',
                    borderBottom: '1px solid #FDE68A',
                    color: '#92400E',
                    fontSize: '11px',
                  }}
                >
                  {results.warning}
                </div>
              )}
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
                <span>Delivery Results</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px' }}>
                  <span style={{ color: '#0E805E' }}>Applied: {results.summary.applied}</span>
                  <span style={{ color: '#D97706' }}>Pending (Offline): {results.summary.pendingOffline}</span>
                  {results.summary.failed > 0 && (
                    <span style={{ color: 'var(--danger)' }}>Failed: {results.summary.failed}</span>
                  )}
                </div>
              </div>
              <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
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
                      {it.voiceWarning && (
                        <span style={{ fontSize: '10px', color: '#B45309' }}>({it.voiceWarning})</span>
                      )}
                    </div>
                    <span
                      title={it.message}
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
                      {it.status === 'applied'
                        ? 'Applied'
                        : it.status === 'pending-offline'
                        ? 'Pending (Offline)'
                        : `Failed: ${it.message || 'Error'}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="modal-footer"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}
        >
          <button
            type="button"
            onClick={handleStop}
            disabled={stopping || targetScreens.length === 0}
            className="btn btn-outline btn-sm"
            style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
            title={targetScreens.length === 0 ? 'No target TVs found' : 'Stop active speech'}
          >
            <Square size={13} fill="currentColor" />
            <span>{stopping ? 'Stopping...' : 'Stop Speech'}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button type="button" onClick={onClose} className="btn btn-outline btn-sm">
              Close
            </button>
            <button
              type="button"
              onClick={handleSpeak}
              disabled={submitting || targetScreens.length === 0}
              className="btn btn-primary btn-sm"
              title={targetScreens.length === 0 ? 'No target TVs found' : 'Speak announcement'}
            >
              <Megaphone size={14} />
              <span>{submitting ? 'Broadcasting...' : 'Speak Announcement'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
