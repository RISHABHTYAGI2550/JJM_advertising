import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { Department, Playlist, Screen, VisitingSlot } from '../types';
import { api } from '../services/api';
import {
  DAY_OPTIONS,
  DEFAULT_LEAVE_MESSAGE,
  DEFAULT_LEAVE_TITLE,
  DEFAULT_OFF_HOURS_MESSAGE,
  DEFAULT_OFF_HOURS_TITLE,
  DEFAULT_VISITING_DAYS,
  DEFAULT_VISITING_SLOTS,
  evaluateDoctorSchedule,
  formatLeaveDateLabel,
  formatTimingList,
  formatVisitingSummary,
  getDepartmentLeaveState,
  getKolkataTimeParts,
  validateDepartmentLeave,
  validateDepartmentSchedule,
} from '../utils/visitingHours';

interface DepartmentsPageProps {
  departments: Department[];
  screens: Screen[];
  playlists: Playlist[];
  onRefresh: () => void;
}

const getApiErrorMessage = (err: any, fallback: string): string => {
  return err?.response?.data?.message || err?.message || fallback;
};

export const DepartmentsPage: React.FC<DepartmentsPageProps> = ({
  departments,
  screens,
  playlists,
  onRefresh,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [selectedDeptDetail, setSelectedDeptDetail] = useState<Department | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Form states for Add/Edit
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [floor, setFloor] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [description, setDescription] = useState('');
  const [defaultQueueUrl, setDefaultQueueUrl] = useState('');

  // Visiting Time states
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [visitingDays, setVisitingDays] = useState<number[]>(DEFAULT_VISITING_DAYS);
  const [visitingSlots, setVisitingSlots] = useState<VisitingSlot[]>(DEFAULT_VISITING_SLOTS);
  const [offHoursTitle, setOffHoursTitle] = useState(DEFAULT_OFF_HOURS_TITLE);
  const [offHoursMessage, setOffHoursMessage] = useState(DEFAULT_OFF_HOURS_MESSAGE);

  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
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

  const getDepartmentScreens = (deptId: string): Screen[] => {
    return screens.filter((s) => s.departmentId === deptId);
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
      return { label: 'On Leave', className: 'badge-offline', dot: 'offline' };
    }
    if (!dept.scheduleEnabled) {
      return { label: 'Schedule Off', className: 'badge-neutral', dot: 'offline' };
    }
    const evalRes = evaluateDoctorSchedule(dept, now);
    if (evalRes.status === 'AVAILABLE') {
      return { label: 'Available', className: 'badge-online', dot: 'online' };
    }
    return { label: 'Outside Hours', className: 'badge-warning', dot: 'warning' };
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
    setFormError(null);
    setName('');
    setCode('');
    setFloor('1st Floor');
    setDoctorName('');
    setDescription('');
    setDefaultQueueUrl('');
    setScheduleEnabled(false);
    setVisitingDays([...DEFAULT_VISITING_DAYS]);
    setVisitingSlots(DEFAULT_VISITING_SLOTS.map((s) => ({ ...s })));
    setOffHoursTitle(DEFAULT_OFF_HOURS_TITLE);
    setOffHoursMessage(DEFAULT_OFF_HOURS_MESSAGE);
    setShowAddModal(true);
  };

  const openEditModal = (dept: Department, e: React.MouseEvent) => {
    e.stopPropagation();
    setFormError(null);
    setEditingDept(dept);
    setName(dept.name);
    setCode(dept.code);
    setFloor(dept.floor || '');
    setDoctorName(dept.doctorName || '');
    setDescription(dept.description || '');
    setDefaultQueueUrl(dept.defaultQueueUrl || '');
    setScheduleEnabled(Boolean(dept.scheduleEnabled));
    setVisitingDays(dept.visitingDays?.length ? [...dept.visitingDays] : [...DEFAULT_VISITING_DAYS]);
    setVisitingSlots(
      dept.visitingSlots?.length
        ? dept.visitingSlots.map((s) => ({ ...s }))
        : DEFAULT_VISITING_SLOTS.map((s) => ({ ...s }))
    );
    setOffHoursTitle(dept.offHoursTitle || DEFAULT_OFF_HOURS_TITLE);
    setOffHoursMessage(dept.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE);
  };

  const toggleVisitingDay = (dayVal: number) => {
    setVisitingDays((prev) =>
      prev.includes(dayVal) ? prev.filter((d) => d !== dayVal) : [...prev, dayVal]
    );
  };

  const handleToggleSchedule = (enabled: boolean) => {
    setScheduleEnabled(enabled);
    if (enabled && visitingSlots.length === 0) {
      setVisitingSlots(DEFAULT_VISITING_SLOTS.map((s) => ({ ...s })));
    }
    if (enabled && visitingDays.length === 0) {
      setVisitingDays([...DEFAULT_VISITING_DAYS]);
    }
  };

  const updateSlotField = (index: number, field: 'start' | 'end', value: string) => {
    setVisitingSlots((prev) => prev.map((slot, idx) => (idx === index ? { ...slot, [field]: value } : slot)));
  };

  const addSlotRow = () => {
    if (visitingSlots.length >= 3) return;
    const lastEnd = visitingSlots[visitingSlots.length - 1]?.end || '14:00';
    const nextStart = lastEnd < '17:00' ? '17:00' : '18:00';
    const nextEnd = nextStart === '17:00' ? '20:00' : '21:00';
    setVisitingSlots((prev) => [...prev, { start: nextStart, end: nextEnd }]);
  };

  const removeSlotRow = (index: number) => {
    setVisitingSlots((prev) => prev.filter((_, idx) => idx !== index));
  };

  const buildPayload = () => ({
    name: name.trim(),
    code: code.trim(),
    floor: floor.trim(),
    doctorName: doctorName.trim(),
    description: description.trim(),
    defaultQueueUrl: defaultQueueUrl.trim(),
    scheduleEnabled,
    visitingDays,
    visitingSlots,
    offHoursTitle: offHoursTitle.trim() || DEFAULT_OFF_HOURS_TITLE,
    offHoursMessage: offHoursMessage.trim(),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const check = validateDepartmentSchedule({
      scheduleEnabled,
      visitingDays,
      visitingSlots,
      offHoursMessage,
    });
    if (!check.valid) {
      setFormError(check.error || 'Invalid visiting schedule.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/departments', buildPayload());
      if (!res.data?.success) {
        setFormError(res.data?.message || 'Failed to create department.');
        return;
      }
      setShowAddModal(false);
      onRefresh();
    } catch (err: any) {
      setFormError(getApiErrorMessage(err, 'Failed to create department.'));
    } finally {
      setLoading(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDept) return;
    setFormError(null);
    const check = validateDepartmentSchedule({
      scheduleEnabled,
      visitingDays,
      visitingSlots,
      offHoursMessage,
    });
    if (!check.valid) {
      setFormError(check.error || 'Invalid visiting schedule.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.patch(`/departments/${editingDept.id}`, buildPayload());
      if (!res.data?.success) {
        setFormError(res.data?.message || 'Failed to update department.');
        return;
      }
      if (selectedDeptDetail?.id === editingDept.id && res.data.department) {
        setSelectedDeptDetail(res.data.department);
      }
      setEditingDept(null);
      onRefresh();
    } catch (err: any) {
      setFormError(getApiErrorMessage(err, 'Failed to update department.'));
    } finally {
      setLoading(false);
    }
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

  const livePreviewEval = evaluateDoctorSchedule(
    {
      name: name.trim() || 'Department',
      doctorName: doctorName.trim() || 'Doctor',
      scheduleEnabled: true,
      visitingDays,
      visitingSlots,
      offHoursTitle: offHoursTitle.trim() || DEFAULT_OFF_HOURS_TITLE,
      offHoursMessage: offHoursMessage.trim() || DEFAULT_OFF_HOURS_MESSAGE,
    },
    nowDate
  );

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

        <button className="btn btn-primary" onClick={openAddModal}>
          <Plus size={15} />
          <span>Add Department</span>
        </button>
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
      {departments.length === 0 ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
          <Building2 size={38} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
            No Departments Configured
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '380px', margin: '4px auto 16px' }}>
            Add a hospital department with its assigned doctor and HMS OPD queue URL to link TV displays.
          </p>
          <button className="btn btn-primary btn-sm" onClick={openAddModal}>
            <Plus size={14} />
            <span>Add Department</span>
          </button>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: '18px',
          }}
        >
          {departments.map((dept) => {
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
                onClick={() => setSelectedDeptDetail(dept)}
                style={{
                  cursor: 'pointer',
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
                          {dept.floor || 'Floor not set'} • Code: {dept.code}
                        </div>
                      </div>
                    </div>

                    <span className={`badge ${scheduleBadge.className}`}>
                      <span className={`status-dot ${scheduleBadge.dot}`} />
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
                      </div>

                      {leaveState !== 'NONE' && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <span
                            className={`badge ${leaveState === 'ACTIVE' ? 'badge-offline' : 'badge-warning'}`}
                            style={{ fontSize: '10px' }}
                          >
                            {leaveState === 'ACTIVE'
                              ? `On Leave till ${formatLeaveDateLabel(dept.leaveTill, false)}`
                              : `Leave Scheduled from ${formatLeaveDateLabel(dept.leaveFrom, false)}`}
                          </span>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => openLeaveModal(dept, e)}
                            style={{ padding: '2px 8px', fontSize: '11px' }}
                          >
                            Edit
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={(e) => openEditModal(dept, e)}
                      title="Edit Department"
                    >
                      <Edit2 size={13} />
                    </button>

                    <button
                      className="btn btn-outline btn-sm"
                      onClick={(e) => handleDelete(dept.id, dept.name, e)}
                      title="Delete Department"
                    >
                      <Trash2 size={13} color="var(--danger)" />
                    </button>
                  </div>

                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedDeptDetail(dept)}
                  >
                    <Sliders size={13} />
                    <span>Manage</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Department Detail Modal / Drawer */}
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
                    {selectedDeptDetail.floor || 'Floor not set'}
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

            <div className="modal-footer">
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

      {/* Add / Edit Department Modal */}
      {(showAddModal || editingDept) && (
        <div
          className="modal-overlay"
          onClick={() => {
            setShowAddModal(false);
            setEditingDept(null);
            setFormError(null);
          }}
        >
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
                {editingDept ? 'Edit Department' : 'Add New Department'}
              </h3>
              <button
                className="btn-ghost"
                onClick={() => {
                  setShowAddModal(false);
                  setEditingDept(null);
                  setFormError(null);
                }}
                style={{ padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={editingDept ? handleUpdate : handleCreate}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {formError && (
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
                    <span>{formError}</span>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Department Name</label>
                    <input
                      type="text"
                      className="form-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Cardiology OPD"
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Department Code</label>
                    <input
                      type="text"
                      className="form-input"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="e.g. DOC040"
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Doctor Name</label>
                    <input
                      type="text"
                      className="form-input"
                      value={doctorName}
                      onChange={(e) => setDoctorName(e.target.value)}
                      placeholder="Enter assigned doctor name"
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Floor Location</label>
                    <input
                      type="text"
                      className="form-input"
                      value={floor}
                      onChange={(e) => setFloor(e.target.value)}
                      placeholder="e.g. 2nd Floor, Wing B"
                      required
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Doctor OPD Queue URL</label>
                  <input
                    type="url"
                    className="form-input"
                    value={defaultQueueUrl}
                    onChange={(e) => setDefaultQueueUrl(e.target.value)}
                    placeholder="https://hms.jjmhospitalkashipur.com/qd/DOC038"
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Description (Optional)</label>
                  <textarea
                    className="form-textarea"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief description of the department..."
                  />
                </div>

                {/* Visiting Time Section */}
                <div
                  style={{
                    marginTop: '4px',
                    padding: '16px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid #E2D5E8',
                    backgroundColor: '#FAF8FC',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Clock size={16} color="var(--primary)" />
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>
                          Visiting Time
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                          Show an off-hours notice on department TVs outside doctor OPD hours (Asia/Kolkata).
                        </div>
                      </div>
                    </div>

                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        cursor: 'pointer',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: scheduleEnabled ? 'var(--primary)' : 'var(--text-secondary)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={scheduleEnabled}
                        onChange={(e) => handleToggleSchedule(e.target.checked)}
                        style={{ width: '17px', height: '17px', accentColor: 'var(--primary)' }}
                      />
                      <span>{scheduleEnabled ? 'Enabled' : 'Disabled'}</span>
                    </label>
                  </div>

                  {/* Visiting Days */}
                  <div>
                    <label className="form-label" style={{ marginBottom: '6px' }}>
                      Visiting Days
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {DAY_OPTIONS.map((day) => {
                        const active = visitingDays.includes(day.value);
                        return (
                          <label
                            key={day.value}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '5px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
                              backgroundColor: active ? 'var(--primary-subtle)' : '#FFFFFF',
                              color: active ? 'var(--primary)' : 'var(--text-secondary)',
                              fontSize: '12px',
                              fontWeight: active ? 600 : 500,
                              cursor: 'pointer',
                              userSelect: 'none',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={() => toggleVisitingDay(day.value)}
                              style={{ accentColor: 'var(--primary)' }}
                            />
                            <span>{day.short}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Visiting Time Slots (1 to 3) */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <label className="form-label" style={{ marginBottom: 0 }}>
                        Visiting Time Slots (1–3 slots, 24h picker)
                      </label>
                      {visitingSlots.length < 3 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={addSlotRow}
                          style={{ padding: '4px 10px', fontSize: '11px' }}
                        >
                          <Plus size={12} />
                          <span>Add Slot</span>
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {visitingSlots.map((slot, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            flexWrap: 'wrap',
                            padding: '8px 10px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid var(--border)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', minWidth: '44px' }}>
                            Slot {idx + 1}
                          </span>
                          <input
                            type="time"
                            className="form-input"
                            style={{ width: '130px', height: '34px' }}
                            value={slot.start}
                            onChange={(e) => updateSlotField(idx, 'start', e.target.value)}
                          />
                          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>to</span>
                          <input
                            type="time"
                            className="form-input"
                            style={{ width: '130px', height: '34px' }}
                            value={slot.end}
                            onChange={(e) => updateSlotField(idx, 'end', e.target.value)}
                          />
                          {(visitingSlots.length > 1 || !scheduleEnabled) && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => removeSlotRow(idx)}
                              title="Remove slot"
                              style={{ marginLeft: 'auto', padding: '4px 8px' }}
                            >
                              <Trash2 size={12} color="var(--danger)" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Off-hours Title & Message */}
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Off-Hours TV Title</label>
                    <input
                      type="text"
                      className="form-input"
                      value={offHoursTitle}
                      onChange={(e) => setOffHoursTitle(e.target.value)}
                      placeholder={DEFAULT_OFF_HOURS_TITLE}
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Off-Hours TV Message (Hindi or English, multi-line supported)</label>
                    <textarea
                      className="form-textarea"
                      rows={3}
                      value={offHoursMessage}
                      onChange={(e) => setOffHoursMessage(e.target.value)}
                      placeholder={DEFAULT_OFF_HOURS_MESSAGE}
                    />
                    <div
                      style={{
                        marginTop: '6px',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid var(--border)',
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.5,
                      }}
                    >
                      <strong>Placeholders:</strong>{' '}
                      <code>{'{doctor}'}</code> (doctor name),{' '}
                      <code>{'{department}'}</code> (department name),{' '}
                      <code>{'{timing}'}</code> (12-hour visiting slots),{' '}
                      <code>{'{next}'}</code> (next visiting day &amp; time).
                    </div>
                  </div>

                  {/* Live TV Preview */}
                  <div>
                    <label className="form-label">Live Off-Hours TV Preview</label>
                    <div
                      style={{
                        background: 'linear-gradient(135deg, #1E102E 0%, #4A2368 55%, #6B3A8A 100%)',
                        borderRadius: 'var(--radius-md)',
                        padding: '20px',
                        color: '#FFFFFF',
                        textAlign: 'center',
                        border: '2px solid #2B2836',
                        boxShadow: '0 8px 20px rgba(30, 16, 46, 0.25)',
                        fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
                      }}
                    >
                      <div
                        style={{
                          display: 'inline-block',
                          padding: '3px 10px',
                          borderRadius: '999px',
                          backgroundColor: 'rgba(255, 255, 255, 0.14)',
                          color: '#E9D5FF',
                          fontSize: '11px',
                          fontWeight: 600,
                          marginBottom: '10px',
                        }}
                      >
                        {name.trim() || 'Department'}{doctorName.trim() ? ` • ${doctorName.trim()}` : ''}
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px' }}>
                        {livePreviewEval.title}
                      </div>
                      <div
                        style={{
                          fontSize: '13px',
                          lineHeight: 1.55,
                          color: '#F3E8FF',
                          whiteSpace: 'pre-line',
                          maxWidth: '460px',
                          margin: '0 auto 12px',
                        }}
                      >
                        {livePreviewEval.message}
                      </div>
                      <div
                        style={{
                          fontSize: '11px',
                          color: '#D8B4FE',
                          borderTop: '1px solid rgba(255, 255, 255, 0.16)',
                          paddingTop: '8px',
                        }}
                      >
                        Visiting Hours: {livePreviewEval.timing} • Next Visit: {livePreviewEval.next}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingDept(null);
                    setFormError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={loading}
                >
                  {loading ? 'Saving...' : editingDept ? 'Save Changes' : 'Create Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Doctor Leave Modal */}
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
                {leavePreviewEval && (
                  <div>
                    <label className="form-label">Live Leave TV Preview</label>
                    <div
                      style={{
                        background: 'linear-gradient(135deg, #1E102E 0%, #4A2368 55%, #6B3A8A 100%)',
                        borderRadius: 'var(--radius-md)',
                        padding: '20px',
                        color: '#FFFFFF',
                        textAlign: 'center',
                        border: '2px solid #2B2836',
                        fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
                      }}
                    >
                      <div
                        style={{
                          display: 'inline-block',
                          padding: '3px 10px',
                          borderRadius: '999px',
                          backgroundColor: 'rgba(255, 255, 255, 0.14)',
                          color: '#E9D5FF',
                          fontSize: '11px',
                          fontWeight: 600,
                          marginBottom: '10px',
                        }}
                      >
                        {leaveDept.name}
                        {leaveDept.doctorName ? ` • ${leaveDept.doctorName}` : ''}
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px' }}>
                        {leavePreviewEval.title}
                      </div>
                      <div
                        style={{
                          fontSize: '13px',
                          lineHeight: 1.55,
                          color: '#F3E8FF',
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
                            backgroundColor: 'rgba(255, 255, 255, 0.12)',
                            border: '1px solid rgba(255, 255, 255, 0.22)',
                            fontSize: '12px',
                            color: '#F3E8FF',
                          }}
                        >
                          <div style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em', color: '#D8B4FE', fontWeight: 700 }}>
                            Regular Visiting Hours
                          </div>
                          <div style={{ fontWeight: 600, marginTop: '2px' }}>{leavePreviewEval.timing}</div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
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
    </div>
  );
};
