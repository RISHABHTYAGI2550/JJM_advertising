import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
  Campaign,
  Department,
  MediaItem,
  PermissionRegistryEntry,
  PermissionTemplateEntry,
  Playlist,
  Screen,
  SubUser,
  UserPermissions,
} from '../types';
import { UsersEditorTabId } from '../utils/adminRoutes';
import { createDefaultDenyPermissions, getScopeMode, normalizePermissions } from '../utils/permissions';
import { PermissionStudio } from '../components/PermissionStudio';

interface UsersPageProps {
  selectedUserId: string | null;
  editorTab: UsersEditorTabId;
  onNavigateUsers: (userId: string | null, tab?: UsersEditorTabId) => void;
  onDirtyChange: (dirty: boolean) => void;
  registry: PermissionRegistryEntry[];
  templates: PermissionTemplateEntry[];
  departments: Department[];
  screens: Screen[];
  media: MediaItem[];
  playlists: Playlist[];
  campaigns: Campaign[];
}

function generateStrongPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  const chars: string[] = [
    upper[arr[0] % upper.length],
    lower[arr[1] % lower.length],
    digits[arr[2] % digits.length],
    symbols[arr[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[arr[i] % all.length]);
  }
  return chars.sort(() => 0.5 - Math.random()).join('');
}

function countEnabledEntries(
  perms: UserPermissions,
  registry: PermissionRegistryEntry[]
): { pages: number; actions: number; hospitalWide: number } {
  let pages = 0;
  let actions = 0;
  let hospitalWide = 0;

  if (registry.length > 0) {
    for (const r of registry) {
      const parts = r.key.split('.');
      let cur: any = perms;
      for (const p of parts) {
        cur = cur?.[p];
      }
      if (cur === true) {
        if (r.kind === 'tab') pages++;
        else if (r.kind === 'action') {
          actions++;
          if (r.hospitalWide) hospitalWide++;
        }
      }
    }
  } else {
    pages = Object.values(perms.tabs || {}).filter(Boolean).length;
  }
  return { pages, actions, hospitalWide };
}

function formatAccessSummary(u: SubUser, registry: PermissionRegistryEntry[]): string {
  const p = normalizePermissions(u.permissions);
  const counts = countEnabledEntries(p, registry);
  const deptMode = getScopeMode(p.scopes.departments);
  const deptSummary =
    deptMode === 'all'
      ? 'All depts'
      : deptMode === 'selected'
      ? `${p.scopes.departments.ids.length} dept(s)`
      : 'No depts';
  return `${counts.pages} page(s) • ${counts.actions} action(s) • ${counts.hospitalWide} HW • ${deptSummary}`;
}

export const UsersPage: React.FC<UsersPageProps> = ({
  selectedUserId,
  editorTab,
  onNavigateUsers,
  onDirtyChange,
  registry: propRegistry,
  templates: propTemplates,
  departments,
  screens,
  media,
  playlists,
  campaigns,
}) => {
  const [users, setUsers] = useState<SubUser[]>([]);
  const [registry, setRegistry] = useState<PermissionRegistryEntry[]>(propRegistry);
  const [templates, setTemplates] = useState<PermissionTemplateEntry[]>(propTemplates);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // List search & status filter
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled' | 'locked'>('all');

  // One-time password confirmation modal (React memory only — NEVER stored in URL/localStorage/logs)
  const [oneTimeDialog, setOneTimeDialog] = useState<{
    name: string;
    email: string;
    password: string;
    kind: 'created' | 'reset';
  } | null>(null);
  const [copiedOneTime, setCopiedOneTime] = useState(false);

  // Add / Edit User modal state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingDetailsUser, setEditingDetailsUser] = useState<SubUser | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirmPassword, setFormConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [copiedFormPwd, setCopiedFormPwd] = useState(false);
  const [formCanChangeOwnPwd, setFormCanChangeOwnPwd] = useState(false);
  const [formActive, setFormActive] = useState(true);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reset Password modal
  const [resetTarget, setResetTarget] = useState<SubUser | null>(null);
  const [resetPwd, setResetPwd] = useState('');
  const [resetConfirmPwd, setResetConfirmPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [showResetConfirmPwd, setShowResetConfirmPwd] = useState(false);
  const [copiedResetPwd, setCopiedResetPwd] = useState(false);
  const [resetSaving, setResetSaving] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Delete Confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<SubUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (propRegistry.length > 0) setRegistry(propRegistry);
  }, [propRegistry]);

  useEffect(() => {
    if (propTemplates.length > 0) setTemplates(propTemplates);
  }, [propTemplates]);

  const fetchUsersAndRegistry = async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, regRes] = await Promise.all([
        api.get('/users'),
        registry.length === 0 ? api.get('/auth/permissions-registry').catch(() => null) : Promise.resolve(null),
      ]);
      setUsers(Array.isArray(usersRes.data?.users) ? usersRes.data.users : []);
      if (regRes?.data?.success) {
        if (Array.isArray(regRes.data.registry)) setRegistry(regRes.data.registry);
        if (Array.isArray(regRes.data.templates)) setTemplates(regRes.data.templates);
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load user accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsersAndRegistry();
  }, []);

  const copyToClipboard = async (text: string, onDone: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
      setTimeout(() => onDone(false), 2000);
    } catch {}
  };

  const openAddUser = () => {
    setEditingDetailsUser(null);
    setFormName('');
    setFormEmail('');
    setFormPassword('');
    setFormConfirmPassword('');
    setShowPwd(false);
    setShowConfirmPwd(false);
    setCopiedFormPwd(false);
    setFormCanChangeOwnPwd(false); // Default OFF
    setFormActive(true);
    setFormError(null);
    setUserModalOpen(true);
  };

  const openEditDetails = (u: SubUser) => {
    setEditingDetailsUser(u);
    setFormName(u.name);
    setFormEmail(u.email);
    setFormPassword('');
    setFormConfirmPassword('');
    setFormCanChangeOwnPwd(u.canChangeOwnPassword);
    setFormActive(u.isActive);
    setFormError(null);
    setUserModalOpen(true);
  };

  const handleSaveUserForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formName.trim() || !formEmail.trim()) {
      setFormError('Name and email are required.');
      return;
    }

    if (!editingDetailsUser) {
      if (formPassword.trim().length < 8) {
        setFormError('Password must be at least 8 characters long.');
        return;
      }
      if (formPassword.trim() !== formConfirmPassword.trim()) {
        setFormError('Password and Confirm Password do not match.');
        return;
      }
    }

    setFormSaving(true);
    try {
      if (editingDetailsUser) {
        await api.patch(`/users/${editingDetailsUser.id}`, {
          name: formName.trim(),
          email: formEmail.trim(),
          isActive: formActive,
          canChangeOwnPassword: formCanChangeOwnPwd,
        });
        setStatusMsg(`Updated details for ${formName.trim()}.`);
        setUserModalOpen(false);
        await fetchUsersAndRegistry();
      } else {
        const plainPassword = formPassword.trim();
        const res = await api.post('/users', {
          name: formName.trim(),
          email: formEmail.trim(),
          password: plainPassword,
          isActive: formActive,
          canChangeOwnPassword: formCanChangeOwnPwd,
          permissions: createDefaultDenyPermissions(),
        });
        const createdName = formName.trim();
        const createdEmail = formEmail.trim();
        setUserModalOpen(false);
        setFormPassword('');
        setFormConfirmPassword('');
        setOneTimeDialog({
          name: createdName,
          email: createdEmail,
          password: plainPassword,
          kind: 'created',
        });
        setCopiedOneTime(false);
        await fetchUsersAndRegistry();
        if (res.data?.user?.id) {
          setStatusMsg(`Created account for ${createdName}. Open Permissions to assign access.`);
        }
      }
    } catch (err: any) {
      setFormError(err?.response?.data?.message || 'Failed to save user.');
    } finally {
      setFormSaving(false);
    }
  };

  const openResetModal = (u: SubUser) => {
    setResetTarget(u);
    setResetPwd('');
    setResetConfirmPwd('');
    setShowResetPwd(false);
    setShowResetConfirmPwd(false);
    setCopiedResetPwd(false);
    setResetError(null);
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);

    if (resetPwd.trim().length < 8) {
      setResetError('New password must be at least 8 characters long.');
      return;
    }
    if (resetPwd.trim() !== resetConfirmPwd.trim()) {
      setResetError('Password and Confirm Password do not match.');
      return;
    }

    setResetSaving(true);
    try {
      const plainPassword = resetPwd.trim();
      await api.post(`/users/${resetTarget.id}/reset-password`, { password: plainPassword });
      setOneTimeDialog({
        name: resetTarget.name,
        email: resetTarget.email,
        password: plainPassword,
        kind: 'reset',
      });
      setCopiedOneTime(false);
      setResetTarget(null);
      setResetPwd('');
      setResetConfirmPwd('');
      await fetchUsersAndRegistry();
    } catch (err: any) {
      setResetError(err?.response?.data?.message || 'Failed to reset password.');
    } finally {
      setResetSaving(false);
    }
  };

  const handleToggleActive = async (u: SubUser) => {
    try {
      await api.patch(`/users/${u.id}`, { isActive: !u.isActive });
      setStatusMsg(`${u.name} has been ${!u.isActive ? 'enabled' : 'disabled'}.`);
      await fetchUsersAndRegistry();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to toggle user status.');
    }
  };

  const handleUnlock = async (u: SubUser) => {
    try {
      await api.post(`/users/${u.id}/unlock`, {});
      setStatusMsg(`Unlocked login attempts for ${u.email}.`);
      await fetchUsersAndRegistry();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to unlock user.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/users/${deleteTarget.id}`);
      setStatusMsg(`Deleted user ${deleteTarget.email}.`);
      if (oneTimeDialog?.email.toLowerCase() === deleteTarget.email.toLowerCase()) {
        setOneTimeDialog(null);
      }
      setDeleteTarget(null);
      await fetchUsersAndRegistry();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete user.');
    } finally {
      setDeleting(false);
    }
  };

  const nowMs = Date.now();
  const filteredUsers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return users.filter((u) => {
      const isLocked = Boolean(u.lockedUntil && u.lockedUntil > nowMs);
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'disabled' && u.isActive) return false;
      if (statusFilter === 'locked' && !isLocked) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [users, searchQuery, statusFilter, nowMs]);

  const activeEditorUser = useMemo(
    () => (selectedUserId ? users.find((u) => u.id === selectedUserId) || null : null),
    [users, selectedUserId]
  );

  // Full-Page Permission Editor route: /users/:userId/:editorTab
  if (selectedUserId) {
    if (loading && !activeEditorUser) {
      return (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '14px' }}>
          Loading user permission studio...
        </div>
      );
    }
    if (!activeEditorUser) {
      return (
        <div style={{ padding: '40px' }}>
          <div className="card" style={{ padding: '28px', maxWidth: '480px', margin: '0 auto', textAlign: 'center' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>User Not Found</h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '6px', marginBottom: '16px' }}>
              The requested user account does not exist or may have been deleted.
            </p>
            <button className="btn btn-primary btn-sm" onClick={() => onNavigateUsers(null)}>
              Back to Users
            </button>
          </div>
        </div>
      );
    }

    return (
      <PermissionStudio
        users={users}
        activeUser={activeEditorUser}
        editorTab={editorTab}
        registry={registry}
        templates={templates}
        departments={departments}
        screens={screens}
        media={media}
        playlists={playlists}
        campaigns={campaigns}
        onBackToList={() => onNavigateUsers(null)}
        onSelectUserTab={(uid, tab) => onNavigateUsers(uid, tab)}
        onSelectEditorTab={(tab) => onNavigateUsers(activeEditorUser.id, tab)}
        onUserUpdated={(updatedUser) => {
          setUsers((prev) => prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)));
        }}
        onDirtyChange={onDirtyChange}
      />
    );
  }

  // Main User List Route: /users
  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Page Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>Users &amp; Permissions</h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Create sub-user accounts and configure granular permissions. Only the Super Admin can view or manage this page.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn btn-outline btn-sm" onClick={fetchUsersAndRegistry} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>
          <button className="btn btn-primary btn-sm" onClick={openAddUser}>
            <UserPlus size={14} />
            <span>Add User</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--success-subtle)',
            border: '1px solid #C4F0E1',
            color: '#0E805E',
            fontSize: '13px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{statusMsg}</span>
          <button className="btn-ghost" onClick={() => setStatusMsg(null)} style={{ padding: '2px' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {error && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--danger-subtle)',
            border: '1px solid #F8C8CB',
            color: 'var(--danger)',
            fontSize: '13px',
          }}
        >
          {error}
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="card" style={{ padding: '12px 16px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: '380px' }}>
          <Search size={14} style={{ position: 'absolute', left: '10px', top: '11px', color: 'var(--text-muted)' }} />
          <input
            type="text"
            className="form-input"
            style={{ paddingLeft: '32px' }}
            placeholder="Search users by name or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {(['all', 'active', 'disabled', 'locked'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStatusFilter(f)}
              className={statusFilter === f ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            >
              {f === 'all' ? `All (${users.length})` : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className="table-container">
        {loading ? (
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading users...</div>
        ) : filteredUsers.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center' }}>
            <Shield size={34} color="var(--text-muted)" style={{ margin: '0 auto 10px' }} />
            <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>No Users Found</div>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
              {users.length === 0
                ? 'Click "Add User" to create your first sub-user account.'
                : 'No users match the current search or filter.'}
            </p>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>User</th>
                <th>Status</th>
                <th>Access Summary</th>
                <th>Last Login</th>
                <th>Created</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const isLocked = Boolean(u.lockedUntil && u.lockedUntil > nowMs);
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 700, color: 'var(--dark)' }}>{u.name}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{u.email}</div>
                      {u.canChangeOwnPassword && (
                        <span className="badge badge-neutral" style={{ fontSize: '10px', marginTop: '4px' }}>
                          Self-password enabled
                        </span>
                      )}
                    </td>

                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                        <span className={`badge ${u.isActive ? 'badge-online' : 'badge-offline'}`}>
                          <span className={`status-dot ${u.isActive ? 'online' : 'offline'}`} />
                          {u.isActive ? 'Active' : 'Disabled'}
                        </span>
                        {isLocked && (
                          <span className="badge badge-warning" style={{ fontSize: '10px' }}>
                            <Lock size={10} /> Locked
                          </span>
                        )}
                      </div>
                    </td>

                    <td style={{ fontSize: '12px', color: 'var(--text-secondary)', maxWidth: '280px' }}>
                      {formatAccessSummary(u, registry)}
                    </td>

                    <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                    </td>

                    <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onNavigateUsers(u.id, 'features')}
                          title="Open Full-Page Permissions"
                        >
                          <Shield size={13} />
                          <span>Permissions</span>
                        </button>

                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => openEditDetails(u)}
                          title="Edit User Details"
                        >
                          <Edit3 size={13} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => openResetModal(u)}
                          title="Reset Password"
                        >
                          <KeyRound size={13} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => handleToggleActive(u)}
                          title={u.isActive ? 'Disable User' : 'Enable User'}
                        >
                          {u.isActive ? <UserX size={13} color="var(--warning)" /> : <UserCheck size={13} color="var(--success)" />}
                        </button>

                        {isLocked && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleUnlock(u)}
                            title="Unlock Login Lockout"
                          >
                            <Unlock size={13} color="var(--primary)" />
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setDeleteTarget(u)}
                          style={{ color: 'var(--danger)', borderColor: 'rgba(232,91,97,0.35)' }}
                          title="Delete User"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add / Edit User Modal */}
      <ErrorBoundary
        isModal
        resetKey={`user-modal-${editingDetailsUser?.id || (userModalOpen ? 'new' : 'none')}`}
        scopeLabel={editingDetailsUser ? 'Edit User' : 'Add User'}
        onClose={() => setUserModalOpen(false)}
      >
      {userModalOpen && (
        <div className="modal-overlay" onClick={() => setUserModalOpen(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                {editingDetailsUser ? `Edit User: ${editingDetailsUser.name}` : 'Add New Sub-User'}
              </h3>
              <button className="btn-ghost" onClick={() => setUserModalOpen(false)} style={{ padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveUserForm}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {formError && (
                  <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--danger-subtle)', color: 'var(--danger)', fontSize: '12px' }}>
                    {formError}
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Full Name</label>
                  <input
                    type="text"
                    className="form-input"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Front Desk Receptionist"
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Email Address</label>
                  <input
                    type="email"
                    className="form-input"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="user@jjmhospitalkashipur.com"
                    required
                  />
                </div>

                {!editingDetailsUser && (
                  <>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>Password (min 8 chars)</label>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ fontSize: '11px', padding: '2px 8px' }}
                            onClick={() => {
                              const generated = generateStrongPassword();
                              setFormPassword(generated);
                              setFormConfirmPassword(generated);
                              setShowPwd(true);
                              setShowConfirmPwd(true);
                            }}
                          >
                            Generate strong password
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ fontSize: '11px', padding: '2px 8px' }}
                            disabled={!formPassword}
                            onClick={() => copyToClipboard(formPassword, setCopiedFormPwd)}
                          >
                            {copiedFormPwd ? <Check size={11} /> : <Copy size={11} />}
                            <span>{copiedFormPwd ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>
                      <div style={{ position: 'relative' }}>
                        <input
                          type={showPwd ? 'text' : 'password'}
                          className="form-input"
                          style={{ paddingRight: '38px' }}
                          value={formPassword}
                          onChange={(e) => setFormPassword(e.target.value)}
                          minLength={8}
                          required
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setShowPwd((v) => !v)}
                          aria-label={showPwd ? 'Hide password' : 'Show password'}
                          style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                        >
                          {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Confirm Password</label>
                      <div style={{ position: 'relative' }}>
                        <input
                          type={showConfirmPwd ? 'text' : 'password'}
                          className="form-input"
                          style={{ paddingRight: '38px' }}
                          value={formConfirmPassword}
                          onChange={(e) => setFormConfirmPassword(e.target.value)}
                          minLength={8}
                          required
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setShowConfirmPwd((v) => !v)}
                          aria-label={showConfirmPwd ? 'Hide confirm password' : 'Show confirm password'}
                          style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                        >
                          {showConfirmPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={formCanChangeOwnPwd}
                    onChange={(e) => setFormCanChangeOwnPwd(e.target.checked)}
                    style={{ accentColor: 'var(--primary)' }}
                  />
                  <span>Allow user to change own password</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    style={{ accentColor: 'var(--primary)' }}
                  />
                  <span>Account Active (uncheck to disable login)</span>
                </label>

                {!editingDetailsUser && (
                  <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: '#FAF8FC', border: '1px solid var(--border)', fontSize: '11px', color: 'var(--text-secondary)' }}>
                    All permissions start <strong>OFF (default deny)</strong>. Passwords are stored only as salted hashes and can only be viewed/copied once immediately after saving.
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setUserModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={formSaving}>
                  {formSaving ? 'Saving...' : editingDetailsUser ? 'Save Details' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* Reset Password Modal */}
      <ErrorBoundary
        isModal
        resetKey={`reset-pwd-${resetTarget?.id || 'none'}`}
        scopeLabel="Reset Password"
        onClose={() => setResetTarget(null)}
      >
      {resetTarget && (
        <div className="modal-overlay" onClick={() => setResetTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                Reset Password — {resetTarget.name}
              </h3>
              <button className="btn-ghost" onClick={() => setResetTarget(null)} style={{ padding: '4px' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleConfirmReset}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {resetError && (
                  <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--danger-subtle)', color: 'var(--danger)', fontSize: '12px' }}>
                    {resetError}
                  </div>
                )}
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  Resetting the password for <strong>{resetTarget.email}</strong> immediately signs out any active sessions for this user.
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label className="form-label" style={{ marginBottom: 0 }}>New Password</label>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                        onClick={() => {
                          const generated = generateStrongPassword();
                          setResetPwd(generated);
                          setResetConfirmPwd(generated);
                          setShowResetPwd(true);
                          setShowResetConfirmPwd(true);
                        }}
                      >
                        Generate strong password
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                        disabled={!resetPwd}
                        onClick={() => copyToClipboard(resetPwd, setCopiedResetPwd)}
                      >
                        {copiedResetPwd ? <Check size={11} /> : <Copy size={11} />}
                        <span>{copiedResetPwd ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showResetPwd ? 'text' : 'password'}
                      className="form-input"
                      style={{ paddingRight: '38px' }}
                      value={resetPwd}
                      onChange={(e) => setResetPwd(e.target.value)}
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowResetPwd((v) => !v)}
                      style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                    >
                      {showResetPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Confirm New Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showResetConfirmPwd ? 'text' : 'password'}
                      className="form-input"
                      style={{ paddingRight: '38px' }}
                      value={resetConfirmPwd}
                      onChange={(e) => setResetConfirmPwd(e.target.value)}
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowResetConfirmPwd((v) => !v)}
                      style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
                    >
                      {showResetConfirmPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setResetTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={resetSaving}>
                  {resetSaving ? 'Resetting...' : 'Save New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* One-Time Password Display Dialog (NEVER persisted; cleared permanently on close) */}
      <ErrorBoundary
        isModal
        resetKey={`one-time-${oneTimeDialog?.email || 'none'}`}
        scopeLabel="One-Time Password"
        onClose={() => setOneTimeDialog(null)}
      >
      {oneTimeDialog && (
        <div className="modal-overlay">
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <KeyRound size={18} color="var(--primary)" />
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                  {oneTimeDialog.kind === 'created' ? 'User Created — Copy Password Now' : 'Password Reset — Copy Password Now'}
                </h3>
              </div>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--warning-subtle)',
                  border: '1px solid #FCDFA7',
                  color: '#92400E',
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                }}
              >
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  <strong>Important:</strong> Copy and share these credentials now. After closing this dialog, this password can <strong>NEVER be seen again</strong> because the server stores only an irreversible salted hash.
                </span>
              </div>

              <div style={{ padding: '12px', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div><strong>Name:</strong> {oneTimeDialog.name}</div>
                <div><strong>Email:</strong> <code>{oneTimeDialog.email}</code></div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div>
                    <strong>Password:</strong>{' '}
                    <code style={{ backgroundColor: '#FFF', padding: '3px 8px', borderRadius: '4px', border: '1px solid var(--border)', fontSize: '14px' }}>
                      {oneTimeDialog.password}
                    </code>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => copyToClipboard(oneTimeDialog.password, setCopiedOneTime)}
                  >
                    {copiedOneTime ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedOneTime ? 'Copied!' : 'Copy Password'}</span>
                  </button>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setOneTimeDialog(null)}
              >
                I Have Saved the Password — Close
              </button>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* Delete Confirmation Dialog */}
      <ErrorBoundary
        isModal
        resetKey={`delete-user-${deleteTarget?.id || 'none'}`}
        scopeLabel="Delete User"
        onClose={() => !deleting && setDeleteTarget(null)}
      >
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => !deleting && setDeleteTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--danger)' }}>Delete User Account</h3>
              <button className="btn-ghost" onClick={() => setDeleteTarget(null)} disabled={deleting} style={{ padding: '4px' }}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body" style={{ fontSize: '13px', color: 'var(--text-main)' }}>
              Permanently delete user <strong>{deleteTarget.name}</strong> (<code>{deleteTarget.email}</code>)? Active sessions will be signed out immediately and this action cannot be undone.
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={handleConfirmDelete} disabled={deleting}>
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>
    </div>
  );
};
