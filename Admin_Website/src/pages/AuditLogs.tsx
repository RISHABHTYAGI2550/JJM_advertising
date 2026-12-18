import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Film,
  Moon,
  RefreshCw,
  Search,
  ShieldAlert,
  Tv,
  WifiOff,
} from 'lucide-react';
import { AuditLog, AuthUser, Screen, TvAuditLog } from '../types';
import { api } from '../services/api';
import { getSocket } from '../services/socket';
import { usePermissions } from '../context/PermissionContext';

interface AuditLogsPageProps {
  logs: AuditLog[];
  screens?: Screen[];
  currentUser?: AuthUser | null;
}

export const AuditLogsPage: React.FC<AuditLogsPageProps> = ({ logs, screens = [] }) => {
  const { can, filterAllowedScreens } = usePermissions();
  const [activeTab, setActiveTab] = useState<'admin' | 'tv'>('admin');

  // Admin audit filters
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAction, setSelectedAction] = useState<string>('all');
  const [selectedUser, setSelectedUser] = useState<string>('all');

  // TV audit state & filters
  const [tvLogs, setTvLogs] = useState<TvAuditLog[]>([]);
  const [tvLoading, setTvLoading] = useState(false);
  const [tvError, setTvError] = useState<string | null>(null);
  const [tvRetentionDays, setTvRetentionDays] = useState<number>(6);
  const [tvSearch, setTvSearch] = useState('');
  const [selectedTvScreen, setSelectedTvScreen] = useState<string>('all');
  const [selectedTvCategory, setSelectedTvCategory] = useState<string>('all');
  const [selectedTvSeverity, setSelectedTvSeverity] = useState<string>('all');

  const canFilter = can('audit.filter');
  const allowedScreens = filterAllowedScreens(screens);

  const fetchTvLogs = useCallback(async () => {
    setTvLoading(true);
    setTvError(null);
    try {
      const res = await api.get('/audit-logs/tv', { params: { limit: 300 } });
      const fetched = Array.isArray(res.data?.logs) ? (res.data.logs as TvAuditLog[]) : [];
      setTvLogs(fetched);
      if (typeof res.data?.retentionDays === 'number') {
        setTvRetentionDays(res.data.retentionDays);
      }
    } catch (err: any) {
      setTvError(err?.response?.data?.message || err?.message || 'Failed to load TV logs.');
    } finally {
      setTvLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'tv') return;
    fetchTvLogs();

    const socket = getSocket();
    const handleTvLogsChanged = () => {
      fetchTvLogs();
    };
    socket?.on('tv-logs:changed', handleTvLogsChanged);
    return () => {
      socket?.off('tv-logs:changed', handleTvLogsChanged);
    };
  }, [activeTab, fetchTvLogs]);

  const actionTypes = Array.from(new Set(logs.map((l) => l.action)));
  const operatorNames = Array.from(new Set(logs.map((l) => l.userId || 'Admin')));

  const filteredLogs = canFilter
    ? logs.filter((log) => {
        const matchesSearch =
          log.details.toLowerCase().includes(searchTerm.toLowerCase()) ||
          log.entity.toLowerCase().includes(searchTerm.toLowerCase()) ||
          log.entityId.toLowerCase().includes(searchTerm.toLowerCase());

        const matchesAction = selectedAction === 'all' || log.action === selectedAction;
        const matchesUser = selectedUser === 'all' || (log.userId || 'Admin') === selectedUser;

        return matchesSearch && matchesAction && matchesUser;
      })
    : logs;

  const tvScreenOptions = Array.from(
    new Map<string, string>([
      ...allowedScreens.map((s): [string, string] => [s.id, `${s.name} (${s.code})`]),
      ...tvLogs.map((l): [string, string] => [l.screenId, l.screenName || l.screenId]),
    ]).entries()
  );

  const filteredTvLogs = canFilter
    ? tvLogs.filter((log) => {
        const q = tvSearch.trim().toLowerCase();
        const matchesSearch =
          !q ||
          log.screenId.toLowerCase().includes(q) ||
          (log.screenName || '').toLowerCase().includes(q) ||
          (log.departmentName || '').toLowerCase().includes(q) ||
          log.eventType.toLowerCase().includes(q) ||
          log.details.toLowerCase().includes(q) ||
          (log.campaignName || '').toLowerCase().includes(q);

        const matchesScreen = selectedTvScreen === 'all' || log.screenId === selectedTvScreen;
        const matchesCategory =
          selectedTvCategory === 'all' ||
          (selectedTvCategory === 'issues'
            ? log.category === 'crash' || log.category === 'error' || log.severity === 'error'
            : log.category === selectedTvCategory);
        const matchesSeverity = selectedTvSeverity === 'all' || log.severity === selectedTvSeverity;

        return matchesSearch && matchesScreen && matchesCategory && matchesSeverity;
      })
    : tvLogs;

  const renderCategoryBadge = (cat: TvAuditLog['category']) => {
    switch (cat) {
      case 'crash':
        return (
          <span className="badge badge-offline" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <ShieldAlert size={11} />
            Crash
          </span>
        );
      case 'error':
        return (
          <span className="badge badge-offline" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <AlertTriangle size={11} />
            Error
          </span>
        );
      case 'power':
        return (
          <span className="badge badge-purple" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Moon size={11} />
            Sleep / Power
          </span>
        );
      case 'playback':
        return (
          <span className="badge badge-online" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Film size={11} />
            Campaign / Ad
          </span>
        );
      case 'connection':
        return (
          <span className="badge badge-warning" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <WifiOff size={11} />
            Connection
          </span>
        );
      default:
        return (
          <span className="badge badge-neutral" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Activity size={11} />
            Lifecycle
          </span>
        );
    }
  };

  const renderSeverityBadge = (sev: TvAuditLog['severity']) => {
    if (sev === 'error') {
      return <span className="badge badge-offline">Error</span>;
    }
    if (sev === 'warning') {
      return <span className="badge badge-warning">Warning</span>;
    }
    return <span className="badge badge-online">Info</span>;
  };

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Tabs */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Hospital Audit Trail & TV Event Logs
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Track admin operations alongside per-TV sleep, crash, boot, power, and campaign playback history on the dashboard.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', backgroundColor: 'var(--bg-subtle)', padding: '4px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}>
          <button
            type="button"
            className={activeTab === 'admin' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
            onClick={() => setActiveTab('admin')}
          >
            Admin Activity ({logs.length})
          </button>
          <button
            type="button"
            className={activeTab === 'tv' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
            onClick={() => setActiveTab('tv')}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Tv size={14} />
            <span>TV Events &amp; Crashes</span>
          </button>
        </div>
      </div>

      {activeTab === 'admin' ? (
        <>
          {/* Admin Audit Filter and Search Bar */}
          {canFilter && (
            <div className="card" style={{ padding: '16px 20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div className="search-bar" style={{ minWidth: '260px', flex: '1 1 260px' }}>
                  <Search size={15} color="var(--text-muted)" />
                  <input
                    type="text"
                    placeholder="Search audit trail, entity ID, or operation details..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <select
                    className="form-select"
                    style={{ width: 'auto', minWidth: '150px' }}
                    value={selectedAction}
                    onChange={(e) => setSelectedAction(e.target.value)}
                  >
                    <option value="all">All Actions</option>
                    {actionTypes.map((act) => (
                      <option key={act} value={act}>
                        {act}
                      </option>
                    ))}
                  </select>

                  <select
                    className="form-select"
                    style={{ width: 'auto', minWidth: '130px' }}
                    value={selectedUser}
                    onChange={(e) => setSelectedUser(e.target.value)}
                  >
                    <option value="all">All Operators</option>
                    {operatorNames.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Admin Audit Log Table */}
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>User</th>
                  <th>Action</th>
                  <th>Target / Entity</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Operation Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      No audit trail records matching filters
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => {
                    const dateObj = new Date(log.timestamp);
                    const timeString = isNaN(dateObj.getTime())
                      ? log.timestamp
                      : dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                    const dateString = isNaN(dateObj.getTime()) ? '' : dateObj.toLocaleDateString();

                    return (
                      <tr key={log.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{timeString}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{dateString}</div>
                        </td>

                        <td>
                          <span className="badge badge-neutral">{log.userId || 'Admin'}</span>
                        </td>

                        <td>
                          <span className="badge badge-purple">{log.action}</span>
                        </td>

                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{log.entity}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                            {log.entityId}
                          </div>
                        </td>

                        <td>
                          <span style={{ color: 'var(--text-secondary)' }}>
                            {log.entity.includes('DEP') || log.entityId.includes('DEP') ? 'OPD Department' : 'Hospital-wide'}
                          </span>
                        </td>

                        <td>
                          <span className="badge badge-online">
                            <span className="status-dot online" />
                            Success
                          </span>
                        </td>

                        <td style={{ color: 'var(--text-secondary)', maxWidth: '300px' }}>
                          {log.details}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          {/* Retention Notice Banner */}
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--primary-subtle)',
              border: '1px solid rgba(107, 58, 138, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '12px',
              color: 'var(--dark)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={15} color="var(--primary)" />
              <span>
                <strong>TV Telemetry &amp; Crash History:</strong> Shows TV sleep/wake, app start/close, crashes, playback errors, and campaigns played on each TV. Logs older than <strong>{tvRetentionDays} days</strong> are automatically deleted.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={fetchTvLogs}
              disabled={tvLoading}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <RefreshCw size={13} />
              <span>{tvLoading ? 'Refreshing...' : 'Refresh TV Logs'}</span>
            </button>
          </div>

          {/* TV Logs Filter Bar */}
          {canFilter && (
            <div className="card" style={{ padding: '16px 20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div className="search-bar" style={{ minWidth: '240px', flex: '1 1 240px' }}>
                  <Search size={15} color="var(--text-muted)" />
                  <input
                    type="text"
                    placeholder="Search TV name, crash reason, event, or campaign..."
                    value={tvSearch}
                    onChange={(e) => setTvSearch(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <select
                    className="form-select"
                    style={{ width: 'auto', minWidth: '150px' }}
                    value={selectedTvScreen}
                    onChange={(e) => setSelectedTvScreen(e.target.value)}
                  >
                    <option value="all">All TVs</option>
                    {tvScreenOptions.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="form-select"
                    style={{ width: 'auto', minWidth: '160px' }}
                    value={selectedTvCategory}
                    onChange={(e) => setSelectedTvCategory(e.target.value)}
                  >
                    <option value="all">All Event Categories</option>
                    <option value="issues">Crashes &amp; Errors Only</option>
                    <option value="crash">App Crash</option>
                    <option value="error">Media / Queue Errors</option>
                    <option value="power">Sleep / Wake / Power</option>
                    <option value="playback">Campaign &amp; Ad Playback</option>
                    <option value="lifecycle">App Boot / Close</option>
                    <option value="connection">Online / Disconnect</option>
                  </select>

                  <select
                    className="form-select"
                    style={{ width: 'auto', minWidth: '120px' }}
                    value={selectedTvSeverity}
                    onChange={(e) => setSelectedTvSeverity(e.target.value)}
                  >
                    <option value="all">All Levels</option>
                    <option value="error">Error</option>
                    <option value="warning">Warning</option>
                    <option value="info">Info</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {tvError && (
            <div style={{ padding: '12px 16px', borderRadius: 'var(--radius-sm)', backgroundColor: '#FEE2E2', color: '#991B1B', fontSize: '13px' }}>
              {tvError}
            </div>
          )}

          {/* TV Audit Log Table */}
          <div className="table-container">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>TV / Screen</th>
                  <th>Department</th>
                  <th>Category</th>
                  <th>Event</th>
                  <th>Campaign Played</th>
                  <th>Severity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {tvLoading && filteredTvLogs.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      Loading TV event logs...
                    </td>
                  </tr>
                ) : filteredTvLogs.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      No TV events or crash logs recorded in the last {tvRetentionDays} days
                    </td>
                  </tr>
                ) : (
                  filteredTvLogs.map((log) => {
                    const dateObj = new Date(log.timestamp);
                    const timeString = isNaN(dateObj.getTime())
                      ? log.timestamp
                      : dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                    const dateString = isNaN(dateObj.getTime()) ? '' : dateObj.toLocaleDateString();

                    return (
                      <tr key={log.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{timeString}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{dateString}</div>
                        </td>

                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{log.screenName || log.screenId}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                            {log.screenId}
                          </div>
                        </td>

                        <td style={{ color: 'var(--text-secondary)' }}>
                          {log.departmentName || '—'}
                        </td>

                        <td>{renderCategoryBadge(log.category)}</td>

                        <td>
                          <span className="badge badge-neutral" style={{ fontFamily: 'monospace', fontSize: '11px' }}>
                            {log.eventType}
                          </span>
                        </td>

                        <td style={{ color: 'var(--text-main)', fontSize: '12px' }}>
                          {log.campaignName ? (
                            <div>
                              <div style={{ fontWeight: 600 }}>{log.campaignName}</div>
                              {log.campaignId && (
                                <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                                  {log.campaignId}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          )}
                        </td>

                        <td>{renderSeverityBadge(log.severity)}</td>

                        <td style={{ color: 'var(--text-secondary)', maxWidth: '340px', whiteSpace: 'normal', wordBreak: 'break-word' }}>
                          {log.details}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
