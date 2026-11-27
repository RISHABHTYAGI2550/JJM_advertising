import crypto from 'crypto';
import { sqlite } from '../sqlite';
import { Floor } from '../../types';

export const UNASSIGNED_FLOOR_LABEL = 'Unassigned';

export class FloorConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'FloorConflictError';
  }
}

export class FloorValidationError extends Error {
  status = 400;
  code?: string;
  pendingDepartmentIds?: string[];
  constructor(message: string, code?: string, pendingDepartmentIds?: string[]) {
    super(message);
    this.name = 'FloorValidationError';
    this.code = code;
    this.pendingDepartmentIds = pendingDepartmentIds;
  }
}

export class FloorNotFoundError extends Error {
  status = 404;
  constructor(message: string) {
    super(message);
    this.name = 'FloorNotFoundError';
  }
}

export function normalizeFloorName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function isReservedFloorName(raw: string): boolean {
  const lower = normalizeFloorName(raw).toLowerCase();
  return lower === '' || lower === 'unassigned' || lower === 'unknown floor';
}

export interface DeleteFloorResult {
  deletedFloor: Floor;
  movedDepartments: Array<{
    departmentId: string;
    departmentName: string;
    fromFloorName: string;
    toFloorId: string | null;
    toFloorName: string;
  }>;
}

export class FloorRepository {
  private mapRow(r: any): Floor {
    return {
      id: r.id,
      name: r.name,
      sortOrder: Number(r.sort_order ?? 0),
      createdAt: r.created_at,
      departmentCount: r.department_count !== undefined ? Number(r.department_count) : undefined,
    };
  }

  public getAll(): Floor[] {
    const rows = sqlite
      .prepare(`
        SELECT f.id, f.name, f.sort_order, f.created_at, COUNT(d.id) AS department_count
        FROM floors f
        LEFT JOIN departments d ON d.floor_id = f.id
        GROUP BY f.id
        ORDER BY f.sort_order ASC, f.created_at ASC, f.name ASC
      `)
      .all() as any[];
    return rows.map((r) => this.mapRow(r));
  }

  public getById(id: string): Floor | undefined {
    const r = sqlite
      .prepare(`
        SELECT f.id, f.name, f.sort_order, f.created_at, COUNT(d.id) AS department_count
        FROM floors f
        LEFT JOIN departments d ON d.floor_id = f.id
        WHERE f.id = ?
        GROUP BY f.id
      `)
      .get(id) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public getByNameIgnoreCase(name: string): Floor | undefined {
    const clean = normalizeFloorName(name);
    if (!clean) return undefined;
    const r = sqlite
      .prepare(`
        SELECT f.id, f.name, f.sort_order, f.created_at, COUNT(d.id) AS department_count
        FROM floors f
        LEFT JOIN departments d ON d.floor_id = f.id
        WHERE LOWER(TRIM(f.name)) = LOWER(?)
        GROUP BY f.id
      `)
      .get(clean) as any;
    return r ? this.mapRow(r) : undefined;
  }

  public create(rawName: string): Floor {
    const cleanName = normalizeFloorName(rawName);
    if (!cleanName) {
      throw new FloorValidationError('Floor name is required.');
    }
    if (isReservedFloorName(cleanName)) {
      throw new FloorValidationError(`Floor name "${cleanName}" is reserved.`);
    }

    const createTx = sqlite.transaction((nameToCreate: string) => {
      const existing = sqlite
        .prepare('SELECT id, name FROM floors WHERE LOWER(TRIM(name)) = LOWER(?)')
        .get(nameToCreate) as { id: string; name: string } | undefined;
      if (existing) {
        throw new FloorConflictError(`A floor named "${existing.name}" already exists.`);
      }

      const maxRow = sqlite
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM floors')
        .get() as { max_order: number };
      const nextOrder = Number(maxRow.max_order) + 1;
      const id = `FLR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const createdAt = new Date().toISOString();

      sqlite
        .prepare('INSERT INTO floors (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)')
        .run(id, nameToCreate, nextOrder, createdAt);

      return id;
    });

    const createdId = createTx(cleanName);
    return this.getById(createdId)!;
  }

  public rename(id: string, rawName: string): { floor: Floor; affectedDepartmentIds: string[] } {
    const cleanName = normalizeFloorName(rawName);
    if (!cleanName) {
      throw new FloorValidationError('Floor name is required.');
    }
    if (isReservedFloorName(cleanName)) {
      throw new FloorValidationError(`Floor name "${cleanName}" is reserved.`);
    }

    const renameTx = sqlite.transaction((floorId: string, nextName: string) => {
      const current = sqlite
        .prepare('SELECT id, name FROM floors WHERE id = ?')
        .get(floorId) as { id: string; name: string } | undefined;
      if (!current) {
        throw new FloorNotFoundError('Floor not found.');
      }

      const duplicate = sqlite
        .prepare('SELECT id, name FROM floors WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ?')
        .get(nextName, floorId) as { id: string; name: string } | undefined;
      if (duplicate) {
        throw new FloorConflictError(`A floor named "${duplicate.name}" already exists.`);
      }

      sqlite.prepare('UPDATE floors SET name = ? WHERE id = ?').run(nextName, floorId);
      const affected = sqlite
        .prepare('SELECT id FROM departments WHERE floor_id = ?')
        .all(floorId) as Array<{ id: string }>;
      sqlite.prepare('UPDATE departments SET floor = ? WHERE floor_id = ?').run(nextName, floorId);

      return affected.map((d) => d.id);
    });

    const affectedDepartmentIds = renameTx(id, cleanName);
    return {
      floor: this.getById(id)!,
      affectedDepartmentIds,
    };
  }

  public reorder(floorIds: string[]): Floor[] {
    if (!Array.isArray(floorIds)) {
      throw new FloorValidationError('floorIds array is required.');
    }

    const reorderTx = sqlite.transaction((orderedIds: string[]) => {
      const existingRows = sqlite
        .prepare('SELECT id FROM floors ORDER BY sort_order ASC, created_at ASC')
        .all() as Array<{ id: string }>;
      const existingSet = new Set(existingRows.map((r) => r.id));

      if (orderedIds.length !== existingRows.length) {
        throw new FloorValidationError('Reorder list must contain every existing floor exactly once.');
      }

      const seen = new Set<string>();
      for (const id of orderedIds) {
        if (typeof id !== 'string' || !existingSet.has(id) || seen.has(id)) {
          throw new FloorValidationError('Reorder list contains unknown or duplicate floor IDs.');
        }
        seen.add(id);
      }

      const updateStmt = sqlite.prepare('UPDATE floors SET sort_order = ? WHERE id = ?');
      orderedIds.forEach((id, idx) => {
        updateStmt.run(idx, id);
      });
    });

    reorderTx(floorIds);
    return this.getAll();
  }

  public deleteWithAssignments(
    id: string,
    assignments?: Record<string, string | null | undefined>
  ): DeleteFloorResult {
    const deleteTx = sqlite.transaction(
      (floorId: string, rawAssignments?: Record<string, string | null | undefined>): DeleteFloorResult => {
        const target = sqlite
          .prepare('SELECT id, name, sort_order, created_at FROM floors WHERE id = ?')
          .get(floorId) as { id: string; name: string; sort_order: number; created_at: string } | undefined;
        if (!target) {
          throw new FloorNotFoundError('Floor not found.');
        }

        const linkedDepts = sqlite
          .prepare('SELECT id, name FROM departments WHERE floor_id = ? ORDER BY name ASC')
          .all(floorId) as Array<{ id: string; name: string }>;

        const movedDepartments: DeleteFloorResult['movedDepartments'] = [];

        if (linkedDepts.length > 0) {
          if (!rawAssignments || typeof rawAssignments !== 'object' || Array.isArray(rawAssignments)) {
            throw new FloorValidationError(
              `Floor "${target.name}" still has ${linkedDepts.length} department(s). Assign every department to another floor or Unassigned before deleting.`,
              'ASSIGNMENTS_REQUIRED',
              linkedDepts.map((d) => d.id)
            );
          }

          const pendingIds: string[] = [];
          for (const dept of linkedDepts) {
            if (!Object.prototype.hasOwnProperty.call(rawAssignments, dept.id) || rawAssignments[dept.id] === undefined) {
              pendingIds.push(dept.id);
            }
          }

          if (pendingIds.length > 0) {
            throw new FloorValidationError(
              'All departments on this floor must have a destination selected before deletion.',
              'ASSIGNMENTS_REQUIRED',
              pendingIds
            );
          }

          const allFloors = sqlite.prepare('SELECT id, name FROM floors').all() as Array<{ id: string; name: string }>;
          const floorMap = new Map(allFloors.map((f) => [f.id, f.name]));
          const updateDeptStmt = sqlite.prepare('UPDATE departments SET floor_id = ?, floor = ? WHERE id = ?');

          for (const dept of linkedDepts) {
            const destRaw = rawAssignments[dept.id];
            const destId = destRaw === null || destRaw === '' ? null : String(destRaw);

            if (destId === floorId) {
              throw new FloorValidationError(
                `Cannot reassign department "${dept.name}" to the floor being deleted.`
              );
            }

            let destName = UNASSIGNED_FLOOR_LABEL;
            if (destId !== null) {
              const foundName = floorMap.get(destId);
              if (!foundName) {
                throw new FloorValidationError(
                  `Destination floor "${destId}" for department "${dept.name}" does not exist.`
                );
              }
              destName = foundName;
            }

            updateDeptStmt.run(destId, destName, dept.id);
            movedDepartments.push({
              departmentId: dept.id,
              departmentName: dept.name,
              fromFloorName: target.name,
              toFloorId: destId,
              toFloorName: destName,
            });
          }
        }

        // Re-check right before deleting inside the same write transaction
        const remaining = sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM departments WHERE floor_id = ?')
          .get(floorId) as { cnt: number };
        if (remaining.cnt > 0) {
          throw new FloorValidationError(
            'Departments were assigned to this floor concurrently. Please review assignments and try again.',
            'ASSIGNMENTS_REQUIRED'
          );
        }

        sqlite.prepare('DELETE FROM floors WHERE id = ?').run(floorId);

        // Compact remaining sort_order cleanly 0..N-1
        const rest = sqlite
          .prepare('SELECT id FROM floors ORDER BY sort_order ASC, created_at ASC')
          .all() as Array<{ id: string }>;
        const compactStmt = sqlite.prepare('UPDATE floors SET sort_order = ? WHERE id = ?');
        rest.forEach((r, idx) => compactStmt.run(idx, r.id));

        return {
          deletedFloor: {
            id: target.id,
            name: target.name,
            sortOrder: Number(target.sort_order),
            createdAt: target.created_at,
            departmentCount: linkedDepts.length,
          },
          movedDepartments,
        };
      }
    );

    return deleteTx(id, assignments);
  }
}

export const floorRepo = new FloorRepository();
