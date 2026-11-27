import React, { useEffect, useMemo, useState } from 'react';
import { AuthUser, Department, Floor, VisitingSlot } from '../types';
import { AlertCircle, Clock, Layers, Plus, Trash2, X } from 'lucide-react';
import { api } from '../services/api';
import {
  DAY_OPTIONS,
  DEFAULT_OFF_HOURS_MESSAGE,
  DEFAULT_OFF_HOURS_TITLE,
  DEFAULT_VISITING_DAYS,
  DEFAULT_VISITING_SLOTS,
  evaluateDoctorSchedule,
  validateDepartmentSchedule,
} from '../utils/visitingHours';
import { DOCTOR_NOTICE_THEMES } from '../utils/doctorThemes';
import { usePermissions } from '../context/PermissionContext';

export const UNASSIGNED_FLOOR_VALUE = '__UNASSIGNED__';

interface DepartmentFormModalProps {
  isOpen: boolean;
  editingDept: Department | null;
  floors: Floor[];
  currentUser?: AuthUser | null;
  onClose: () => void;
  onSaved: (department?: Department) => void;
  onNavigateToManageFloors?: () => void;
}

const getApiErrorMessage = (err: any, fallback: string): string => {
  return err?.response?.data?.message || err?.message || fallback;
};

export const DepartmentFormModal: React.FC<DepartmentFormModalProps> = ({
  isOpen,
  editingDept,
  floors,
  onClose,
  onSaved,
  onNavigateToManageFloors,
}) => {
  const { can, canAccessPage } = usePermissions();
  const canBasic = can('departments.basicInfo.edit');
  const canDoctorName = can('departments.doctorName.edit');
  const canChangeFloor = can('departments.floor.change');
  const canQueueUrl = can('departments.queueUrl.edit');
  const canVisitingHours = can('departments.visitingTime.edit');
  const canGoManageFloors = canAccessPage('floor-overview') && can('floorOverview.manageFloors.view');
  const hasAnyEditableSection = canBasic || canDoctorName || canChangeFloor || canQueueUrl || canVisitingHours;
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [floorChoice, setFloorChoice] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [description, setDescription] = useState('');
  const [defaultQueueUrl, setDefaultQueueUrl] = useState('');

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [visitingDays, setVisitingDays] = useState<number[]>(DEFAULT_VISITING_DAYS);
  const [visitingSlots, setVisitingSlots] = useState<VisitingSlot[]>(DEFAULT_VISITING_SLOTS);
  const [offHoursTitle, setOffHoursTitle] = useState(DEFAULT_OFF_HOURS_TITLE);
  const [offHoursMessage, setOffHoursMessage] = useState(DEFAULT_OFF_HOURS_MESSAGE);

  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && !hasAnyEditableSection) {
      onClose();
    }
  }, [isOpen, hasAnyEditableSection, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    if (editingDept) {
      setName(editingDept.name);
      setCode(editingDept.code);
      setFloorChoice(editingDept.floorId ? editingDept.floorId : UNASSIGNED_FLOOR_VALUE);
      setDoctorName(editingDept.doctorName || '');
      setDescription(editingDept.description || '');
      setDefaultQueueUrl(editingDept.defaultQueueUrl || '');
      setScheduleEnabled(Boolean(editingDept.scheduleEnabled));
      setVisitingDays(
        editingDept.visitingDays?.length ? [...editingDept.visitingDays] : [...DEFAULT_VISITING_DAYS]
      );
      setVisitingSlots(
        editingDept.visitingSlots?.length
          ? editingDept.visitingSlots.map((s) => ({ ...s }))
          : DEFAULT_VISITING_SLOTS.map((s) => ({ ...s }))
      );
      setOffHoursTitle(editingDept.offHoursTitle || DEFAULT_OFF_HOURS_TITLE);
      setOffHoursMessage(editingDept.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE);
    } else {
      setName('');
      setCode('');
      setFloorChoice('');
      setDoctorName('');
      setDescription('');
      setDefaultQueueUrl('');
      setScheduleEnabled(false);
      setVisitingDays([...DEFAULT_VISITING_DAYS]);
      setVisitingSlots(DEFAULT_VISITING_SLOTS.map((s) => ({ ...s })));
      setOffHoursTitle(DEFAULT_OFF_HOURS_TITLE);
      setOffHoursMessage(DEFAULT_OFF_HOURS_MESSAGE);
    }
  }, [isOpen, editingDept]);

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

  const livePreviewEval = useMemo(() => {
    return evaluateDoctorSchedule(
      {
        name: name.trim() || 'Department',
        doctorName: doctorName.trim() || 'Doctor',
        scheduleEnabled: true,
        visitingDays,
        visitingSlots,
        offHoursTitle: offHoursTitle.trim() || DEFAULT_OFF_HOURS_TITLE,
        offHoursMessage: offHoursMessage.trim() || DEFAULT_OFF_HOURS_MESSAGE,
      },
      new Date()
    );
  }, [name, doctorName, visitingDays, visitingSlots, offHoursTitle, offHoursMessage]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!hasAnyEditableSection) {
      setFormError('You do not have permission to edit any department fields.');
      return;
    }

    const payload: Record<string, any> = {};

    if (canBasic) {
      const nextName = name.trim();
      const nextCode = code.trim();
      const nextDesc = description.trim();
      if (!editingDept || nextName !== editingDept.name) payload.name = nextName;
      if (!editingDept || nextCode.toUpperCase() !== editingDept.code) payload.code = nextCode;
      if (!editingDept || nextDesc !== (editingDept.description || '')) payload.description = nextDesc;
    }
    if (canDoctorName) {
      const nextDoc = doctorName.trim();
      if (!editingDept || nextDoc !== (editingDept.doctorName || '')) payload.doctorName = nextDoc;
    }
    if (canChangeFloor) {
      if (!floorChoice) {
        setFormError('Please select a floor or Unassigned.');
        return;
      }

      const resolvedFloorId = floorChoice === UNASSIGNED_FLOOR_VALUE ? null : floorChoice;
      if (resolvedFloorId !== null && !floors.some((f) => f.id === resolvedFloorId)) {
        setFormError('Selected floor no longer exists. Please choose another floor or Unassigned.');
        return;
      }
      if (!editingDept || resolvedFloorId !== (editingDept.floorId ?? null)) {
        payload.floorId = resolvedFloorId;
      }
    }

    if (canQueueUrl) {
      const nextUrl = defaultQueueUrl.trim();
      if (!editingDept || nextUrl !== editingDept.defaultQueueUrl) {
        payload.defaultQueueUrl = nextUrl;
      }
    }

    if (canVisitingHours) {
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
      const nextTitle = offHoursTitle.trim() || DEFAULT_OFF_HOURS_TITLE;
      const nextMsg = offHoursMessage.trim();
      const origDays = editingDept?.visitingDays || DEFAULT_VISITING_DAYS;
      const origSlots = editingDept?.visitingSlots || DEFAULT_VISITING_SLOTS;
      if (!editingDept || Boolean(scheduleEnabled) !== Boolean(editingDept.scheduleEnabled)) {
        payload.scheduleEnabled = scheduleEnabled;
      }
      if (!editingDept || JSON.stringify(visitingDays) !== JSON.stringify(origDays)) {
        payload.visitingDays = visitingDays;
      }
      if (!editingDept || JSON.stringify(visitingSlots) !== JSON.stringify(origSlots)) {
        payload.visitingSlots = visitingSlots;
      }
      if (!editingDept || nextTitle !== (editingDept.offHoursTitle || DEFAULT_OFF_HOURS_TITLE)) {
        payload.offHoursTitle = nextTitle;
      }
      if (!editingDept || nextMsg !== (editingDept.offHoursMessage || DEFAULT_OFF_HOURS_MESSAGE)) {
        payload.offHoursMessage = nextMsg;
      }
    }

    if (editingDept && Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    setLoading(true);
    try {
      if (editingDept) {
        const res = await api.patch(`/departments/${editingDept.id}`, payload);
        if (!res.data?.success) {
          setFormError(res.data?.message || 'Failed to update department.');
          return;
        }
        onSaved(res.data.department);
      } else {
        const res = await api.post('/departments', payload);
        if (!res.data?.success) {
          setFormError(res.data?.message || 'Failed to create department.');
          return;
        }
        onSaved(res.data.department);
      }
      onClose();
    } catch (err: any) {
      setFormError(
        getApiErrorMessage(err, editingDept ? 'Failed to update department.' : 'Failed to create department.')
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px' }}>
        <div className="modal-header">
          <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>
            {editingDept ? 'Edit Department' : 'Add New Department'}
          </h3>
          <button type="button" className="btn-ghost" onClick={onClose} style={{ padding: '4px' }}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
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

            {canBasic && (
            <>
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
            </>
            )}

            {(canDoctorName || canChangeFloor) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
              {canDoctorName && (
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
              )}

              {canChangeFloor && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Floor Location</label>
                <select
                  className="form-select"
                  value={floorChoice}
                  onChange={(e) => setFloorChoice(e.target.value)}
                  aria-label="Floor Location"
                >
                  <option value="">-- Select Floor --</option>
                  {floors.map((fl) => (
                    <option key={fl.id} value={fl.id}>
                      {fl.name}
                    </option>
                  ))}
                  <option value={UNASSIGNED_FLOOR_VALUE}>Unassigned</option>
                </select>
                {floors.length === 0 && canGoManageFloors && (
                  <div
                    style={{
                      marginTop: '6px',
                      fontSize: '11px',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <Layers size={12} color="var(--primary)" />
                    <span>No floors created yet.</span>
                    {onNavigateToManageFloors && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToManageFloors();
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: 'var(--primary)',
                          fontWeight: 600,
                          fontSize: '11px',
                          cursor: 'pointer',
                          textDecoration: 'underline',
                        }}
                      >
                        Go to Manage Floors
                      </button>
                    )}
                  </div>
                )}
              </div>
              )}
            </div>
            )}

            {canBasic && (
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
            )}

            {canQueueUrl && (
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
            )}

            {/* Visiting Time Section */}
            {canVisitingHours && (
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
                {(() => {
                  const theme = DOCTOR_NOTICE_THEMES.OFF_HOURS;
                  return (
                    <div
                      style={{
                        background: theme.backgroundGradient,
                        borderRadius: 'var(--radius-md)',
                        padding: '18px',
                        textAlign: 'center',
                        border: `1.5px solid ${theme.cardBorder}`,
                        boxShadow: '0 8px 20px rgba(30, 16, 46, 0.25)',
                        fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', sans-serif",
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: theme.cardBackground,
                          border: `1px solid ${theme.cardBorder}`,
                          borderRadius: '14px',
                          padding: '18px',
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
                            fontWeight: 600,
                            marginBottom: '10px',
                          }}
                        >
                          <Clock size={12} color={theme.iconColor} />
                          <span>{name.trim() || 'Department'}{doctorName.trim() ? ` • ${doctorName.trim()}` : ''}</span>
                        </div>
                        <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '8px', color: theme.titleColor }}>
                          {livePreviewEval.title}
                        </div>
                        <div
                          style={{
                            fontSize: '13px',
                            lineHeight: 1.55,
                            color: theme.messageColor,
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
                            color: theme.footerTextColor,
                            borderTop: `1px solid ${theme.footerBorder}`,
                            paddingTop: '8px',
                          }}
                        >
                          Visiting Hours: {livePreviewEval.timing} • Next Visit: {livePreviewEval.next}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-outline btn-sm" onClick={onClose}>
              Cancel
            </button>
            {hasAnyEditableSection && (
              <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
                {loading ? 'Saving...' : editingDept ? 'Save Changes' : 'Create Department'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
