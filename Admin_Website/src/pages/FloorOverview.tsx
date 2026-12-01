import React, { useEffect, useMemo, useState } from 'react';
import { AuthUser, Screen, Department, Floor } from '../types';
import {
  Monitor,
  AlertTriangle,
  Layers,
  Building,
  Building2,
  CheckCircle2,
  ArrowUp,
  ArrowDown,
  Plus,
  Edit2,
  Trash2,
  Search,
  Check,
  X,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Volume2,
  Megaphone,
  Radio,
} from 'lucide-react';
import { FloorOverviewTabId } from '../utils/adminRoutes';
import { api } from '../services/api';
import { DepartmentFormModal, UNASSIGNED_FLOOR_VALUE } from '../components/DepartmentFormModal';
import { usePermissions } from '../context/PermissionContext';
import { BulkSoundModal } from '../components/BulkSoundModal';
import { AnnouncementModal } from '../components/AnnouncementModal';
import { AutoSpeakModal } from '../components/AutoSpeakModal';
import { ErrorBoundary } from '../components/ErrorBoundary';

interface FloorOverviewProps {
  screens: Screen[];
  departments: Department[];
  floors: Floor[];
  currentUser?: AuthUser | null;
  onRefresh: () => void;
  activeTab?: FloorOverviewTabId;
  onTabChange?: (tab: FloorOverviewTabId) => void;
}

const getApiErrorMessage = (err: any, fallback: string): string => {
  return err?.response?.data?.message || err?.message || fallback;
};

interface OverviewGroup {
  key: string;
  name: string;
  isUnassigned: boolean;
  departments: Department[];
  totalScreens: number;
  onlineScreens: number;
}

export const FloorOverview: React.FC<FloorOverviewProps> = ({
  screens,
  departments,
  floors,
  currentUser,
  onRefresh,
  activeTab: controlledTab,
  onTabChange,
}) => {
  const {
    user,
    can,
    canAny,
    getAllowedInnerTabs,
    filterAllowedDepartments,
    filterAllowedScreens,
    canAccessDepartment,
  } = usePermissions();
  const canCreateFloor = can('floors.add');
  const canRenameFloor = can('floors.rename');
  const canReorderFloor = can('floors.reorder');
  const canDeleteFloor = can('floors.delete');
  const canInlineDeptFloor = can('floors.moveDepartment');
  const canEditAnyDeptField = canAny([
    'departments.basicInfo.edit',
    'departments.doctorName.edit',
    'departments.queueUrl.edit',
    'departments.floor.change',
    'departments.visitingTime.edit',
  ]);
  const canEditDeptBtn = can('floors.editDepartmentBtn') && canEditAnyDeptField;
  const allowedTabs = getAllowedInnerTabs('floor-overview');

  const visibleDepartments = useMemo(
    () => filterAllowedDepartments(departments),
    [filterAllowedDepartments, departments]
  );
  const visibleScreens = useMemo(
    () => filterAllowedScreens(screens),
    [filterAllowedScreens, screens]
  );

  const [internalTab, setInternalTab] = useState<FloorOverviewTabId>('overview');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: FloorOverviewTabId) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };

  const [soundFloor, setSoundFloor] = useState<any | null>(null);
  const [announcementFloor, setAnnouncementFloor] = useState<any | null>(null);
  const [autoSpeakFloor, setAutoSpeakFloor] = useState<any | null>(null);

  // Manage Floors tab states
  const [newFloorName, setNewFloorName] = useState('');
  const [floorBusy, setFloorBusy] = useState(false);
  const [floorError, setFloorError] = useState<string | null>(null);
  const [floorMessage, setFloorMessage] = useState<string | null>(null);

  const [renamingFloorId, setRenamingFloorId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Delete floor settlement modal states
  const [deletingFloor, setDeletingFloor] = useState<Floor | null>(null);
  const [deleteAssignments, setDeleteAssignments] = useState<Record<string, string>>({});
  const [bulkDestination, setBulkDestination] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Edit Departments tab states
  const [deptSearch, setDeptSearch] = useState('');
  const [deptFloorFilter, setDeptFloorFilter] = useState<string>('ALL');
  const [savingDeptId, setSavingDeptId] = useState<string | null>(null);
  const [deptTabError, setDeptTabError] = useState<string | null>(null);
  const [deptTabSavedId, setDeptTabSavedId] = useState<string | null>(null);
  const [editingDeptModal, setEditingDeptModal] = useState<Department | null>(null);

  useEffect(() => {
    if (deletingFloor && !canDeleteFloor) {
      setDeletingFloor(null);
    }
  }, [deletingFloor, canDeleteFloor]);

  useEffect(() => {
    if (editingDeptModal && (!canEditDeptBtn || !canAccessDepartment(editingDeptModal.id))) {
      setEditingDeptModal(null);
    }
  }, [editingDeptModal, canEditDeptBtn, canAccessDepartment]);

  const sortedFloors = useMemo(() => {
    return [...floors].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [floors]);

  // Overview tab grouping strictly by floor sort_order + conditional Unassigned group
  const overviewGroups = useMemo<OverviewGroup[]>(() => {
    const groups: OverviewGroup[] = sortedFloors.map((fl) => {
      const floorDepts = visibleDepartments.filter((d) => d.floorId === fl.id);
      let totalScreens = 0;
      let onlineScreens = 0;
      floorDepts.forEach((dept) => {
        const deptScreens = visibleScreens.filter((s) => s.departmentId === dept.id);
        totalScreens += deptScreens.length;
        onlineScreens += deptScreens.filter((s) => s.connectionStatus === 'online').length;
      });
      return {
        key: fl.id,
        name: fl.name,
        isUnassigned: false,
        departments: floorDepts,
        totalScreens,
        onlineScreens,
      };
    });

    const unassignedDepts = visibleDepartments.filter((d) => !d.floorId);
    if (unassignedDepts.length > 0) {
      let totalScreens = 0;
      let onlineScreens = 0;
      unassignedDepts.forEach((dept) => {
        const deptScreens = visibleScreens.filter((s) => s.departmentId === dept.id);
        totalScreens += deptScreens.length;
        onlineScreens += deptScreens.filter((s) => s.connectionStatus === 'online').length;
      });
      groups.push({
        key: 'UNASSIGNED',
        name: 'Unassigned',
        isUnassigned: true,
        departments: unassignedDepts,
        totalScreens,
        onlineScreens,
      });
    }

    return groups;
  }, [sortedFloors, visibleDepartments, visibleScreens]);

  // Collapsed floors state (persisted in localStorage per user)
  const activeUserId = currentUser?.userId || user?.userId || 'default';
  const [collapsedKeys, setCollapsedKeys] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(`jjm_floor_collapsed_${activeUserId}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    try {
      const stored = localStorage.getItem(`jjm_floor_collapsed_${activeUserId}`);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          setCollapsedKeys(parsed);
          return;
        }
      }
    } catch {
      // ignore
    }
    setCollapsedKeys([]);
  }, [activeUserId]);

  const saveCollapsedKeys = (newKeys: string[]) => {
    setCollapsedKeys(newKeys);
    try {
      localStorage.setItem(`jjm_floor_collapsed_${activeUserId}`, JSON.stringify(newKeys));
    } catch {
      // ignore
    }
  };

  const toggleFloor = (floorKey: string) => {
    const isCollapsed = collapsedKeys.includes(floorKey);
    const updated = isCollapsed
      ? collapsedKeys.filter((k) => k !== floorKey)
      : [...collapsedKeys, floorKey];
    saveCollapsedKeys(updated);
  };

  const handleExpandAll = () => {
    saveCollapsedKeys([]);
  };

  const handleCollapseAll = () => {
    saveCollapsedKeys(overviewGroups.map((g) => g.key));
  };

  // Edit Departments tab filtered rows
  const filteredDepartments = useMemo(() => {
    const query = deptSearch.trim().toLowerCase();
    return visibleDepartments.filter((dept) => {
      if (deptFloorFilter === UNASSIGNED_FLOOR_VALUE && dept.floorId) {
        return false;
      }
      if (
        deptFloorFilter !== 'ALL' &&
        deptFloorFilter !== UNASSIGNED_FLOOR_VALUE &&
        dept.floorId !== deptFloorFilter
      ) {
        return false;
      }
      if (!query) return true;
      return (
        dept.name.toLowerCase().includes(query) ||
        dept.code.toLowerCase().includes(query) ||
        (dept.doctorName || '').toLowerCase().includes(query)
      );
    });
  }, [visibleDepartments, deptSearch, deptFloorFilter]);

  const totalOnline = visibleScreens.filter((s) => s.connectionStatus === 'online').length;
  const totalOffline = visibleScreens.length - totalOnline;

  // Manage Floors handlers
  const handleCreateFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    setFloorError(null);
    setFloorMessage(null);
    const trimmed = newFloorName.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      setFloorError('Please enter a floor name.');
      return;
    }

    setFloorBusy(true);
    try {
      const res = await api.post('/floors', { name: trimmed });
      if (!res.data?.success) {
        setFloorError(res.data?.message || 'Failed to add floor.');
        return;
      }
      setNewFloorName('');
      setFloorMessage(`Floor "${res.data.floor.name}" created.`);
      onRefresh();
    } catch (err: any) {
      setFloorError(getApiErrorMessage(err, 'Failed to add floor.'));
    } finally {
      setFloorBusy(false);
    }
  };

  const handleSaveRename = async (floorId: string) => {
    setFloorError(null);
    setFloorMessage(null);
    const trimmed = renameValue.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      setFloorError('Floor name cannot be empty.');
      return;
    }

    setFloorBusy(true);
    try {
      const res = await api.patch(`/floors/${floorId}`, { name: trimmed });
      if (!res.data?.success) {
        setFloorError(res.data?.message || 'Failed to rename floor.');
        return;
      }
      setRenamingFloorId(null);
      setRenameValue('');
      setFloorMessage(`Floor renamed to "${res.data.floor.name}".`);
      onRefresh();
    } catch (err: any) {
      setFloorError(getApiErrorMessage(err, 'Failed to rename floor.'));
    } finally {
      setFloorBusy(false);
    }
  };

  const handleMoveFloor = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sortedFloors.length) return;
    setFloorError(null);
    setFloorMessage(null);

    const reordered = [...sortedFloors];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    setFloorBusy(true);
    try {
      const res = await api.put('/floors/reorder', {
        floorIds: reordered.map((f) => f.id),
      });
      if (!res.data?.success) {
        setFloorError(res.data?.message || 'Failed to reorder floors.');
        return;
      }
      onRefresh();
    } catch (err: any) {
      setFloorError(getApiErrorMessage(err, 'Failed to reorder floors.'));
    } finally {
      setFloorBusy(false);
    }
  };

  const openDeleteModal = (fl: Floor) => {
    setDeleteError(null);
    setDeleteAssignments({});
    setBulkDestination('');
    setDeletingFloor(fl);
  };

  const linkedDepartmentsForDelete = useMemo(() => {
    if (!deletingFloor) return [];
    return departments.filter((d) => d.floorId === deletingFloor.id);
  }, [deletingFloor, departments]);

  const allDeleteDepartmentsAssigned = useMemo(() => {
    if (linkedDepartmentsForDelete.length === 0) return true;
    return linkedDepartmentsForDelete.every((d) => Boolean(deleteAssignments[d.id]));
  }, [linkedDepartmentsForDelete, deleteAssignments]);

  const handleApplyBulkDestination = () => {
    if (!bulkDestination || linkedDepartmentsForDelete.length === 0) return;
    const next: Record<string, string> = {};
    linkedDepartmentsForDelete.forEach((d) => {
      next[d.id] = bulkDestination;
    });
    setDeleteAssignments(next);
  };

  const handleConfirmDeleteFloor = async () => {
    if (!deletingFloor) return;
    setDeleteError(null);
    setFloorError(null);
    setFloorMessage(null);

    const assignmentsPayload: Record<string, string | null> = {};
    for (const dept of linkedDepartmentsForDelete) {
      const choice = deleteAssignments[dept.id];
      if (!choice) {
        setDeleteError('Please select a destination for every department before deleting.');
        return;
      }
      assignmentsPayload[dept.id] = choice === UNASSIGNED_FLOOR_VALUE ? null : choice;
    }

    setDeletingBusy(true);
    try {
      const res = await api.delete(`/floors/${deletingFloor.id}`, {
        data: linkedDepartmentsForDelete.length > 0 ? { assignments: assignmentsPayload } : undefined,
      });
      if (!res.data?.success) {
        setDeleteError(res.data?.message || 'Failed to delete floor.');
        return;
      }
      const deletedName = deletingFloor.name;
      setDeletingFloor(null);
      setFloorMessage(`Floor "${deletedName}" deleted.`);
      onRefresh();
    } catch (err: any) {
      const errCode = err?.response?.data?.code;
      setDeleteError(getApiErrorMessage(err, 'Failed to delete floor.'));
      if (errCode === 'ASSIGNMENTS_REQUIRED') {
        onRefresh();
      }
    } finally {
      setDeletingBusy(false);
    }
  };

  // Inline immediate save for Edit Departments tab
  const handleInlineFloorChange = async (dept: Department, nextChoice: string) => {
    setDeptTabError(null);
    setDeptTabSavedId(null);
    const nextFloorId = nextChoice === UNASSIGNED_FLOOR_VALUE ? null : nextChoice;
    if ((dept.floorId || null) === nextFloorId) return;

    setSavingDeptId(dept.id);
    try {
      const res = await api.patch(`/departments/${dept.id}`, { floorId: nextFloorId });
      if (!res.data?.success) {
        setDeptTabError(res.data?.message || `Failed to update floor for ${dept.name}.`);
        return;
      }
      setDeptTabSavedId(dept.id);
      setTimeout(() => {
        setDeptTabSavedId((curr) => (curr === dept.id ? null : curr));
      }, 2000);
      onRefresh();
    } catch (err: any) {
      setDeptTabError(getApiErrorMessage(err, `Failed to update floor for ${dept.name}.`));
    } finally {
      setSavingDeptId(null);
    }
  };

  return (
    <div style={{ padding: '28px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)' }}>
            Hospital Floor Overview
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
            Overview of TV deployments, manage real building floors, and assign department locations.
          </p>
        </div>

        {/* Horizontal Tabs */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'floors', label: 'Manage Floors' },
            { id: 'departments', label: 'Edit Departments' },
          ]
            .filter((tab) => allowedTabs.includes(tab.id))
            .map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as FloorOverviewTabId)}
                className={activeTab === tab.id ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
              >
                {tab.label}
              </button>
            ))}
        </div>
      </div>

      {/* Summary KPI Row on Overview */}
      {activeTab === 'overview' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px' }}>
          <div className="card" style={{ padding: '16px' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>Building Floors</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)', marginTop: '4px' }}>{sortedFloors.length}</div>
          </div>
          <div className="card" style={{ padding: '16px' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>Departments</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: 'var(--dark)', marginTop: '4px' }}>{visibleDepartments.length}</div>
          </div>
          <div className="card" style={{ padding: '16px' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>TVs Online</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#0E805E', marginTop: '4px' }}>{totalOnline} / {visibleScreens.length}</div>
          </div>
          <div className="card" style={{ padding: '16px' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>TVs Offline</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: totalOffline > 0 ? 'var(--danger)' : 'var(--dark)', marginTop: '4px' }}>{totalOffline}</div>
          </div>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {visibleDepartments.length === 0 && !user?.isSuperAdmin ? (
            <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
              <Building2 size={38} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                No departments assigned
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '380px', margin: '4px auto 0' }}>
                No departments/screens assigned. Contact your administrator.
              </p>
            </div>
          ) : overviewGroups.length === 0 ? (
            <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
              <Layers size={48} style={{ opacity: 0.2, margin: '0 auto 16px' }} />
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--dark)' }}>No Floors Configured</h3>
              <p style={{ fontSize: '13px', marginTop: '8px', marginBottom: '16px' }}>
                Add floors in Manage Floors to organize hospital departments and TVs.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setActiveTab('floors')}
              >
                <Plus size={14} />
                <span>Go to Manage Floors</span>
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleExpandAll}
                  style={{ fontSize: '12px' }}
                >
                  Expand All
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleCollapseAll}
                  style={{ fontSize: '12px' }}
                >
                  Collapse All
                </button>
              </div>

              {overviewGroups.map((floor) => {
                const isCollapsed = collapsedKeys.includes(floor.key);
                const offlineCount = floor.totalScreens - floor.onlineScreens;

                return (
                  <div key={floor.key} className="card" style={{ overflow: 'hidden' }}>
                    {/* Floor Header */}
                    <div
                      role="button"
                      tabIndex={0}
                      aria-expanded={!isCollapsed}
                      aria-controls={`floor-content-${floor.key}`}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button, a, input, select')) return;
                        toggleFloor(floor.key);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          if ((e.target as HTMLElement).closest('button, a, input, select')) return;
                          e.preventDefault();
                          toggleFloor(floor.key);
                        }
                      }}
                      style={{
                        padding: '16px 20px',
                        backgroundColor: floor.isUnassigned ? '#FFF9ED' : 'var(--bg-secondary)',
                        borderBottom: isCollapsed ? 'none' : '1px solid var(--border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '12px',
                        cursor: 'pointer',
                        userSelect: 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <button
                          type="button"
                          aria-label={isCollapsed ? `Expand ${floor.name}` : `Collapse ${floor.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFloor(floor.key);
                          }}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: '4px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--text-secondary)',
                            borderRadius: '4px',
                          }}
                        >
                          {isCollapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
                        </button>
                        <div
                          style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '8px',
                            backgroundColor: floor.isUnassigned ? '#FDECC8' : 'var(--primary-subtle)',
                            color: floor.isUnassigned ? '#9A5B00' : 'var(--primary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Building size={20} />
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>{floor.name}</h2>
                            {floor.isUnassigned && (
                              <span
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  backgroundColor: '#FDECC8',
                                  color: '#9A5B00',
                                }}
                              >
                                Needs Floor Assignment
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', gap: '16px', marginTop: '2px' }}>
                            <span>{floor.departments.length} {floor.departments.length === 1 ? 'Department' : 'Departments'}</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
                        <div style={{ textAlign: 'center' }}>
                          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--dark)' }}>{floor.totalScreens}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Total TVs</div>
                        </div>
                        <div style={{ textAlign: 'center' }}>
                          <div style={{ fontSize: '20px', fontWeight: 700, color: '#0E805E' }}>{floor.onlineScreens}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Online</div>
                        </div>
                        <div
                          style={{
                            textAlign: 'center',
                            ...(offlineCount > 0
                              ? {
                                  backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid rgba(239, 68, 68, 0.25)',
                                }
                              : {
                                  padding: '4px 10px',
                                }),
                          }}
                        >
                          <div style={{ fontSize: '20px', fontWeight: 700, color: offlineCount > 0 ? 'var(--danger)' : 'var(--dark)' }}>
                            {offlineCount}
                          </div>
                          <div
                            style={{
                              fontSize: '11px',
                              color: offlineCount > 0 ? 'var(--danger)' : 'var(--text-secondary)',
                              textTransform: 'uppercase',
                              fontWeight: offlineCount > 0 ? 700 : 500,
                            }}
                          >
                            Offline
                          </div>
                        </div>

                        {can('screens.sound.control') && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSoundFloor(floor);
                            }}
                            title={`Control TV Sound for ${floor.name}`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                          >
                            <Volume2 size={13} />
                            <span>Sound</span>
                          </button>
                        )}

                        {can('screens.speech.makeAnnouncement') && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAnnouncementFloor(floor);
                            }}
                            title={`Make Announcement on ${floor.name}`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--primary)', borderColor: 'var(--primary)' }}
                          >
                            <Megaphone size={13} />
                            <span>Announce</span>
                          </button>
                        )}

                        {can('screens.speech.manageAutoSpeak') && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAutoSpeakFloor(floor);
                            }}
                            title={`Notice Auto-Speak Settings for ${floor.name}`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--info, #3b82f6)', borderColor: 'var(--info, #3b82f6)' }}
                          >
                            <Radio size={13} />
                            <span>Auto-Speak</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Departments inside Floor */}
                    {!isCollapsed && (
                      <div id={`floor-content-${floor.key}`} style={{ padding: '20px' }}>
                  {floor.departments.length === 0 ? (
                    <div
                      style={{
                        padding: '18px',
                        textAlign: 'center',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px dashed var(--border)',
                        backgroundColor: 'var(--bg-main)',
                        fontSize: '13px',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      No departments assigned to this floor yet.{' '}
                      {allowedTabs.includes('departments') && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('departments')}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            color: 'var(--primary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          Assign in Edit Departments
                        </button>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '16px' }}>
                      {floor.departments.map((dept) => {
                        const deptScreens = visibleScreens.filter((s) => s.departmentId === dept.id);
                        const online = deptScreens.filter((s) => s.connectionStatus === 'online').length;
                        const offline = deptScreens.length - online;

                        return (
                          <div
                            key={dept.id}
                            style={{
                              border: '1px solid var(--border)',
                              borderRadius: 'var(--radius-md)',
                              padding: '16px',
                              backgroundColor: '#fff',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                              <div>
                                <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--dark)' }}>{dept.name}</h3>
                                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                  Code: {dept.code}{dept.doctorName ? ` • ${dept.doctorName}` : ''}
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: '12px', marginBottom: deptScreens.length > 0 ? '16px' : 0 }}>
                              <div style={{ flex: 1, backgroundColor: 'var(--bg-secondary)', padding: '8px', borderRadius: '4px', textAlign: 'center' }}>
                                <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>{deptScreens.length}</div>
                                <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Total</div>
                              </div>
                              <div style={{ flex: 1, backgroundColor: '#E6F6F1', padding: '8px', borderRadius: '4px', textAlign: 'center' }}>
                                <div style={{ fontSize: '16px', fontWeight: 700, color: '#0E805E' }}>{online}</div>
                                <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Online</div>
                              </div>
                              <div style={{ flex: 1, backgroundColor: '#FCE8E8', padding: '8px', borderRadius: '4px', textAlign: 'center' }}>
                                <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--danger)' }}>{offline}</div>
                                <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Offline</div>
                              </div>
                            </div>

                            {deptScreens.length > 0 && (
                              <div>
                                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', textTransform: 'uppercase' }}>
                                  Installed Screens
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                  {deptScreens.map((s) => (
                                    <div
                                      key={s.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        fontSize: '12px',
                                        padding: '6px 8px',
                                        backgroundColor: 'var(--bg-main)',
                                        borderRadius: '4px',
                                      }}
                                    >
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Monitor size={12} color="var(--text-secondary)" />
                                        <span style={{ fontWeight: 500, color: 'var(--dark)' }}>{s.name}</span>
                                      </div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        {s.connectionStatus === 'online' ? (
                                          <>
                                            <CheckCircle2 size={12} color="#0E805E" />
                                            <span style={{ color: '#0E805E', fontSize: '11px' }}>Online</span>
                                          </>
                                        ) : (
                                          <>
                                            <AlertTriangle size={12} color="var(--danger)" />
                                            <span style={{ color: 'var(--danger)', fontSize: '11px' }}>Offline</span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                )}
              </div>
            );
          })}
        </>
      )}
        </div>
      )}

      {/* TAB 2: MANAGE FLOORS */}
      {activeTab === 'floors' && allowedTabs.includes('floors') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {canCreateFloor && (
          <div className="card" style={{ padding: '20px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)', marginBottom: '6px' }}>
              Add New Floor
            </h2>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
              Floor order controls the display order in Overview. "Unassigned" is reserved for unassigned departments and cannot be edited or deleted.
            </p>
            <form onSubmit={handleCreateFloor} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="form-input"
                value={newFloorName}
                onChange={(e) => setNewFloorName(e.target.value)}
                placeholder="e.g. 2nd Floor, Block-B"
                style={{ flex: '1 1 260px', maxWidth: '420px' }}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={floorBusy}>
                <Plus size={14} />
                <span>Add Floor</span>
              </button>
            </form>

            {floorError && (
              <div
                style={{
                  marginTop: '12px',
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
                <span>{floorError}</span>
              </div>
            )}

            {floorMessage && (
              <div
                style={{
                  marginTop: '12px',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: '#E6F6F1',
                  border: '1px solid #B7E4D5',
                  color: '#0E805E',
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                <span>{floorMessage}</span>
              </div>
            )}
          </div>
          )}

          <div className="card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                Configured Floors ({sortedFloors.length})
              </h2>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                Use arrows to change display order
              </span>
            </div>

            {sortedFloors.length === 0 ? (
              <div style={{ padding: '36px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
                No floors configured yet. Add one above to get started.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {sortedFloors.map((fl, index) => {
                  const deptCount = departments.filter((d) => d.floorId === fl.id).length;
                  const isRenaming = renamingFloorId === fl.id;

                  return (
                    <div
                      key={fl.id}
                      style={{
                        padding: '14px 20px',
                        borderBottom: index === sortedFloors.length - 1 ? 'none' : '1px solid var(--border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 260px', minWidth: 0 }}>
                        <span
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '6px',
                            backgroundColor: 'var(--bg-secondary)',
                            color: 'var(--text-secondary)',
                            fontSize: '12px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          {index + 1}
                        </span>

                        {isRenaming ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, maxWidth: '400px' }}>
                            <input
                              type="text"
                              className="form-input"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveRename(fl.id);
                                } else if (e.key === 'Escape') {
                                  setRenamingFloorId(null);
                                }
                              }}
                              style={{ height: '34px' }}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleSaveRename(fl.id)}
                              disabled={floorBusy}
                              title="Save name"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => setRenamingFloorId(null)}
                              disabled={floorBusy}
                              title="Cancel rename"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ) : (
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dark)' }}>{fl.name}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                              {deptCount} {deptCount === 1 ? 'department' : 'departments'}
                            </div>
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {canReorderFloor && (
                          <>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => handleMoveFloor(index, -1)}
                              disabled={floorBusy || index === 0}
                              title="Move Up"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => handleMoveFloor(index, 1)}
                              disabled={floorBusy || index === sortedFloors.length - 1}
                              title="Move Down"
                            >
                              <ArrowDown size={13} />
                            </button>
                          </>
                        )}
                        {canRenameFloor && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setFloorError(null);
                              setFloorMessage(null);
                              setRenamingFloorId(fl.id);
                              setRenameValue(fl.name);
                            }}
                            disabled={floorBusy}
                            title="Rename Floor"
                          >
                            <Edit2 size={13} />
                            <span>Rename</span>
                          </button>
                        )}
                        {canDeleteFloor && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => openDeleteModal(fl)}
                            disabled={floorBusy}
                            title="Delete Floor"
                          >
                            <Trash2 size={13} color="var(--danger)" />
                            <span style={{ color: 'var(--danger)' }}>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: EDIT DEPARTMENTS */}
      {activeTab === 'departments' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="card" style={{ padding: '16px 20px', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', flex: 1 }}>
              <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: '340px' }}>
                <Search
                  size={15}
                  style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  className="form-input"
                  value={deptSearch}
                  onChange={(e) => setDeptSearch(e.target.value)}
                  placeholder="Search department, code, doctor..."
                  style={{ paddingLeft: '36px' }}
                />
              </div>

              <select
                className="form-select"
                value={deptFloorFilter}
                onChange={(e) => setDeptFloorFilter(e.target.value)}
                style={{ width: '230px' }}
                aria-label="Filter by floor"
              >
                <option value="ALL">All Floors ({visibleDepartments.length})</option>
                {sortedFloors.map((fl) => (
                  <option key={fl.id} value={fl.id}>
                    {fl.name} ({visibleDepartments.filter((d) => d.floorId === fl.id).length})
                  </option>
                ))}
                <option value={UNASSIGNED_FLOOR_VALUE}>
                  Unassigned ({visibleDepartments.filter((d) => !d.floorId).length})
                </option>
              </select>
            </div>

            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Showing {filteredDepartments.length} of {visibleDepartments.length} departments
            </div>
          </div>

          {deptTabError && (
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
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span>{deptTabError}</span>
            </div>
          )}

          <div className="card" style={{ overflowX: 'auto' }}>
            {visibleDepartments.length === 0 && !user?.isSuperAdmin ? (
              <div style={{ padding: '40px', textAlign: 'center' }}>
                <Building2 size={38} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--dark)' }}>
                  No departments assigned
                </h3>
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '380px', margin: '4px auto 0' }}>
                  No departments/screens assigned. Contact your administrator.
                </p>
              </div>
            ) : filteredDepartments.length === 0 ? (
              <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
                No departments match the current search or filter.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-secondary)', borderBottom: '1px solid var(--border)', textAlign: 'left' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '12px' }}>Department</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '12px' }}>Doctor</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '12px' }}>Current Floor</th>
                    {canInlineDeptFloor && (
                      <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '12px', width: '250px' }}>Assign Floor</th>
                    )}
                    {canEditDeptBtn && (
                      <th style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '12px', textAlign: 'right' }}>Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredDepartments.map((dept) => {
                    const isSaving = savingDeptId === dept.id;
                    const justSaved = deptTabSavedId === dept.id;
                    return (
                      <tr key={dept.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ fontWeight: 700, color: 'var(--dark)' }}>{dept.name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{dept.code}</div>
                        </td>
                        <td style={{ padding: '12px 16px', color: dept.doctorName ? 'var(--dark)' : 'var(--text-muted)' }}>
                          {dept.doctorName || 'No doctor set'}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '3px 9px',
                              borderRadius: '999px',
                              fontSize: '11px',
                              fontWeight: 600,
                              backgroundColor: dept.floorId ? 'var(--primary-subtle)' : '#FDECC8',
                              color: dept.floorId ? 'var(--primary)' : '#9A5B00',
                            }}
                          >
                            {dept.floor || 'Unassigned'}
                          </span>
                        </td>
                        {canInlineDeptFloor && (
                          <td style={{ padding: '12px 16px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <select
                                className="form-select"
                                value={dept.floorId ? dept.floorId : UNASSIGNED_FLOOR_VALUE}
                                onChange={(e) => handleInlineFloorChange(dept, e.target.value)}
                                disabled={isSaving}
                                aria-label={`Floor for ${dept.name}`}
                                style={{ height: '34px', fontSize: '12px' }}
                              >
                                {sortedFloors.map((fl) => (
                                  <option key={fl.id} value={fl.id}>
                                    {fl.name}
                                  </option>
                                ))}
                                <option value={UNASSIGNED_FLOOR_VALUE}>Unassigned</option>
                              </select>
                              {isSaving && (
                                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Saving...</span>
                              )}
                              {justSaved && !isSaving && (
                                <span style={{ fontSize: '11px', color: '#0E805E', fontWeight: 600 }}>Saved</span>
                              )}
                            </div>
                          </td>
                        )}
                        {canEditDeptBtn && (
                          <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => setEditingDeptModal(dept)}
                            >
                              <Edit2 size={13} />
                              <span>Edit</span>
                          </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Delete Floor Confirmation / Reassignment Modal */}
      <ErrorBoundary
        isModal
        resetKey={`delete-floor-${deletingFloor?.id || 'none'}`}
        scopeLabel="Delete Floor"
        onClose={() => {
          if (!deletingBusy) setDeletingFloor(null);
        }}
      >
      {deletingFloor && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!deletingBusy) setDeletingFloor(null);
          }}
        >
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dark)' }}>
                  Delete Floor — {deletingFloor.name}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {linkedDepartmentsForDelete.length === 0
                    ? 'This floor currently has no departments assigned.'
                    : `Select a destination for all ${linkedDepartmentsForDelete.length} department(s) before deleting.`}
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => !deletingBusy && setDeletingFloor(null)}
                style={{ padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {deleteError && (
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
                  <span>{deleteError}</span>
                </div>
              )}

              {linkedDepartmentsForDelete.length === 0 ? (
                <div style={{ fontSize: '13px', color: 'var(--dark)' }}>
                  Are you sure you want to permanently delete <strong>{deletingFloor.name}</strong>?
                </div>
              ) : (
                <>
                  {/* Set all to shortcut */}
                  <div
                    style={{
                      padding: '12px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-secondary)',
                      border: '1px solid var(--border)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dark)' }}>Set all to:</span>
                    <select
                      className="form-select"
                      value={bulkDestination}
                      onChange={(e) => setBulkDestination(e.target.value)}
                      style={{ flex: 1, minWidth: '180px', height: '34px', fontSize: '12px' }}
                    >
                      <option value="">-- Choose destination --</option>
                      {sortedFloors
                        .filter((f) => f.id !== deletingFloor.id)
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      <option value={UNASSIGNED_FLOOR_VALUE}>Unassigned</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleApplyBulkDestination}
                      disabled={!bulkDestination}
                    >
                      Apply to All
                    </button>
                  </div>

                  {/* Per-department destination list (nothing preselected) */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
                    {linkedDepartmentsForDelete.map((dept) => (
                      <div
                        key={dept.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--border)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ minWidth: '160px' }}>
                          <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dark)' }}>{dept.name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{dept.code}</div>
                        </div>

                        <select
                          className="form-select"
                          value={deleteAssignments[dept.id] || ''}
                          onChange={(e) =>
                            setDeleteAssignments((prev) => ({
                              ...prev,
                              [dept.id]: e.target.value,
                            }))
                          }
                          aria-label={`Destination floor for ${dept.name}`}
                          style={{ width: '230px', height: '34px', fontSize: '12px' }}
                        >
                          <option value="">-- Select destination --</option>
                          {sortedFloors
                            .filter((f) => f.id !== deletingFloor.id)
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          <option value={UNASSIGNED_FLOOR_VALUE}>Unassigned</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setDeletingFloor(null)}
                disabled={deletingBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleConfirmDeleteFloor}
                disabled={deletingBusy || !allDeleteDepartmentsAssigned}
              >
                {deletingBusy ? 'Deleting...' : 'Delete Floor'}
              </button>
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>

      {/* Reused Edit Department Modal */}
      <ErrorBoundary
        isModal
        resetKey={`floor-dept-form-${editingDeptModal?.id || 'none'}`}
        scopeLabel="Edit Department"
        onClose={() => setEditingDeptModal(null)}
      >
      <DepartmentFormModal
        isOpen={editingDeptModal !== null}
        editingDept={editingDeptModal}
        floors={floors}
        onClose={() => setEditingDeptModal(null)}
        onSaved={() => onRefresh()}
        onNavigateToManageFloors={() => setActiveTab('floors')}
      />
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`floor-sound-${soundFloor?.key || 'none'}`}
        scopeLabel="Floor Sound Control"
        onClose={() => setSoundFloor(null)}
      >
      {soundFloor && (
        <BulkSoundModal
          key={`floor-sound-${soundFloor.key}`}
          isOpen={!!soundFloor}
          targetType="floor"
          targetId={soundFloor.key}
          targetName={soundFloor.name}
          departmentIds={(soundFloor.departments || []).map((d: Department) => d.id)}
          affectedScreensCount={soundFloor.totalScreens}
          onlineCount={soundFloor.onlineScreens}
          offlineCount={soundFloor.totalScreens - soundFloor.onlineScreens}
          screens={visibleScreens}
          onClose={() => setSoundFloor(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`floor-announce-${announcementFloor?.key || 'none'}`}
        scopeLabel="Floor Announcement"
        onClose={() => setAnnouncementFloor(null)}
      >
      {announcementFloor && (
        <AnnouncementModal
          key={`floor-announce-${announcementFloor.key}`}
          isOpen={!!announcementFloor}
          targetType="floor"
          targetId={announcementFloor.key}
          targetName={announcementFloor.name}
          departmentIds={(announcementFloor.departments || []).map((d: Department) => d.id)}
          screens={visibleScreens}
          onClose={() => setAnnouncementFloor(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>

      <ErrorBoundary
        isModal
        resetKey={`floor-autospeak-${autoSpeakFloor?.key || 'none'}`}
        scopeLabel="Floor Auto-Speak"
        onClose={() => setAutoSpeakFloor(null)}
      >
      {autoSpeakFloor && (
        <AutoSpeakModal
          key={`floor-autospeak-${autoSpeakFloor.key}`}
          isOpen={!!autoSpeakFloor}
          targetType="floor"
          targetId={autoSpeakFloor.key}
          targetName={autoSpeakFloor.name}
          departmentIds={(autoSpeakFloor.departments || []).map((d: Department) => d.id)}
          screens={visibleScreens}
          onClose={() => setAutoSpeakFloor(null)}
          onSuccess={() => onRefresh()}
        />
      )}
      </ErrorBoundary>
    </div>
  );
};
