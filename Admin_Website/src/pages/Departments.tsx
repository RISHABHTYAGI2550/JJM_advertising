import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Plus,
  Edit2,
  Trash2,
  ExternalLink,
  Tv,
  ListVideo,
  User,
  X,
  Sliders,
  AlertCircle,
  Clock,
  CalendarOff,
  Volume2,
  Megaphone,
  Radio,
  FileText,
} from 'lucide-react';
import { AuthUser, Department, Floor, Playlist, Screen } from '../types';
import { api } from '../services/api';
import { DOCTOR_NOTICE_THEMES } from '../utils/doctorThemes';
import { DepartmentFormModal } from '../components/DepartmentFormModal';
import { usePermissions } from '../context/PermissionContext';
import { BulkSoundModal } from '../components/BulkSoundModal';
import { NoticeSpeechModal } from '../components/NoticeSpeechModal';
import { AnnouncementModal } from '../components/AnnouncementModal';
import { AutoSpeakModal } from '../components/AutoSpeakModal';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
  DEFAULT_LEAVE_MESSAGE,
  DEFAULT_LEAVE_TITLE,
  evaluateDoctorSchedule,
  formatLeaveDateLabel,
  formatTimingList,
  formatVisitingSummary,
  getDepartmentLeaveState,
  getKolkataTimeParts,
  validateDepartmentLeave,
} from '../utils/visitingHours';

interface DepartmentsPageProps {
  departments: Department[];
  floors: Floor[];
  screens: Screen[];
  playlists: Playlist[];
  currentUser?: AuthUser | null;
  onRefresh: () => void;
  onNavigateToManageFloors?: () => void;
}

const getApiErrorMessage = (err: any, fallback: string): string => {
  return err?.response?.data?.message || err?.message || fallback;
};

export const DepartmentsPage: React.FC<DepartmentsPageProps> = ({
  departments,
  floors,
  screens,
  playlists,
  onRefresh,
  onNavigateToManageFloors,
}) => {
  const {
    user,
    can,
    canAny,
    filterAllowedDepartments,
    filterAllowedScreens,
    canAccessDepartment,
  } = usePermissions();
  const canCreateDept = can('departments.add');
  const canEditDept = canAny([
    'departments.basicInfo.edit',
    'departments.doctorName.edit',
    'departments.queueUrl.edit',
    'departments.floor.change',
    'departments.visitingTime.edit',
  ]);
  const canDeleteDept = can('departments.delete');
  const canViewDeptDetail = can('departments.detail.view');
  const canOpenQueueLink = can('departments.queueLink.open');
  const canCreateEditLeave = can('departments.leave.edit');
  const canEndLeave = canAny(['departments.leave.end', 'departments.leave.edit']);
  const canLeaveSection = canCreateEditLeave || canEndLeave;
  const canControlSound = can('screens.sound.control');
  const canSpeakTemplate = can('screens.speech.speakTemplate');
  const canMakeAnnouncement = can('screens.speech.makeAnnouncement');
  const canManageAutoSpeak = can('screens.speech.manageAutoSpeak');

  const visibleDepartments = useMemo(
    () => filterAllowedDepartments(departments),
    [filterAllowedDepartments, departments]
  );
  const visibleScreens = useMemo(
    () => filterAllowedScreens(screens),
    [filterAllowedScreens, screens]
  );
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [selectedDeptDetail, setSelectedDeptDetail] = useState<Department | null>(null);
  const [soundDept, setSoundDept] = useState<Department | null>(null);
  const [noticeSpeechDept, setNoticeSpeechDept] = useState<Department | null>(null);
  const [announcementDept, setAnnouncementDept] = useState<Department | null>(null);
  const [autoSpeakDept, setAutoSpeakDept] = useState<Department | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [pageError, setPageError] = useState<string | null>(null);

  // Doctor Leave modal state
  const [leaveDept, setLeaveDept] = useState<Department | null>(null);
  const [leaveFrom, setLeaveFrom] = useState('');
  const [leaveTill, setLeaveTill] = useState('');
  const [leaveTitle, setLeaveTitle] = useState(DEFAULT_LEAVE_TITLE);
  const [leaveMessage, setLeaveMessage] = useState(DEFAULT_LEAVE_MESSAGE);
  const [leaveShowTiming, setLeaveShowTiming] = useState(true);
  const [leaveTimingText, setLeaveTimingText] = useState('');
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (showAddModal && !canCreateDept) setShowAddModal(false);
    if (editingDept && (!canEditDept || !canAccessDepartment(editingDept.id))) setEditingDept(null);
    if (selectedDeptDetail && (!canViewDeptDetail || !canAccessDepartment(selectedDeptDetail.id))) {
      setSelectedDeptDetail(null);
    }
    if (leaveDept && (!canCreateEditLeave || !canAccessDepartment(leaveDept.id))) {
      setLeaveDept(null);
      setLeaveError(null);
    }
  }, [
    showAddModal,
    canCreateDept,
    editingDept,
    canEditDept,
    selectedDeptDetail,
    canViewDeptDetail,
    leaveDept,
    canCreateEditLeave,
    canAccessDepartment,
  ]);

  const getDepartmentScreens = (deptId: string): Screen[] => {
    return visibleScreens.filter((s) => s.departmentId === deptId);
  };

  const getAssignedPlaylistLabel = (dept: Department, deptScreens: Screen[]): string => {
    if (dept.defaultPlaylistId) {
      const match = playlists.find((p) => p.id === dept.defaultPlaylistId);
      return match ? match.name : dept.defaultPlaylistId;
    }

    const screenPlaylistIds = Array.from(
      new Set(deptScreens.map((s) => s.playlistId).filter((id): id is string => !!id && id !== 'PL-DEFAULT'))
    );
    if (screenPlaylistIds.length > 0) {
      const names = screenPlaylistIds.map((id) => playlists.find((p) => p.id === id)?.name || id);
      return names.join(', ');
    }

    const defaultPlaylist = playlists.find((p) => p.isDefault);
    if (defaultPlaylist && deptScreens.some((s) => s.playlistId === 'PL-DEFAULT')) {
      return defaultPlaylist.name;
    }

    return 'No playlist assigned';
  };

  const getQueueStatus = (dept: Department, deptScreens: Screen[]) => {
    if (!dept.defaultQueueUrl) {
      return { label: 'Not Configured', color: 'var(--text-muted)' };
    }
    if (deptScreens.length === 0) {
      return { label: 'No TVs Assigned', color: 'var(--text-muted)' };
    }
    if (deptScreens.some((s) => s.healthStatus === 'QUEUE_STALE')) {
      return { label: 'Queue Stale', color: 'var(--warning)' };
    }
    const onlineCount = deptScreens.filter((s) => s.connectionStatus === 'online').length;
    if (onlineCount > 0) {
      return { label: 'Active', color: '#0E805E' };
    }
    return { label: 'Offline', color: 'var(--danger)' };
  };

  const getScheduleBadge = (dept: Department, now: Date) => {
    const leaveState = getDepartmentLeaveState(dept, now);
    if (leaveState === 'ACTIVE') {
      const t = DOCTOR_NOTICE_THEMES.ON_LEAVE;
      return {
        label: 'On Leave',
        className: '',
        dot: '',
        style: {
          backgroundColor: t.cardBadgeBg,
          color: t.cardBadgeText,
          border: `1px solid ${t.cardBadgeBorder}`,
        },
        icon: 'leave' as const,
      };
    }
    if (!dept.scheduleEnabled) {
      return { label: 'Schedule Off', className: 'badge-neutral', dot: 'offline', style: undefined, icon: null };
    }
    const evalRes = evaluateDoctorSchedule(dept, now);
    if (evalRes.status === 'AVAILABLE') {
      return { label: 'Available', className: 'badge-online', dot: 'online', style: undefined, icon: null };
    }
    const t = DOCTOR_NOTICE_THEMES.OFF_HOURS;
    return {
      label: 'Outside Hours',
      className: '',
      dot: '',
      style: {
        backgroundColor: t.cardBadgeBg,
        color: t.cardBadgeText,
        border: `1px solid ${t.cardBadgeBorder}`,
      },
      icon: 'clock' as const,
    };
  };

  const openLeaveModal = (dept: Department, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setLeaveError(null);
    const todayIst = getKolkataTimeParts(new Date()).dateStr;
    const existingState = getDepartmentLeaveState(dept, new Date());
    const defaultTiming = formatVisitingSummary(dept.visitingDays, dept.visitingSlots);

    setLeaveDept(dept);
    if (existingState !== 'NONE') {
      setLeaveFrom(dept.leaveFrom || todayIst);
      setLeaveTill(dept.leaveTill || todayIst);
      setLeaveTitle(dept.leaveTitle || DEFAULT_LEAVE_TITLE);
      setLeaveMessage(dept.leaveMessage || DEFAULT_LEAVE_MESSAGE);
      setLeaveShowTiming(dept.leaveShowTiming !== false);
      setLeaveTimingText(dept.leaveTimingText || defaultTiming);
    } else {
      setLeaveFrom(todayIst);
      setLeaveTill('');
      setLeaveTitle(DEFAULT_LEAVE_TITLE);
      setLeaveMessage(DEFAULT_LEAVE_MESSAGE);
      setLeaveShowTiming(true);
      setLeaveTimingText(defaultTiming);
    }
  };

  const handleSaveLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveDept) return;
    setLeaveError(null);

    const check = validateDepartmentLeave({
      leaveFrom,
      leaveTill,
      leaveMessage,
    });
    if (!check.valid) {
      setLeaveError(check.error || 'Invalid leave details.');
      return;
    }

    setLeaveSaving(true);
    try {
      const res = await api.patch(`/departments/${leaveDept.id}`, {
        leaveEnabled: true,
        leaveFrom: leaveFrom.trim(),
        leaveTill: leaveTill.trim(),
        leaveTitle: leaveTitle.trim() || DEFAULT_LEAVE_TITLE,
        leaveMessage: leaveMessage.trim(),
        leaveShowTiming,
        leaveTimingText: leaveTimingText.trim(),
      });
      if (!res.data?.success) {
        setLeaveError(res.data?.message || 'Failed to save doctor leave.');
        return;
      }
      if (selectedDeptDetail?.id === leaveDept.id && res.data.department) {
        setSelectedDeptDetail(res.data.department);
      }
      setLeaveDept(null);
      onRefresh();
    } catch (err: any) {
      setLeaveError(getApiErrorMessage(err, 'Failed to save doctor leave.'));
    } finally {
      setLeaveSaving(false);
    }
  };

  const handleEndLeave = async (dept: Department) => {
    setPageError(null);
    if (!confirm(`End leave for ${dept.doctorName || dept.name} now?`)) return;
    try {
      const res = await api.patch(`/departments/${dept.id}`, {
        leaveEnabled: false,
        leaveFrom: null,
        leaveTill: null,
      });
      if (!res.data?.success) {
        setPageError(res.data?.message || 'Failed to end doctor leave.');
        return;
      }
      if (selectedDeptDetail?.id === dept.id && res.data.department) {
        setSelectedDeptDetail(res.data.department);
      }
      onRefresh();
    } catch (err: any) {
      setPageError(getApiErrorMessage(err, 'Failed to end doctor leave.'));
    }
  };

  const handleLeaveToggleClick = (dept: Department, currentOn: boolean, e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentOn) {
      handleEndLeave(dept);
    } else {
      openLeaveModal(dept);
    }
  };

  const openAddModal = () => {
    setEditingDept(null);
    setShowAddModal(true);
  };

  const openEditModal = (dept: Department, e: React.MouseEvent) => {
    e.stopPropagation();
    setShowAddModal(false);
    setEditingDept(dept);
  };

  const handleDelete = async (id: string, deptName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setPageError(null);
    if (!confirm(`Are you sure you want to delete department: ${deptName}?`)) return;
    try {
      const res = await api.delete(`/departments/${id}`);
      if (!res.data?.success) {
        setPageError(res.data?.message || 'Failed to delete department.');
        return;
      }
      if (selectedDeptDetail?.id === id) {
        setSelectedDeptDetail(null);
      }
      onRefresh();
    } catch (err: any) {
      setPageError(getApiErrorMessage(err, 'Failed to delete department.'));
    }
  };

  const nowDate = new Date(nowTick);
  const selectedDeptScreens = selectedDeptDetail ? getDepartmentScreens(selectedDeptDetail.id) : [];

  const leavePreviewEval = leaveDept
    ? evaluateDoctorSchedule(
        {
          name: leaveDept.name,
          doctorName: leaveDept.doctorName,
          visitingDays: leaveDept.visitingDays,
          visitingSlots: leaveDept.visitingSlots,
          leaveEnabled: true,
          leaveFrom: getKolkataTimeParts(nowDate).dateStr,
          leaveTill: getKolkataTimeParts(nowDate).dateStr,
          leaveTitle: (leaveTitle.trim() || DEFAULT_LEAVE_TITLE)
            .replace(/\{from\}/g, formatLeaveDateLabel(leaveFrom, true) || 'From Date')
            .replace(/\{till\}/g, formatLeaveDateLabel(leaveTill, true) || 'Till Date'),
          leaveMessage: (leaveMessage.trim() || DEFAULT_LEAVE_MESSAGE)
            .replace(/\{from\}/g, formatLeaveDateLabel(leaveFrom, true) || 'From Date')
            .replace(/\{till\}/g, formatLeaveDateLabel(leaveTill, true) || 'Till Date'),
          leaveShowTiming,
          leaveTimingText: leaveTimingText.trim(),
        },
        nowDate
      )
    : null;

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Hospital Departments
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Manage medical divisions, assigned specialist doctors, visiting hours, queue URLs, and dedicated TV screens.
          </p>
        </div>

        {canCreateDept && (
          <button className="btn btn-primary" onClick={openAddModal}>
            <Plus size={15} />
            <span>Add Department</span>
          </button>
        )}
      </div>

      {pageError && (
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
            justifyContent: 'space-between',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertCircle size={16} />
            <span>{pageError}</span>
          </div>
          <button
            className="btn-ghost"
            onClick={() => setPageError(null)}
            style={{ padding: '2px', color: 'var(--danger)' }}
            aria-label="Dismiss error"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Department Cards Grid */}
      {visibleDepartments.length === 0 ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
          <Building2 size={38} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
          {!user?.isSuperAdmin ? (
            <>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                No departments assigned
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '380px', margin: '4px auto 0' }}>
                No departments/screens assigned. Contact your administrator.
              </p>
            </>
          ) : (
            <>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                No Departments Configured
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '380px', margin: '4px auto 16px' }}>
                Add a hospital department with its assigned doctor and HMS OPD queue URL to link TV displays.
              </p>
              {canCreateDept && (
                <button className="btn btn-primary btn-sm" onClick={openAddModal}>
                  <Plus size={14} />
                  <span>Add Department</span>
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: '18px',
          }}
        >
          {visibleDepartments.map((dept) => {
            const deptScreens = getDepartmentScreens(dept.id);
            const onlineCount = deptScreens.filter((s) => s.connectionStatus === 'online').length;
            const queueStatus = getQueueStatus(dept, deptScreens);
            const playlistLabel = getAssignedPlaylistLabel(dept, deptScreens);
            const scheduleBadge = getScheduleBadge(dept, nowDate);
            const leaveState = getDepartmentLeaveState(dept, nowDate);
            const isLeaveToggleOn = leaveState !== 'NONE';
            const timingText = dept.scheduleEnabled
              ? formatTimingList(dept.visitingSlots)
              : 'Not enforced';

            return (
              <div
                key={dept.id}
                className="card"
                onClick={() => { if (canViewDeptDetail) setSelectedDeptDetail(dept); }}
                style={{
                  cursor: canViewDeptDetail ? 'pointer' : 'default',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '14px',
                  padding: '20px',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                      <div
                        style={{
                          width: '36px',
                          height: '36px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--primary-subtle)',
                          color: 'var(--primary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Building2 size={18} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)', textTransform: 'uppercase' }}>
                          {dept.name}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                          {dept.floor || 'Unassigned'} • Code: {dept.code}
                        </div>
                      </div>
                    </div>

                    <span className={`badge ${scheduleBadge.className}`} style={scheduleBadge.style}>
                      {scheduleBadge.icon === 'leave' ? (
                        <CalendarOff size={11} />
                      ) : scheduleBadge.icon === 'clock' ? (
                        <Clock size={11} />
                      ) : (
                        <span className={`status-dot ${scheduleBadge.dot}`} />
                      )}
                      {scheduleBadge.label}
                    </span>
                  </div>

                  {/* Doctor & Details Box */}
                  <div
                    style={{
                      margin: '14px 0 0',
                      padding: '12px',
                      backgroundColor: 'var(--bg-main)',
                      borderRadius: 'var(--radius-sm)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      fontSize: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <User size={14} color="var(--primary)" />
                      <span
                        style={{
                          fontWeight: 600,
                          color: dept.doctorName ? 'var(--text-main)' : 'var(--text-muted)',
                        }}
                      >
                        {dept.doctorName || 'No doctor assigned'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', gap: '8px' }}>
                      <span>Visiting Time:</span>
                      <span
                        style={{
                          fontWeight: 600,
                          color: dept.scheduleEnabled ? 'var(--dark)' : 'var(--text-muted)',
                          textAlign: 'right',
                        }}
                      >
                        {timingText}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                      <span>Assigned TVs:</span>
                      <span style={{ fontWeight: 600, color: deptScreens.length > 0 ? 'var(--dark)' : 'var(--text-muted)' }}>
                        {deptScreens.length === 0
                          ? 'No TVs assigned'
                          : `${deptScreens.length} TV${deptScreens.length === 1 ? '' : 's'} (${onlineCount} online)`}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                      <span>Queue Status:</span>
                      <span style={{ fontWeight: 600, color: queueStatus.color }}>{queueStatus.label}</span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', gap: '8px' }}>
                      <span>Active Playlist:</span>
                      <span
                        style={{
                          fontWeight: 600,
                          color: playlistLabel === 'No playlist assigned' ? 'var(--text-muted)' : 'var(--primary)',
                          textAlign: 'right',
                        }}
                      >
                        {playlistLabel}
                      </span>
                    </div>

                    {/* Doctor Leave Controls */}
                    {canLeaveSection && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          marginTop: '4px',
                          paddingTop: '8px',
                          borderTop: '1px solid var(--border)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontWeight: 600, color: 'var(--dark)' }}>On Leave</span>
                          {(isLeaveToggleOn ? canEndLeave : canCreateEditLeave) && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isLeaveToggleOn}
                              onClick={(e) => handleLeaveToggleClick(dept, isLeaveToggleOn, e)}
                              style={{
                                width: '40px',
                                height: '22px',
                                borderRadius: '999px',
                                border: 'none',
                                padding: '2px',
                                cursor: 'pointer',
                                backgroundColor: isLeaveToggleOn ? 'var(--primary)' : '#CBD5E1',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: isLeaveToggleOn ? 'flex-end' : 'flex-start',
                                transition: 'background-color 0.15s ease',
                              }}
                              title={isLeaveToggleOn ? 'Turn off to end leave immediately' : 'Schedule or activate doctor leave'}
                            >
                              <span
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  borderRadius: '50%',
                                  backgroundColor: '#FFFFFF',
                                  boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                                }}
                              />
                            </button>
                          )}
                        </div>

                        {leaveState !== 'NONE' && (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span
                              className={`badge ${leaveState === 'ACTIVE' ? '' : 'badge-warning'}`}
                              style={
                                leaveState === 'ACTIVE'
                                  ? {
                                      fontSize: '10px',
                                      backgroundColor: DOCTOR_NOTICE_THEMES.ON_LEAVE.cardBadgeBg,
                                      color: DOCTOR_NOTICE_THEMES.ON_LEAVE.cardBadgeText,
                                      border: `1px solid ${DOCTOR_NOTICE_THEMES.ON_LEAVE.cardBadgeBorder}`,
                                    }
                                  : { fontSize: '10px' }
                              }
                            >
                              {leaveState === 'ACTIVE' && <CalendarOff size={10} />}
                              {leaveState === 'ACTIVE'
                                ? `On Leave till ${formatLeaveDateLabel(dept.leaveTill, false)}`
                                : `Leave Scheduled from ${formatLeaveDateLabel(dept.leaveFrom, false)}`}
                            </span>
                            {canCreateEditLeave && (
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={(e) => openLeaveModal(dept, e)}
                                style={{ padding: '2px 8px', fontSize: '11px' }}
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                {(canEditDept || canDeleteDept || canViewDeptDetail || canControlSound || canSpeakTemplate || canMakeAnnouncement || canManageAutoSpeak) && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '8px',
                      paddingTop: '12px',
                      borderTop: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {canEditDept && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => openEditModal(dept, e)}
                          title="Edit Department"
                          aria-label="Edit Department"
                        >
                          <Edit2 size={13} />
                        </button>
                      )}

                      {canDeleteDept && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => handleDelete(dept.id, dept.name, e)}
                          title="Delete Department"
                          aria-label="Delete Department"
                        >
                          <Trash2 size={13} color="var(--danger)" />
                        </button>
                      )}

                      {canControlSound && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSoundDept(dept);
                          }}
                          title="Control TV Sound in Department"
                          aria-label="Control TV Sound in Department"
                        >
                          <Volume2 size={13} />
                        </button>
                      )}

                      {canSpeakTemplate && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setNoticeSpeechDept(dept);
                          }}
                          title="Preview / Edit / Speak Doctor Notice Announcement"
                          aria-label="Preview / Edit / Speak Doctor Notice Announcement"
                          style={{ color: 'var(--success)', borderColor: 'var(--success)' }}
                        >
                          <FileText size={13} />
                        </button>
                      )}

                      {canMakeAnnouncement && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAnnouncementDept(dept);
                          }}
                          title="Make Announcement in Department"
                          aria-label="Make Announcement in Department"
                          style={{ color: 'var(--primary)', borderColor: 'var(--primary)' }}
                        >
                          <Megaphone size={13} />
                        </button>
                      )}

                      {canManageAutoSpeak && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAutoSpeakDept(dept);
                          }}
                          title="Department Auto-Speak Settings"
                          aria-label="Department Auto-Speak Settings"
                          style={{ color: 'var(--info, #3b82f6)', borderColor: 'var(--info, #3b82f6)' }}
                        >
                          <Radio size={13} />
                        </button>
                      )}
                    </div>

                    {canViewDeptDetail && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSelectedDeptDetail(dept)}
                      >
                        <Sliders size={13} />
                        <span>Manage</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Department Detail Modal / Drawer */}
      <ErrorBoundary
        isModal
        resetKey={`dept-detail-${selectedDeptDetail?.id || 'none'}`}
        scopeLabel="Department Detail"
        onClose={() => setSelectedDeptDetail(null)}
      >
      {selectedDeptDetail && (
        <div className="modal-overlay" onClick={() => setSelectedDeptDetail(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '600px' }}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Building2 size={20} color="var(--primary)" />
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                  {selectedDeptDetail.name} — Department Detail
                </h3>
              </div>
              <button
                className="btn-ghost"
                onClick={() => setSelectedDeptDetail(null)}
                style={{ padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div
                style={{
                  padding: '14px',
                  backgroundColor: 'var(--bg-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  fontSize: '13px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Department Code:</span>
                  <span style={{ fontWeight: 600, color: 'var(--dark)' }}>{selectedDeptDetail.code}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Floor Location:</span>
                  <span style={{ fontWeight: 600, color: 'var(--dark)' }}>
                    {selectedDeptDetail.floor || 'Unassigned'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Specialist Doctor:</span>
                  <span
                    style={{
                      fontWeight: 600,
                      color: selectedDeptDetail.doctorName ? 'var(--dark)' : 'var(--text-muted)',
                    }}
                  >
                    {selectedDeptDetail.doctorName || 'No doctor assigned'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Visiting Schedule:</span>
                  {(() => {
                    const badge = getScheduleBadge(selectedDeptDetail, nowDate);
                    return (
                      <span className={`badge ${badge.className}`}>
                        <span className={`status-dot ${badge.dot}`} />
                        {badge.label}
                      </span>
                    );
                  })()}
                </div>
                {selectedDeptDetail.scheduleEnabled && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Timings (IST):</span>
                    <span style={{ fontWeight: 600, color: 'var(--dark)', textAlign: 'right' }}>
                      {formatTimingList(selectedDeptDetail.visitingSlots)}
                    </span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Assigned Playlist:</span>
                  <span
                    style={{
                      fontWeight: 600,
                      color:
                        getAssignedPlaylistLabel(selectedDeptDetail, selectedDeptScreens) === 'No playlist assigned'
                          ? 'var(--text-muted)'
                          : 'var(--primary)',
                      textAlign: 'right',
                    }}
                  >
                    <ListVideo size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: '5px' }} />
                    {getAssignedPlaylistLabel(selectedDeptDetail, selectedDeptScreens)}
                  </span>
                </div>
              </div>

              <div>
                <label className="form-label">Doctor OPD Queue URL</label>
                {selectedDeptDetail.defaultQueueUrl ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      backgroundColor: '#FFFFFF',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12px',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {selectedDeptDetail.defaultQueueUrl}
                    </span>
                    {canOpenQueueLink && (
                      <a
                        href={selectedDeptDetail.defaultQueueUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-outline btn-sm"
                        style={{ padding: '3px 8px', fontSize: '11px', flexShrink: 0, marginLeft: '8px' }}
                      >
                        <span>Visit</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                ) : (
                  <div
                    style={{
                      padding: '10px 12px',
                      backgroundColor: 'var(--bg-main)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    No queue URL configured.
                  </div>
                )}
              </div>

              <div>
                <label className="form-label">Assigned Screen Displays ({selectedDeptScreens.length})</label>
                {selectedDeptScreens.length === 0 ? (
                  <div
                    style={{
                      padding: '12px',
                      backgroundColor: 'var(--bg-main)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    No TV screens are assigned to this department yet.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {selectedDeptScreens.map((scr) => {
                      const isOnline = scr.connectionStatus === 'online';
                      return (
                        <div
                          key={scr.id}
                          style={{
                            padding: '10px 12px',
                            backgroundColor: 'var(--bg-main)',
                            border: '1px solid var(--border)',
                            borderRadius: 'var(--radius-sm)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            fontSize: '12px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <Tv size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, color: 'var(--dark)' }}>{scr.name}</div>
                              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                                {scr.id} • {scr.location || 'Location not set'}
                              </div>
                            </div>
                          </div>
                          <span className={`badge ${isOnline ? 'badge-online' : 'badge-offline'}`}>
                            <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                            {isOnline ? 'Online' : 'Offline'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div
              className="modal-footer"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {canControlSound && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setSoundDept(selectedDeptDetail)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Volume2 size={13} />
                    <span>TV Sound</span>
                  </button>
                )}

                {canSpeakTemplate && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setNoticeSpeechDept(selectedDeptDetail)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--success)', borderColor: 'var(--success)' }}
                  >
                    <FileText size={13} />
                    <span>Notice Speech</span>
                  </button>
                )}

                {canMakeAnnouncement && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setAnnouncementDept(selectedDeptDetail)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--primary)', borderColor: 'var(--primary)' }}
                  >
                    <Megaphone size={13} />
                    <span>Announce</span>
                  </button>
                )}

                {canManageAutoSpeak && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setAutoSpeakDept(selectedDeptDetail)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--info, #3b82f6)', borderColor: 'var(--info, #3b82f6)' }}
                  >
                    <Radio size={13} />
                    <span>Auto-Speak</span>
                  </button>
                )}
              </div>
              <button
                className="btn btn-outline btn-sm"
                onClick={() => setSelectedDeptDetail(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* Shared Add / Edit Department Modal */}
      <ErrorBoundary
        isModal
        resetKey={`dept-form-${editingDept?.id || (showAddModal ? 'new' : 'none')}`}
        scopeLabel="Department Form"
        onClose={() => {
          setShowAddModal(false);
          setEditingDept(null);
        }}
      >
      <DepartmentFormModal
        isOpen={showAddModal || editingDept !== null}
        editingDept={editingDept}
        floors={floors}
        onClose={() => {
          setShowAddModal(false);
          setEditingDept(null);
        }}
        onSaved={(savedDept) => {
          if (savedDept && selectedDeptDetail?.id === savedDept.id) {
            setSelectedDeptDetail(savedDept);
          }
          onRefresh();
        }}
        onNavigateToManageFloors={onNavigateToManageFloors}
      />
      </ErrorBoundary>

      {/* Doctor Leave Modal */}
      <ErrorBoundary
        isModal
        resetKey={`dept-leave-${leaveDept?.id || 'none'}`}
        scopeLabel="Doctor Leave"
        onClose={() => {
          setLeaveDept(null);
          setLeaveError(null);
        }}
      >
      {leaveDept && (
        <div
          className="modal-overlay"
          onClick={() => {
            setLeaveDept(null);
            setLeaveError(null);
          }}
        >
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                  Doctor Leave — {leaveDept.name}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {leaveDept.doctorName || 'Assigned Doctor'} • Active 00:00 IST on From date through 23:59 IST on Till date
                </p>
              </div>
              <button
                className="btn-ghost"
                onClick={() => {
                  setLeaveDept(null);
                  setLeaveError(null);
                }}
                style={{ padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveLeave}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {leaveError && (
                  <div
                    style={{
                      padding: '10px 12px',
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
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{leaveError}</span>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">From Date</label>
                    <input
                      type="date"
                      className="form-input"
                      value={leaveFrom}
                      onChange={(e) => setLeaveFrom(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Till Date (Inclusive)</label>
                    <input
                      type="date"
                      className="form-input"
                      value={leaveTill}
                      onChange={(e) => setLeaveTill(e.target.value)}
                      min={leaveFrom || getKolkataTimeParts(nowDate).dateStr}
                      required
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Leave Title</label>
                  <input
                    type="text"
                    className="form-input"
                    value={leaveTitle}
                    onChange={(e) => setLeaveTitle(e.target.value)}
                    placeholder={DEFAULT_LEAVE_TITLE}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Leave Message (Hindi or English, multi-line supported)</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    value={leaveMessage}
                    onChange={(e) => setLeaveMessage(e.target.value)}
                    placeholder={DEFAULT_LEAVE_MESSAGE}
                    required
                  />
                  <div
                    style={{
                      marginTop: '6px',
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: '#FAF8FC',
                      border: '1px solid var(--border)',
                      fontSize: '11px',
                      color: 'var(--text-secondary)',
                      lineHeight: 1.5,
                    }}
                  >
                    <strong>Placeholders:</strong>{' '}
                    <code>{'{doctor}'}</code>, <code>{'{department}'}</code>, <code>{'{from}'}</code>,{' '}
                    <code>{'{till}'}</code>, <code>{'{timing}'}</code>
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border)',
                    backgroundColor: '#FAF8FC',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      fontSize: '13px',
                      fontWeight: 600,
                      color: 'var(--dark)',
                    }}
                  >
                    <span>Show visiting time on TV</span>
                    <input
                      type="checkbox"
                      checked={leaveShowTiming}
                      onChange={(e) => setLeaveShowTiming(e.target.checked)}
                      style={{ width: '17px', height: '17px', accentColor: 'var(--primary)' }}
                    />
                  </label>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Visiting Time</label>
                    <input
                      type="text"
                      className="form-input"
                      value={leaveTimingText}
                      onChange={(e) => setLeaveTimingText(e.target.value)}
                      placeholder="e.g. Mon-Sat, 10:00 AM - 2:00 PM"
                    />
                  </div>
                </div>

                {/* Live TV Preview */}
                {leavePreviewEval && (() => {
                  const theme = DOCTOR_NOTICE_THEMES.ON_LEAVE;
                  return (
                  <div>
                    <label className="form-label">Live Leave TV Preview</label>
                    <div
                      style={{
                        background: theme.backgroundGradient,
                        borderRadius: 'var(--radius-md)',
                        padding: '16px',
                        textAlign: 'center',
                        border: `1.5px solid ${theme.cardBorder}`,
                        fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: theme.cardBackground,
                          border: `1px solid ${theme.cardBorder}`,
                          borderRadius: '14px',
                          padding: '18px',
                          boxShadow: theme.cardShadow,
                          color: theme.titleColor,
                        }}
                      >
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            backgroundColor: theme.pillBackground,
                            border: `1px solid ${theme.pillBorder}`,
                            color: theme.pillText,
                            fontSize: '11px',
                            fontWeight: 700,
                            marginBottom: '10px',
                          }}
                        >
                          <CalendarOff size={12} color={theme.iconColor} />
                          <span>
                            {leaveDept.name}
                            {leaveDept.doctorName ? ` • ${leaveDept.doctorName}` : ''}
                          </span>
                        </div>
                        <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px', color: theme.titleColor }}>
                          {leavePreviewEval.title}
                        </div>
                        <div
                          style={{
                            fontSize: '13px',
                            lineHeight: 1.55,
                            color: theme.messageColor,
                            whiteSpace: 'pre-line',
                            maxWidth: '460px',
                            margin: '0 auto',
                          }}
                        >
                          {leavePreviewEval.message}
                        </div>
                        {leaveShowTiming && leavePreviewEval.timing && (
                          <div
                            style={{
                              marginTop: '14px',
                              padding: '10px 14px',
                              borderRadius: '10px',
                              backgroundColor: theme.timingBoxBackground,
                              border: `1px solid ${theme.timingBoxBorder}`,
                              fontSize: '12px',
                              color: theme.timingValueColor,
                            }}
                          >
                            <div style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em', color: theme.timingLabelColor, fontWeight: 700 }}>
                              Regular Visiting Hours
                            </div>
                            <div style={{ fontWeight: 600, marginTop: '2px', color: theme.timingValueColor }}>{leavePreviewEval.timing}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  );
                })()}
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setLeaveDept(null);
                    setLeaveError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={leaveSaving}>
                  {leaveSaving ? 'Saving...' : 'Save Leave'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`dept-sound-${soundDept?.id || 'none'}`}
        scopeLabel="Department Sound Control"
        onClose={() => setSoundDept(null)}
      >
      {soundDept && (
        <BulkSoundModal
          key={`sound-${soundDept.id}`}
          isOpen={!!soundDept}
          targetType="department"
          targetId={soundDept.id}
          targetName={soundDept.name}
          screens={visibleScreens}
          onClose={() => setSoundDept(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`dept-notice-speech-${noticeSpeechDept?.id || 'none'}`}
        scopeLabel="Doctor Notice Speech"
        onClose={() => setNoticeSpeechDept(null)}
      >
      {noticeSpeechDept && (
        <NoticeSpeechModal
          key={`notice-${noticeSpeechDept.id}`}
          isOpen={!!noticeSpeechDept}
          departmentId={noticeSpeechDept.id}
          departmentName={noticeSpeechDept.name}
          screens={visibleScreens}
          onClose={() => setNoticeSpeechDept(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`dept-announce-${announcementDept?.id || 'none'}`}
        scopeLabel="Department Announcement"
        onClose={() => setAnnouncementDept(null)}
      >
      {announcementDept && (
        <AnnouncementModal
          key={`announce-${announcementDept.id}`}
          isOpen={!!announcementDept}
          targetType="department"
          targetId={announcementDept.id}
          targetName={announcementDept.name}
          screens={visibleScreens}
          onClose={() => setAnnouncementDept(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`dept-autospeak-${autoSpeakDept?.id || 'none'}`}
        scopeLabel="Department Auto-Speak"
        onClose={() => setAutoSpeakDept(null)}
      >
      {autoSpeakDept && (
        <AutoSpeakModal
          key={`autospeak-${autoSpeakDept.id}`}
          isOpen={!!autoSpeakDept}
          targetType="department"
          targetId={autoSpeakDept.id}
          targetName={autoSpeakDept.name}
          screens={visibleScreens}
          onClose={() => setAutoSpeakDept(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>
    </div>
  );
};
