import React, { useState } from 'react';
import { Plus, Megaphone, Menu, KeyRound, Eye, EyeOff, LogOut, X, Shield, User } from 'lucide-react';
import { AuthUser } from '../types';
import { Can, usePermissions } from '../context/PermissionContext';
import { api } from '../services/api';
import { ErrorBoundary } from './ErrorBoundary';

interface HeaderProps {
  title: string;
  subtitle?: string;
  onlineScreensCount?: number;
  totalScreensCount?: number;
  currentUser: AuthUser | null;
  onOpenPairModal: () => void;
  onOpenGlobalAdModal: () => void;
  onLogout?: () => void;
  onToggleMobileMenu?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  subtitle,
  onlineScreensCount = 0,
  totalScreensCount = 0,
  onOpenPairModal,
  onOpenGlobalAdModal,
  onToggleMobileMenu,
}) => {
  const { user, can, logout } = usePermissions();
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confPwd, setConfPwd] = useState('');
  const [showCur, setShowCur] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConf, setShowConf] = useState(false);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canSeeScreensCount = can('header.tvStatusBadge') && (can('screens.view') || totalScreensCount > 0);
  const isSuperRole = can('users.manage');

  const handleOwnPwdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd.trim().length < 8) {
      setPwdMsg({ type: 'error', text: 'New password must be at least 8 characters long.' });
      return;
    }
    if (newPwd.trim() !== confPwd.trim()) {
      setPwdMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setPwdSaving(true);
    try {
      const res = await api.post('/auth/change-password', {
        currentPassword: curPwd.trim(),
        newPassword: newPwd.trim(),
      });
      if (res.data?.success) {
        setCurPwd('');
        setNewPwd('');
        setConfPwd('');
        setPwdMsg({ type: 'success', text: res.data.message || 'Password updated successfully.' });
      } else {
        setPwdMsg({ type: 'error', text: res.data?.message || 'Failed to update password.' });
      }
    } catch (err: any) {
      setPwdMsg({ type: 'error', text: err?.response?.data?.message || 'Failed to update password.' });
    } finally {
      setPwdSaving(false);
    }
  };

  return (
    <>
      <header
        style={{
          height: 'var(--header-height)',
          borderBottom: '1px solid var(--border)',
          backgroundColor: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 28px',
          position: 'sticky',
          top: 0,
          zIndex: 500,
          gap: '16px',
        }}
      >
        {/* Left: Page Title & Subtitle */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              className="mobile-menu-btn"
              style={{
                display: 'none',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '6px',
                color: 'var(--text-main)',
              }}
            >
              <Menu size={22} />
            </button>
          )}
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                fontSize: '18px',
                fontWeight: 700,
                color: 'var(--dark)',
                lineHeight: 1.2,
                letterSpacing: '-0.01em',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {title}
            </h2>
            {subtitle && (
              <p
                style={{
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  marginTop: '2px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Right: Live TV Status, Action Controls & Signed-In Identity */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
          {canSeeScreensCount && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '5px 10px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--bg-main)',
                border: '1px solid var(--border)',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-main)',
              }}
              title="Active screen telemetry across your accessible TVs"
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: onlineScreensCount > 0 ? 'var(--success)' : 'var(--warning)',
                  display: 'inline-block',
                }}
              />
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Live System:
              </span>
              <span style={{ color: 'var(--dark)', fontWeight: 700 }}>
                {onlineScreensCount} / {totalScreensCount} TVs Online
              </span>
            </div>
          )}

          <Can I="header.broadcastAll">
            <button
              className="btn btn-secondary btn-sm"
              onClick={onOpenGlobalAdModal}
              title="Broadcast content immediately across all hospital screens"
            >
              <Megaphone size={14} />
              <span className="desktop-only">Broadcast to All TVs</span>
            </button>
          </Can>

          <Can I="header.pairNew">
            <button
              className="btn btn-primary btn-sm"
              onClick={onOpenPairModal}
              title="Pair a new TV display with a 6-digit code"
            >
              <Plus size={15} />
              <span>Pair New TV</span>
            </button>
          </Can>

          {/* Signed-in User Identity, Role, Change My Password, Logout */}
          {user && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                paddingLeft: '8px',
                borderLeft: '1px solid var(--border)',
              }}
            >
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                  fontSize: '12px',
                }}
              >
                {isSuperRole ? <Shield size={13} color="var(--primary)" /> : <User size={13} color="var(--primary)" />}
                <span style={{ fontWeight: 700, color: 'var(--dark)' }}>{user.name}</span>
                <span className="badge badge-purple" style={{ fontSize: '10px', padding: '1px 6px' }}>
                  {isSuperRole ? 'Super Admin' : 'Sub-User'}
                </span>
              </div>

              <Can I="user.changeOwnPassword">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setPwdMsg(null);
                    setShowPwdModal(true);
                  }}
                  title="Change my password"
                >
                  <KeyRound size={13} />
                  <span className="desktop-only">Change my password</span>
                </button>
              </Can>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={logout}
                title="Logout"
                style={{ color: 'var(--text-secondary)', padding: '6px' }}
              >
                <LogOut size={15} />
              </button>
            </div>
          )}
        </div>
      </header>

      <ErrorBoundary
        isModal
        resetKey={`change-pwd-${String(showPwdModal)}`}
        scopeLabel="Change Password"
        onClose={() => setShowPwdModal(false)}
      >
      {showPwdModal && (
        <div className="modal-overlay" onClick={() => setShowPwdModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)' }}>Change My Password</h3>
              <button className="btn-ghost" onClick={() => setShowPwdModal(false)} style={{ padding: '4px' }}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleOwnPwdSubmit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Current Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showCur ? 'text' : 'password'}
                      className="form-input"
                      style={{ paddingRight: '36px' }}
                      value={curPwd}
                      onChange={(e) => setCurPwd(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowCur((v) => !v)}
                      aria-label={showCur ? 'Hide current password' : 'Show current password'}
                      style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                    >
                      {showCur ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">New Password (min 8 chars)</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showNew ? 'text' : 'password'}
                      className="form-input"
                      style={{ paddingRight: '36px' }}
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowNew((v) => !v)}
                      aria-label={showNew ? 'Hide new password' : 'Show new password'}
                      style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                    >
                      {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Confirm New Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showConf ? 'text' : 'password'}
                      className="form-input"
                      style={{ paddingRight: '36px' }}
                      value={confPwd}
                      onChange={(e) => setConfPwd(e.target.value)}
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowConf((v) => !v)}
                      aria-label={showConf ? 'Hide confirm password' : 'Show confirm password'}
                      style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                    >
                      {showConf ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                {pwdMsg && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: pwdMsg.type === 'success' ? 'var(--success-subtle)' : 'var(--danger-subtle)',
                      color: pwdMsg.type === 'success' ? '#0E805E' : 'var(--danger)',
                      fontSize: '12px',
                    }}
                  >
                    {pwdMsg.text}
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowPwdModal(false)}>
                  Close
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={pwdSaving}>
                  {pwdSaving ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </ErrorBoundary>
    </>
  );
};
