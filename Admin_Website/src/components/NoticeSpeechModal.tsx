import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  VolumeX,
  RotateCcw,
  Save,
  Megaphone,
  Square,
  AlertTriangle,
  CheckCircle2,
  Tv,
  FileText,
  Info,
} from 'lucide-react';
import { api } from '../services/api';
import {
  BulkDispatchApiResponse,
  BulkDispatchResult,
  DepartmentNoticeSpeechResponse,
  Screen,
} from '../types';
import {
  getApiErrorMessage,
  parseBulkDispatchResult,
  parseNoticeSpeechResponse,
} from '../utils/dispatchResults';

export interface NoticeSpeechModalProps {
  isOpen: boolean;
  onClose: () => void;
  departmentId: string;
  departmentName: string;
  screens?: Screen[];
  onSuccess?: () => void;
}

export const NoticeSpeechModal: React.FC<NoticeSpeechModalProps> = ({
  isOpen,
  onClose,
  departmentId,
  departmentName,
  screens = [],
  onSuccess,
}) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [data, setData] = useState<DepartmentNoticeSpeechResponse | null>(null);
  const [textHindi, setTextHindi] = useState<string>('');
  const [textEnglish, setTextEnglish] = useState<string>('');
  const [language, setLanguage] = useState<'hi' | 'en' | 'both'>('both');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [savingCustom, setSavingCustom] = useState<boolean>(false);
  const [stopping, setStopping] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [results, setResults] = useState<BulkDispatchResult | null>(null);

  const deptScreens = useMemo(
    () => screens.filter((s) => s.departmentId === departmentId),
    [screens, departmentId]
  );
  const mutedScreens = useMemo(
    () => deptScreens.filter((s) => s.actualMuted === true),
    [deptScreens]
  );
  const onlineCount = useMemo(
    () => deptScreens.filter((s) => s.connectionStatus === 'online').length,
    [deptScreens]
  );

  const fetchSpeechData = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.get<DepartmentNoticeSpeechResponse>(
        `/departments/${departmentId}/notice-speech`
      );
      if (res.data?.success) {
        const parsed = parseNoticeSpeechResponse(res.data);
        setData(parsed);
        setTextHindi(parsed.speechTextHindi);
        setTextEnglish(parsed.speechTextEnglish);
      } else {
        setError(res.data?.message || 'Failed to load notice speech');
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to load notice speech'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && departmentId) {
      fetchSpeechData();
      setResults(null);
      setSuccessMsg(null);
    }
  }, [isOpen, departmentId]);

  if (!isOpen) return null;

  const handleResetToAuto = () => {
    if (!data) return;
    setError(null);
    setTextHindi(data.autoSpeechTextHindi || '');
    setTextEnglish(data.autoSpeechTextEnglish || '');
    setSuccessMsg('Reset to auto-generated text. Click "Save as Notice Speech" or "Speak Now" to apply.');
  };

  const handleSaveText = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      setSavingCustom(true);
      const isAuto =
        textHindi.trim() === (data?.autoSpeechTextHindi || '').trim() &&
        textEnglish.trim() === (data?.autoSpeechTextEnglish || '').trim();

      const res = await api.post<{ success?: boolean; message?: string }>(
        `/departments/${departmentId}/notice-speech`,
        isAuto
          ? { resetToAuto: true }
          : {
              resetToAuto: false,
              textHindi: textHindi.trim(),
              textEnglish: textEnglish.trim(),
            }
      );
      if (res.data?.success) {
        setSuccessMsg(
          isAuto ? 'Reset to automatic notice speech.' : 'Custom notice speech saved for department.'
        );
        await fetchSpeechData();
        if (onSuccess) onSuccess();
      } else {
        setError(res.data?.message || 'Failed to save notice speech');
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to save notice speech'));
    } finally {
      setSavingCustom(false);
    }
  };

  const handleSpeakNow = async () => {
    setError(null);
    setSuccessMsg(null);
    setResults(null);

    if (deptScreens.length === 0) {
      setError('No TV screens are assigned to this department');
      return;
    }

    const needsHi = language === 'hi' || language === 'both';
    const needsEn = language === 'en' || language === 'both';

    if (needsHi && !textHindi.trim()) {
      setError('Hindi notice speech text is empty');
      return;
    }
    if (needsEn && !textEnglish.trim()) {
      setError('English notice speech text is empty');
      return;
    }

    try {
      setSubmitting(true);
      const res = await api.post<BulkDispatchApiResponse>(
        `/departments/${departmentId}/speak-notice`,
        {
          language,
          textHindi: needsHi ? textHindi.trim() : undefined,
          textEnglish: needsEn ? textEnglish.trim() : undefined,
        }
      );

      if (res.data?.success) {
        const parsed = parseBulkDispatchResult(res.data);
        setResults(parsed);
        setSuccessMsg(
          res.data.message ||
            `Notice speech sent (${parsed.summary.applied} online, ${parsed.summary.pendingOffline} offline${
              parsed.summary.failed > 0 ? `, ${parsed.summary.failed} failed` : ''
            })`
        );
        if (onSuccess) onSuccess();
      } else {
        setError(res.data?.message || 'Failed to broadcast notice speech');
      }
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Failed to broadcast notice speech'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStopSpeech = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      setStopping(true);
      const res = await api.post<BulkDispatchApiResponse>(
        `/departments/${departmentId}/stop-notice`
      );
      if (res.data?.success) {
        const stoppedCount = typeof res.data.stoppedCount === 'number' ? res.data.stoppedCount : 0;
        setSuccessMsg(
          res.data.message ||
            (stoppedCount > 0
              ? `Stop speech sent to ${stoppedCount} online TV(s)`
              : 'No online department TVs were available to stop speech')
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

  const getStatusBadgeStyle = (status: string): React.CSSProperties => {
    if (status === 'ON_LEAVE') {
      return { backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' };
    }
    if (status === 'OFF_HOURS') {
      return { backgroundColor: '#DBEAFE', color: '#1E40AF', border: '1px solid #BFDBFE' };
    }
    return { backgroundColor: '#D1FAE5', color: '#065F46', border: '1px solid #A7F3D0' };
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
                backgroundColor: '#D1FAE5',
                color: '#0E805E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <FileText size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                Doctor Notice Speech Preview & Edit
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Department: <strong style={{ color: 'var(--dark)' }}>{departmentName}</strong> ({deptScreens.length} TV
                {deptScreens.length !== 1 ? 's' : ''}, {onlineCount} online)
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
          {loading && !data && (
            <div
              style={{
                padding: '14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                fontSize: '13px',
                color: 'var(--text-secondary)',
              }}
            >
              Loading generated doctor notice speech...
            </div>
          )}

          {/* Zero TVs warning */}
          {deptScreens.length === 0 && (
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
                <strong>No TV screens assigned:</strong> You can preview, edit, and save custom spoken notice text
                now. Assign at least one TV to this department to broadcast speech immediately.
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
                  ? `TV "${mutedScreens[0].name}" is muted.`
                  : `${mutedScreens.length} TVs in this department are muted.`}{' '}
                Speech will be silent unless unmuted.
              </div>
            </div>
          )}

          {/* Current Doctor Status */}
          {data && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '10px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                fontSize: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Current Notice Status:</span>
                <span
                  style={{
                    ...getStatusBadgeStyle(data.status),
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontWeight: 600,
                    fontSize: '11px',
                  }}
                >
                  {data.status === 'ON_LEAVE'
                    ? 'On Leave'
                    : data.status === 'OFF_HOURS'
                    ? 'Off-Hours (Time-out)'
                    : 'Doctor Available'}
                </span>
              </div>
              {data.isCustom && (
                <span
                  style={{
                    backgroundColor: 'var(--primary-subtle)',
                    color: 'var(--primary)',
                    border: '1px solid rgba(107, 58, 138, 0.25)',
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontWeight: 600,
                    fontSize: '11px',
                  }}
                >
                  Custom Text Active
                </span>
              )}
            </div>
          )}

          {/* Speech Language */}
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
              Speech Language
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

          {/* Hindi Text */}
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
                Hindi Spoken Notice
              </label>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{textHindi.length} chars</span>
            </div>
            <textarea
              className="form-textarea"
              value={textHindi}
              onChange={(e) => setTextHindi(e.target.value)}
              rows={3}
              style={{ width: '100%' }}
            />
          </div>

          {/* English Text */}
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
                English Spoken Notice
              </label>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{textEnglish.length} chars</span>
            </div>
            <textarea
              className="form-textarea"
              value={textEnglish}
              onChange={(e) => setTextEnglish(e.target.value)}
              rows={3}
              style={{ width: '100%' }}
            />
          </div>

          {/* Reset & Save Controls */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
              padding: '12px 14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <button
              type="button"
              onClick={handleResetToAuto}
              disabled={loading || !data}
              className="btn btn-outline btn-sm"
            >
              <RotateCcw size={14} />
              <span>Reset to Auto Text</span>
            </button>
            <button
              type="button"
              onClick={handleSaveText}
              disabled={savingCustom || loading}
              className="btn btn-secondary btn-sm"
            >
              <Save size={14} />
              <span>{savingCustom ? 'Saving...' : 'Save as Notice Speech'}</span>
            </button>
          </div>

          <p style={{ fontSize: '11px', color: 'var(--text-secondary)', margin: 0 }}>
            Note: Saved edits apply to this department's current notice and automatically reset when doctor schedule
            or leave dates change.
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
                <span>Speech Delivery Results</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px' }}>
                  <span style={{ color: '#0E805E' }}>Applied: {results.summary.applied}</span>
                  <span style={{ color: '#D97706' }}>Pending (Offline): {results.summary.pendingOffline}</span>
                  {results.summary.failed > 0 && (
                    <span style={{ color: 'var(--danger)' }}>Failed: {results.summary.failed}</span>
                  )}
                </div>
              </div>
              <div style={{ maxHeight: '150px', overflowY: 'auto' }}>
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
            onClick={handleStopSpeech}
            disabled={stopping || deptScreens.length === 0}
            className="btn btn-outline btn-sm"
            style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
            title={deptScreens.length === 0 ? 'Assign at least one TV first' : 'Stop speech on department TVs'}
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
              onClick={handleSpeakNow}
              disabled={submitting || loading || deptScreens.length === 0}
              className="btn btn-primary btn-sm"
              title={deptScreens.length === 0 ? 'Assign at least one TV first' : 'Speak notice on department TVs'}
            >
              <Megaphone size={14} />
              <span>{submitting ? 'Broadcasting...' : 'Speak Now'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
