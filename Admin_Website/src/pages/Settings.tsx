import React, { useState, useEffect, useCallback } from 'react';
import {
  Settings,
  Building2,
  Tv,
  Clock,
  Wifi,
  Bell,
  Users,
  Shield,
  Save,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api, getActiveBackendUrl } from '../services/api';
import { AppSettings, AuthUser, Campaign, Department, MediaItem, Playlist, Screen } from '../types';
import { SettingsTabId } from '../utils/adminRoutes';
import { usePermissions } from '../context/PermissionContext';

interface SettingsPageProps {
  activeTab?: SettingsTabId;
  onTabChange?: (tab: SettingsTabId) => void;
  onSettingsUpdated?: () => void;
  currentUser?: AuthUser | null;
  departments?: Department[];
  screens?: Screen[];
  media?: MediaItem[];
  playlists?: Playlist[];
  campaigns?: Campaign[];
}

const getApiError = (err: any, fallback: string): string => {
  return err?.response?.data?.message || err?.message || fallback;
};

export const SettingsPage: React.FC<SettingsPageProps> = ({
  activeTab: controlledTab,
  onTabChange,
  onSettingsUpdated,
}) => {
  const { can, getAllowedInnerTabs } = usePermissions();
  const [internalTab, setInternalTab] = useState<SettingsTabId>('general');
  const activeTab = controlledTab ?? internalTab;

  const handleTabSelect = (tab: SettingsTabId) => {
    setSaveError(null);
    setSavedFeedback(null);
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };

  // Persisted settings state
  const [hospitalName, setHospitalName] = useState('JJM Hospital');
  const [hospitalBranch, setHospitalBranch] = useState('Kashipur, Uttarakhand');
  const [supportPhone, setSupportPhone] = useState('+91 5947 274000');
  const [heartbeatInterval, setHeartbeatInterval] = useState(15);
  const [staleThreshold, setStaleThreshold] = useState(180);
  const [defaultDuration, setDefaultDuration] = useState(15);
  const [nightlyRestartEnabled, setNightlyRestartEnabled] = useState(false);
  const [nightlyRestartTime, setNightlyRestartTime] = useState('04:00');
  const [kioskLock, setKioskLock] = useState(true);
  const [emergencySoundEnabled, setEmergencySoundEnabled] = useState(true);
  const [savedSnapshot, setSavedSnapshot] = useState<AppSettings | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applyingThreshold, setApplyingThreshold] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);

  // Security / User metadata
  const [adminEmail, setAdminEmail] = useState<string>(() => {
    try {
      return localStorage.getItem('jjm_auth_user') || 'Configured Admin';
    } catch {
      return 'Configured Admin';
    }
  });
  const [credentialSource, setCredentialSource] = useState<'database' | 'environment'>('environment');

  // Change password & PIN state
  const [currentPassword, setCurrentPassword] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [confirmSubPassword, setConfirmSubPassword] = useState('');
  const [showCurrPwd, setShowCurrPwd] = useState(false);
  const [showCurrPin, setShowCurrPin] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [showConfirmSubPwd, setShowConfirmSubPwd] = useState(false);
  const [changingCreds, setChangingCreds] = useState(false);
  const [credsFeedback, setCredsFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Network Test Connection state
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<{
    status: 'reachable' | 'unreachable';
    latencyMs: number;
    detail: string;
  } | null>(null);

  const activeUrl = getActiveBackendUrl();

  const applySettingsToForm = (s: AppSettings) => {
    setHospitalName(s.hospitalName);
    setHospitalBranch(s.hospitalBranch);
    setSupportPhone(s.supportPhone);
    setDefaultDuration(s.defaultAdDuration);
    setHeartbeatInterval(s.heartbeatIntervalSeconds);
    setStaleThreshold(s.staleThresholdSeconds);
    setNightlyRestartEnabled(Boolean(s.nightlyRestartEnabled));
    setNightlyRestartTime(s.nightlyRestartTime || '04:00');
    setKioskLock(Boolean(s.kioskLock));
    setEmergencySoundEnabled(Boolean(s.emergencySoundEnabled));
    setSavedSnapshot(s);
  };

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.get('/settings');
      if (res.data?.success && res.data.settings) {
        applySettingsToForm(res.data.settings);
        if (res.data.security?.adminEmail) {
          setAdminEmail(res.data.security.adminEmail);
        }
        if (res.data.security?.credentialSource) {
          setCredentialSource(res.data.security.credentialSource);
        }
      } else {
        setLoadError(res.data?.message || 'Failed to load settings from server.');
      }
    } catch (err: any) {
      setLoadError(getApiError(err, 'Unable to load settings from server.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSavedFeedback(null);
    setSaving(true);
    try {
      const payload: Record<string, any> = {};
      if (can('settings.general.edit') && activeTab === 'general') {
        if (!savedSnapshot || Number(defaultDuration) !== Number(savedSnapshot.defaultAdDuration)) {
          payload.defaultAdDuration = Number(defaultDuration);
        }
      }
      if (can('settings.hospital.edit') && activeTab === 'hospital') {
        if (!savedSnapshot || hospitalName.trim() !== savedSnapshot.hospitalName) {
          payload.hospitalName = hospitalName.trim();
        }
        if (!savedSnapshot || hospitalBranch.trim() !== savedSnapshot.hospitalBranch) {
          payload.hospitalBranch = hospitalBranch.trim();
        }
        if (!savedSnapshot || supportPhone.trim() !== savedSnapshot.supportPhone) {
          payload.supportPhone = supportPhone.trim();
        }
      }
      if (can('settings.tv.edit') && activeTab === 'tv') {
        if (!savedSnapshot || Number(heartbeatInterval) !== Number(savedSnapshot.heartbeatIntervalSeconds)) {
          payload.heartbeatIntervalSeconds = Number(heartbeatInterval);
        }
        if (!savedSnapshot || nightlyRestartEnabled !== Boolean(savedSnapshot.nightlyRestartEnabled)) {
          payload.nightlyRestartEnabled = nightlyRestartEnabled;
        }
        if (!savedSnapshot || nightlyRestartTime !== (savedSnapshot.nightlyRestartTime || '04:00')) {
          payload.nightlyRestartTime = nightlyRestartTime;
        }
        if (!savedSnapshot || kioskLock !== Boolean(savedSnapshot.kioskLock)) {
          payload.kioskLock = kioskLock;
        }
      }
      if (can('settings.queue.edit') && activeTab === 'queue') {
        if (!savedSnapshot || Number(staleThreshold) !== Number(savedSnapshot.staleThresholdSeconds)) {
          payload.staleThresholdSeconds = Number(staleThreshold);
        }
      }
      if (can('settings.notifications.edit') && activeTab === 'notifications') {
        if (!savedSnapshot || emergencySoundEnabled !== Boolean(savedSnapshot.emergencySoundEnabled)) {
          payload.emergencySoundEnabled = emergencySoundEnabled;
        }
      }

      if (Object.keys(payload).length === 0) {
        setSavedFeedback('No changes to save on this tab.');
        setSaving(false);
        return;
      }

      const res = await api.put('/settings', payload);

      if (!res.data?.success || !res.data.settings) {
        setSaveError(res.data?.message || 'Server rejected settings update.');
        return;
      }

      applySettingsToForm(res.data.settings);
      const pushed = res.data.pushedScreens ?? 0;
      setSavedFeedback(`Settings saved and pushed to ${pushed} screen(s).`);
      onSettingsUpdated?.();
    } catch (err: any) {
      setSaveError(getApiError(err, 'Failed to save settings.'));
    } finally {
      setSaving(false);
    }
  };

  const handleApplyStaleToAll = async () => {
    setSaveError(null);
    setSavedFeedback(null);
    if (
      !confirm(
        `Apply stale queue threshold of ${staleThreshold} seconds to ALL existing TV screens? This will overwrite per-screen overrides.`
      )
    ) {
      return;
    }
    setApplyingThreshold(true);
    try {
      const res = await api.post('/settings/apply-stale-threshold', {
        staleThresholdSeconds: Number(staleThreshold),
      });
      if (!res.data?.success) {
        setSaveError(res.data?.message || 'Failed to apply threshold to all screens.');
        return;
      }
      setSavedFeedback(
        `Applied ${res.data.staleThresholdSeconds}s stale threshold to ${res.data.updatedScreens} screen(s).`
      );
      onSettingsUpdated?.();
    } catch (err: any) {
      setSaveError(getApiError(err, 'Failed to apply stale threshold to all screens.'));
    } finally {
      setApplyingThreshold(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    const start = performance.now();
    try {
      const res = await api.get('/health', { timeout: 8000 });
      const latencyMs = Math.round(performance.now() - start);
      if (res.data?.status === 'ok') {
        setConnResult({
          status: 'reachable',
          latencyMs,
          detail: `HTTP ${res.status} • ${res.data.system || 'Server OK'}`,
        });
      } else {
        setConnResult({
          status: 'unreachable',
          latencyMs,
          detail: `Unexpected response from /api/health (HTTP ${res.status})`,
        });
      }
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - start);
      setConnResult({
        status: 'unreachable',
        latencyMs,
        detail: getApiError(err, 'Connection failed or timed out.'),
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleChangeCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredsFeedback(null);

    if (newPassword.trim().length < 8) {
      setCredsFeedback({ type: 'error', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (!/^\d{6}$/.test(newPin.trim())) {
      setCredsFeedback({ type: 'error', text: 'New security PIN must be exactly 6 digits.' });
      return;
    }
    if (newPin.trim() !== confirmNewPin.trim()) {
      setCredsFeedback({ type: 'error', text: 'New PIN and confirmation PIN do not match.' });
      return;
    }

    setChangingCreds(true);
    try {
      const res = await api.post('/settings/change-credentials', {
        currentPassword: currentPassword.trim(),
        currentPin: currentPin.trim(),
        newPassword: newPassword.trim(),
        newPin: newPin.trim(),
      });
      if (!res.data?.success) {
        setCredsFeedback({ type: 'error', text: res.data?.message || 'Failed to update credentials.' });
        return;
      }
      setCredentialSource('database');
      setCurrentPassword('');
      setCurrentPin('');
      setNewPassword('');
      setNewPin('');
      setConfirmNewPin('');
      setCredsFeedback({
        type: 'success',
        text: res.data.message || 'Password and PIN updated.',
      });
    } catch (err: any) {
      setCredsFeedback({
        type: 'error',
        text: getApiError(err, 'Failed to update password and PIN.'),
      });
    } finally {
      setChangingCreds(false);
    }
  };

  const handleChangeSubUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredsFeedback(null);
    if (newPassword.trim().length < 8) {
      setCredsFeedback({ type: 'error', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword.trim() !== confirmSubPassword.trim()) {
      setCredsFeedback({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setChangingCreds(true);
    try {
      const res = await api.post('/auth/change-password', {
        currentPassword: currentPassword.trim(),
        newPassword: newPassword.trim(),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmSubPassword('');
      setCredsFeedback({
        type: 'success',
        text: res.data?.message || 'Your password has been updated.',
      });
    } catch (err: any) {
      setCredsFeedback({
        type: 'error',
        text: getApiError(err, 'Failed to change password.'),
      });
    } finally {
      setChangingCreds(false);
    }
  };

  const allowedSettingsTabs = getAllowedInnerTabs('settings');
  const navItems = [
    { id: 'general', label: 'General', icon: Settings },
    { id: 'hospital', label: 'Hospital Information', icon: Building2 },
    { id: 'tv', label: 'TV Player Settings', icon: Tv },
    { id: 'queue', label: 'Queue Integration', icon: Clock },
    { id: 'network', label: 'Network & Backend', icon: Wifi },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'security', label: 'Security & Auth', icon: Shield },
  ].filter((item) => allowedSettingsTabs.includes(item.id));

  const canEditCurrentTab =
    (activeTab === 'general' && can('settings.general.edit')) ||
    (activeTab === 'hospital' && can('settings.hospital.edit')) ||
    (activeTab === 'tv' && can('settings.tv.edit')) ||
    (activeTab === 'queue' && can('settings.queue.edit')) ||
    (activeTab === 'notifications' && can('settings.notifications.edit'));
  const canApplyStaleAll = can('settings.applyStaleThresholdToAll');
  const canTestConnection = can('settings.network.test');
  const canManageSecurity = can('settings.security.manage');

  const isReadOnlyTab = activeTab === 'network' || activeTab === 'security';
  const calculatedOfflineThreshold = Math.max(60, 3 * Number(heartbeatInterval || 15));

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            System Settings & Platform Configuration
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Configure hospital branding, TV player intervals, queue thresholds, emergency audio, and admin credentials.
          </p>
        </div>

        <button className="btn btn-outline btn-sm" onClick={fetchSettings} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          <span>{loading ? 'Loading...' : 'Reload Settings'}</span>
        </button>
      </div>

      {loadError && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--danger-subtle)',
            border: '1px solid #F8C8CB',
            color: 'var(--danger)',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <AlertCircle size={16} />
          <span>{loadError}</span>
        </div>
      )}

      {/* Main Settings Layout */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px', alignItems: 'start' }}>
        {/* Left Navigation */}
        <div className="card" style={{ padding: '10px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => handleTabSelect(item.id as SettingsTabId)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: 'none',
                    backgroundColor: isActive ? 'var(--primary-subtle)' : 'transparent',
                    color: isActive ? 'var(--primary)' : 'var(--text-secondary)',
                    fontWeight: isActive ? 600 : 500,
                    fontSize: '13px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <Icon size={16} color={isActive ? 'var(--primary)' : 'var(--text-secondary)'} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Settings Container */}
        <div className="card" style={{ padding: '24px' }}>
          {loading ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
              Loading saved configuration from server...
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <form id="app-settings-form" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {/* General Tab */}
                {activeTab === 'general' && (
                  <>
                    <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                        General Settings
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Default promotional ad duration for new media/campaigns and official hospital timezone.
                      </p>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Default Promotional Ad Duration (seconds)</label>
                      <input
                        type="number"
                        className="form-input"
                        value={defaultDuration}
                        onChange={(e) => setDefaultDuration(Number(e.target.value))}
                        min={5}
                        max={120}
                        required
                      />
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
                        Used as the default for newly uploaded media and new campaigns, and as a fallback when no duration is set. Existing durations are preserved.
                      </span>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">System Timezone (Read-Only)</label>
                      <input
                        type="text"
                        className="form-input"
                        value="Asia/Kolkata (IST +05:30) — Official Hospital Time"
                        readOnly
                        disabled
                        style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)', cursor: 'not-allowed' }}
                      />
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
                        All schedules, leave windows, and nightly restarts are strictly evaluated in Asia/Kolkata.
                      </span>
                    </div>
                  </>
                )}

                {/* Hospital Information Tab */}
                {activeTab === 'hospital' && (
                  <>
                    <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                        Hospital Information
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Shown on the admin sidebar, TV pairing screen, doctor leave/off-hours screens, and emergency overlays.
                      </p>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Hospital Name</label>
                      <input
                        type="text"
                        className="form-input"
                        value={hospitalName}
                        onChange={(e) => setHospitalName(e.target.value)}
                        required
                      />
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Hospital Branch / Location</label>
                      <input
                        type="text"
                        className="form-input"
                        value={hospitalBranch}
                        onChange={(e) => setHospitalBranch(e.target.value)}
                        required
                      />
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Hospital Emergency Helpline</label>
                      <input
                        type="text"
                        className="form-input"
                        value={supportPhone}
                        onChange={(e) => setSupportPhone(e.target.value)}
                        required
                      />
                    </div>
                  </>
                )}

                {/* TV Player Settings Tab */}
                {activeTab === 'tv' && (
                  <>
                    <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                        TV Player Policies
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Applied to both Flutter Android TV and Web display players without reinstalling.
                      </p>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Heartbeat Ping Interval (seconds)</label>
                      <input
                        type="number"
                        className="form-input"
                        value={heartbeatInterval}
                        onChange={(e) => setHeartbeatInterval(Number(e.target.value))}
                        min={5}
                        max={60}
                        required
                      />
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
                        Server marks a screen offline after <code>max(60, 3 × interval)</code> = <strong>{calculatedOfflineThreshold}s</strong> without a heartbeat.
                      </span>
                    </div>

                    {/* Nightly Player Restart */}
                    <div
                      style={{
                        padding: '14px',
                        backgroundColor: 'var(--bg-subtle)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)' }}>
                            Nightly Player Restart (IST)
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                            Normal Android apps cannot reboot TV OS hardware without Device Owner or root access. Instead, each player softly reloads config, WebView, and playback state once per day while keeping pairing.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={nightlyRestartEnabled}
                          onChange={(e) => setNightlyRestartEnabled(e.target.checked)}
                          style={{ width: '18px', height: '18px', accentColor: 'var(--primary)', flexShrink: 0 }}
                        />
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Restart Time (Asia/Kolkata)</label>
                        <input
                          type="time"
                          className="form-input"
                          value={nightlyRestartTime}
                          onChange={(e) => setNightlyRestartTime(e.target.value)}
                          disabled={!nightlyRestartEnabled}
                          required
                        />
                      </div>
                    </div>

                    {/* Kiosk Fullscreen Lock */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '14px',
                        backgroundColor: 'var(--bg-subtle)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)' }}>
                          Enforce Kiosk Fullscreen Lock
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px', lineHeight: 1.5 }}>
                          <strong>Locked when enabled:</strong> Immersive fullscreen (bars hidden), Android Back button blocked, screen kept awake (wakelock), and boot auto-start active.
                          <br />
                          <strong>Not locked:</strong> The TV remote Home button cannot be blocked without Android Device Owner provisioning.
                          <br />
                          <strong>Staff exit:</strong> Use <em>Close App</em> from the Screen Control modal, or tap the top-left corner of the TV screen 5 times within 3 seconds.
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={kioskLock}
                        onChange={(e) => setKioskLock(e.target.checked)}
                        style={{ width: '18px', height: '18px', accentColor: 'var(--primary)', flexShrink: 0, marginTop: '2px' }}
                      />
                    </div>
                  </>
                )}

                {/* Queue Integration Tab */}
                {activeTab === 'queue' && (
                  <>
                    <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                        HMS Queue Watchdog
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Configure the default stale-queue detection threshold for newly paired screens.
                      </p>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Default Stale Queue Threshold (seconds)</label>
                      <input
                        type="number"
                        className="form-input"
                        value={staleThreshold}
                        onChange={(e) => setStaleThreshold(Number(e.target.value))}
                        min={30}
                        max={1200}
                        required
                      />
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
                        Used as the default for newly paired TVs (per-screen overrides keep working). Note: a quiet clinic with no new patients also shows no DOM changes until the next token update.
                      </span>
                    </div>

                    {canApplyStaleAll && (
                      <div
                        style={{
                          padding: '12px 14px',
                          backgroundColor: 'var(--bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--border)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', maxWidth: '380px' }}>
                          Push <strong>{staleThreshold}s</strong> to all existing TV screens, overwriting per-screen thresholds.
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={handleApplyStaleToAll}
                          disabled={applyingThreshold}
                        >
                          {applyingThreshold ? 'Applying...' : 'Apply to All Screens'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {/* Notifications Tab */}
                {activeTab === 'notifications' && (
                  <>
                    <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                        Alert Sound Master Control
                      </h3>
                      <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        Global audio switch for emergency broadcasts across all TV players.
                      </p>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '14px',
                        backgroundColor: 'var(--bg-subtle)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)' }}>
                          Emergency Sound Master Switch
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px', lineHeight: 1.5 }}>
                          When disabled, no alert beep or voice announcement plays on any TV, regardless of individual broadcast options. Uses bundled offline audio (<code>emergency_beep.wav</code>).
                          <br />
                          <strong>Web browser note:</strong> On web displays (<code>/display/...</code>), browsers may block unmuted audio or speech synthesis until the tab has user interaction or explicit browser autoplay permission.
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={emergencySoundEnabled}
                        onChange={(e) => setEmergencySoundEnabled(e.target.checked)}
                        style={{ width: '18px', height: '18px', accentColor: 'var(--primary)', flexShrink: 0, marginTop: '2px' }}
                      />
                    </div>
                  </>
                )}

                {/* Feedback / Errors for editable tabs */}
                {!isReadOnlyTab && saveError && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--danger-subtle)',
                      border: '1px solid #F8C8CB',
                      color: 'var(--danger)',
                      fontSize: '12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <AlertCircle size={16} />
                    <span>{saveError}</span>
                  </div>
                )}

                {!isReadOnlyTab && savedFeedback && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--success-subtle)',
                      border: '1px solid #C4F0E1',
                      color: '#0E805E',
                      fontSize: '12px',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <CheckCircle2 size={16} />
                    <span>{savedFeedback}</span>
                  </div>
                )}

                {!isReadOnlyTab && canEditCurrentTab && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '12px', borderTop: '1px solid var(--border)' }}>
                    <button type="submit" className="btn btn-primary" disabled={saving}>
                      <Save size={15} />
                      <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
                    </button>
                  </div>
                )}
              </form>

              {/* Read-Only / Dedicated Action Tabs (outside the settings Save form) */}
              {activeTab === 'network' && (
                <>
                  <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                      Network & Backend Server
                    </h3>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Read-only API endpoint configured at build time via <code>VITE_API_URL</code>.
                    </p>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      flexWrap: 'wrap',
                      padding: '14px',
                      backgroundColor: 'var(--bg-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dark)' }}>
                        Configured Backend URL
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--primary)', fontFamily: 'monospace', marginTop: '2px' }}>
                        {activeUrl}
                      </div>
                    </div>

                    {canTestConnection && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleTestConnection}
                        disabled={testingConn}
                      >
                        <RefreshCw size={13} className={testingConn ? 'spin' : ''} />
                        <span>{testingConn ? 'Testing...' : 'Test Connection'}</span>
                      </button>
                    )}
                  </div>

                  {connResult && (
                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: connResult.status === 'reachable' ? 'var(--success-subtle)' : 'var(--danger-subtle)',
                        border: `1px solid ${connResult.status === 'reachable' ? '#C4F0E1' : '#F8C8CB'}`,
                        color: connResult.status === 'reachable' ? '#0E805E' : 'var(--danger)',
                        fontSize: '12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {connResult.status === 'reachable' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                        <span>
                          <strong>{connResult.status === 'reachable' ? 'Reachable' : 'Unreachable'}:</strong>{' '}
                          {connResult.detail}
                        </span>
                      </div>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{connResult.latencyMs} ms</span>
                    </div>
                  )}
                </>
              )}

              {activeTab === 'security' && canManageSecurity && (
                <>
                  <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                      Security &amp; Super Admin Credentials
                    </h3>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Update the Super Admin password and 6-digit PIN, and inspect verified platform security properties.
                    </p>
                  </div>

                  {/* Verified Security Status Labels */}
                  <div style={{ padding: '12px', backgroundColor: 'var(--bg-subtle)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Pairing Security:</span>
                      <span style={{ fontWeight: 600, color: 'var(--dark)' }}>6-Digit Single-Use Nonce (15m expiry)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Device Handshake:</span>
                      <span style={{ fontWeight: 600, color: 'var(--dark)' }}>Hardware Token UUIDv4</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Media Integrity:</span>
                      <span style={{ fontWeight: 600, color: 'var(--dark)' }}>SHA-256 Digest Computed on Upload (Server)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Admin Credential Storage:</span>
                      <span style={{ fontWeight: 600, color: 'var(--dark)' }}>
                        {credentialSource === 'database' ? 'Salted scrypt Hashes (SQLite)' : 'Server Environment Variables'}
                      </span>
                    </div>
                  </div>

                  {/* Change Password and PIN Form */}
                  <form
                    onSubmit={handleChangeCredentials}
                    style={{
                      padding: '16px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border)',
                      backgroundColor: '#FFFFFF',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                      <KeyRound size={16} color="var(--primary)" />
                      <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>
                        Change Password &amp; Security PIN
                      </h4>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Current Password</label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showCurrPwd ? 'text' : 'password'}
                            className="form-input"
                            style={{ paddingRight: '38px' }}
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            required
                            autoComplete="current-password"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowCurrPwd((v) => !v)}
                            aria-label={showCurrPwd ? 'Hide current password' : 'Show current password'}
                            aria-pressed={showCurrPwd}
                            style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px' }}
                          >
                            {showCurrPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Current 6-Digit PIN</label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showCurrPin ? 'text' : 'password'}
                            inputMode="numeric"
                            maxLength={6}
                            className="form-input"
                            style={{ paddingRight: '38px' }}
                            value={currentPin}
                            onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                            required
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowCurrPin((v) => !v)}
                            aria-label={showCurrPin ? 'Hide current PIN' : 'Show current PIN'}
                            aria-pressed={showCurrPin}
                            style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px' }}
                          >
                            {showCurrPin ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">New Password (min 8 chars)</label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showNewPwd ? 'text' : 'password'}
                            className="form-input"
                            style={{ paddingRight: '38px' }}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            minLength={8}
                            required
                            autoComplete="new-password"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowNewPwd((v) => !v)}
                            aria-label={showNewPwd ? 'Hide new password' : 'Show new password'}
                            aria-pressed={showNewPwd}
                            style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px' }}
                          >
                            {showNewPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">New 6-Digit PIN</label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showNewPin ? 'text' : 'password'}
                            inputMode="numeric"
                            maxLength={6}
                            className="form-input"
                            style={{ paddingRight: '38px' }}
                            value={newPin}
                            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                            required
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowNewPin((v) => !v)}
                            aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                            aria-pressed={showNewPin}
                            style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px' }}
                          >
                            {showNewPin ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Confirm New PIN</label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type={showConfirmPin ? 'text' : 'password'}
                            inputMode="numeric"
                            maxLength={6}
                            className="form-input"
                            style={{ paddingRight: '38px' }}
                            value={confirmNewPin}
                            onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, ''))}
                            required
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowConfirmPin((v) => !v)}
                            aria-label={showConfirmPin ? 'Hide confirm PIN' : 'Show confirm PIN'}
                            aria-pressed={showConfirmPin}
                            style={{ position: 'absolute', right: '10px', top: '9px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px' }}
                          >
                            {showConfirmPin ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {credsFeedback && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: credsFeedback.type === 'success' ? 'var(--success-subtle)' : 'var(--danger-subtle)',
                          border: `1px solid ${credsFeedback.type === 'success' ? '#C4F0E1' : '#F8C8CB'}`,
                          color: credsFeedback.type === 'success' ? '#0E805E' : 'var(--danger)',
                          fontSize: '12px',
                        }}
                      >
                        {credsFeedback.text}
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={changingCreds}>
                        {changingCreds ? 'Updating...' : 'Update Password & PIN'}
                      </button>
                    </div>

                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--bg-subtle)',
                        border: '1px solid var(--border)',
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.5,
                      }}
                    >
                      <strong>How to reset if forgotten:</strong> Environment variables (<code>ADMIN_EMAIL</code>,{' '}
                      <code>ADMIN_PASSWORD</code>, <code>ADMIN_PIN</code>) are used only until the first change here.
                      To reset back to server environment variables, remove rows{' '}
                      <code>auth_admin_email</code>, <code>auth_admin_password_hash</code>, and{' '}
                      <code>auth_admin_pin_hash</code> from <code>app_settings</code> in{' '}
                      <code>backend/data/hospital_signage.db</code> and restart or log in with the env credentials.
                    </div>
                  </form>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
