import React, { useState, useMemo } from 'react';
import {
  X,
  Volume2,
  VolumeX,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Tv,
  AlertCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { Screen } from '../types';

export interface BulkSoundModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  targetType: 'all' | 'department' | 'floor';
  targetId?: string;
  targetName?: string;
  screens?: Screen[];
  departmentIds?: string[];
  affectedScreensCount?: number;
  onlineCount?: number;
  offlineCount?: number;
  onSuccess?: () => void;
}

interface PerTvResult {
  screenId: string;
  screenName: string;
  status: 'applied' | 'pending-offline' | 'failed';
  message?: string;
}

export const BulkSoundModal: React.FC<BulkSoundModalProps> = ({
  isOpen,
  onClose,
  title,
  targetType,
  targetId,
  targetName,
  screens,
  departmentIds,
  affectedScreensCount,
  onlineCount,
  offlineCount,
  onSuccess,
}) => {
  const [volume, setVolume] = useState<number>(80);
  const [keepCurrentVolume, setKeepCurrentVolume] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{
    summary: { total: number; applied: number; pendingOffline: number; failed: number };
    items: PerTvResult[];
  } | null>(null);

  const displayTitle = useMemo(() => {
    if (title) return title;
    if (targetType === 'all') return 'All Hospital TVs Sound Control';
    if (targetType === 'department') return `${targetName || 'Department'} TVs Sound Control`;
    return `${targetName || 'Floor'} TVs Sound Control`;
  }, [title, targetType, targetName]);

  const targetScreens = useMemo(() => {
    if (!screens) return [];
    if (targetType === 'all') return screens;
    if (targetType === 'department') return screens.filter((s) => s.departmentId === targetId);
    if (targetType === 'floor' && departmentIds) {
      const allowedDeptIds = new Set(departmentIds);
      return screens.filter((s) => s.departmentId && allowedDeptIds.has(s.departmentId));
    }
    return screens;
  }, [screens, targetType, targetId, departmentIds]);

  const effectiveTotalCount = affectedScreensCount ?? (screens ? targetScreens.length : 0);
  const effectiveOnlineCount =
    onlineCount ?? (screens ? targetScreens.filter((s) => s.connectionStatus === 'online').length : 0);
  const effectiveOfflineCount =
    offlineCount ?? Math.max(0, effectiveTotalCount - effectiveOnlineCount);

  if (!isOpen) return null;

  const handleApply = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const payload = {
        volume: keepCurrentVolume ? null : volume,
        muted,
      };

      let url = '/screens/bulk/sound';
      if (targetType === 'department' && targetId) {
        url = `/departments/${targetId}/sound`;
      } else if (targetType === 'floor' && targetId) {
        url = `/floors/${targetId}/sound`;
      }

      const res = await api.post(url, payload);
      if (res.data?.success) {
        setResults({
          summary: res.data.summary,
          items: res.data.results || [],
        });
        if (onSuccess) onSuccess();
      } else {
        setError(res.data?.message || 'Failed to apply sound settings.');
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Failed to apply sound settings.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetAndClose = () => {
    setResults(null);
    setError(null);
    onClose();
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 1100 }} onClick={handleResetAndClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '540px',
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '24px',
        }}
      >
        {/* Modal Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                backgroundColor: 'var(--primary-subtle)',
                color: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Volume2 size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                {displayTitle}
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Remote Volume & Mute Control
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={handleResetAndClose}
            style={{ padding: '6px' }}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '12px 14px',
              backgroundColor: '#FEE2E2',
              color: '#B91C1C',
              borderRadius: '8px',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '16px',
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* Results Screen */}
        {results ? (
          <div>
            <div
              style={{
                padding: '16px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
                marginBottom: '18px',
                textAlign: 'center',
              }}
            >
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)', marginBottom: '8px' }}>
                Sound Settings Dispatched
              </h3>
              <div style={{ display: 'flex', justifyContent: 'center', gap: '20px', marginTop: '12px' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: 700, color: '#0E805E' }}>
                    {results.summary.applied}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                    Applied
                  </div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: 700, color: '#2563EB' }}>
                    {results.summary.pendingOffline}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                    Pending Offline
                  </div>
                </div>
                {results.summary.failed > 0 && (
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--danger)' }}>
                      {results.summary.failed}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--danger)', textTransform: 'uppercase' }}>
                      Failed
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Per-TV List */}
            <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)', marginBottom: '8px' }}>
              Per-TV Results ({results.items.length})
            </h4>
            <div
              style={{
                maxHeight: '220px',
                overflowY: 'auto',
                border: '1px solid var(--border)',
                borderRadius: '8px',
                marginBottom: '20px',
              }}
            >
              {results.items.map((item) => (
                <div
                  key={item.screenId}
                  style={{
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: '1px solid var(--border)',
                    fontSize: '13px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tv size={14} color="var(--text-secondary)" />
                    <span style={{ fontWeight: 500, color: 'var(--dark)' }}>{item.screenName}</span>
                  </div>
                  <div>
                    {item.status === 'applied' ? (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: '#D1FAE5',
                          color: '#065F46',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <CheckCircle2 size={12} /> Applied
                      </span>
                    ) : item.status === 'pending-offline' ? (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: '#DBEAFE',
                          color: '#1E40AF',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Clock size={12} /> Pending (Offline)
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: '#FEE2E2',
                          color: '#B91C1C',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                        title={item.message}
                      >
                        <AlertTriangle size={12} /> Failed
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleResetAndClose}
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          /* Form Screen */
          <div>
            {/* Scope / Affected Notice */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: '#EFF6FF',
                border: '1px solid #BFDBFE',
                color: '#1E40AF',
                fontSize: '13px',
                marginBottom: '18px',
                lineHeight: 1.5,
              }}
            >
              <strong>{effectiveTotalCount} TV{effectiveTotalCount === 1 ? '' : 's'}</strong> in your scope will be affected (<strong>{effectiveOnlineCount} Online</strong>, <strong>{effectiveOfflineCount} Offline</strong>).
              {effectiveOfflineCount > 0 && (
                <div style={{ fontSize: '12px', marginTop: '4px', color: '#3B82F6' }}>
                  Offline TVs will automatically apply this sound setting when they reconnect.
                </div>
              )}
            </div>

            {/* Volume Control */}
            <div style={{ marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)' }}>
                  Volume Level
                </label>
                <div style={{ fontSize: '14px', fontWeight: 700, color: keepCurrentVolume ? 'var(--text-muted)' : 'var(--primary)' }}>
                  {keepCurrentVolume ? 'Unchanged (Keep Current)' : `${volume}%`}
                </div>
              </div>

              <input
                type="range"
                min="0"
                max="100"
                step="1"
                disabled={keepCurrentVolume || submitting}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                style={{
                  width: '100%',
                  accentColor: 'var(--primary)',
                  cursor: keepCurrentVolume ? 'not-allowed' : 'pointer',
                  opacity: keepCurrentVolume ? 0.4 : 1,
                }}
              />

              <div style={{ marginTop: '8px' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={keepCurrentVolume}
                    onChange={(e) => setKeepCurrentVolume(e.target.checked)}
                    disabled={submitting}
                    style={{ accentColor: 'var(--primary)' }}
                  />
                  <span>Do not change volume level (keep current on each TV)</span>
                </label>
              </div>
            </div>

            {/* Mute Control */}
            <div style={{ marginBottom: '24px' }}>
              <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)', display: 'block', marginBottom: '8px' }}>
                Audio Output State
              </label>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setMuted(false)}
                  disabled={submitting}
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: `2px solid ${!muted ? 'var(--primary)' : 'var(--border)'}`,
                    backgroundColor: !muted ? 'var(--primary-subtle)' : '#FFFFFF',
                    color: !muted ? 'var(--primary)' : 'var(--text-secondary)',
                    fontWeight: 600,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <Volume2 size={16} />
                  <span>Unmuted (Sound ON)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMuted(true)}
                  disabled={submitting}
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: `2px solid ${muted ? 'var(--danger)' : 'var(--border)'}`,
                    backgroundColor: muted ? 'rgba(239, 68, 68, 0.1)' : '#FFFFFF',
                    color: muted ? 'var(--danger)' : 'var(--text-secondary)',
                    fontWeight: 600,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <VolumeX size={16} />
                  <span>Muted (Silent)</span>
                </button>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                Note: Campaign videos configured as &quot;video muted&quot; will remain silent at any TV volume.
              </p>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleResetAndClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
                disabled={submitting || effectiveTotalCount === 0}
              >
                {submitting ? 'Applying...' : `Apply to ${effectiveTotalCount} TV${effectiveTotalCount === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
