import { Department, Floor } from '../types';

/**
 * Builds ordered unique floor names for Location dropdowns from the Floors tab,
 * falling back to assigned department floors when the Floors list is unavailable.
 */
export function buildFloorLocationOptions(
  floors: Floor[] = [],
  departments: Department[] = []
): string[] {
  const seen = new Set<string>();
  const options: string[] = [];

  const pushUnique = (raw?: string | null) => {
    const clean = (raw || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.toLowerCase() === 'unassigned' || clean.toLowerCase() === 'unknown floor') {
      return;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(clean);
  };

  for (const fl of floors) {
    pushUnique(fl.name);
  }
  if (options.length === 0) {
    for (const dept of departments) {
      pushUnique(dept.floor);
    }
  }
  return options;
}

/**
 * Resolves the default floor location for a selected department from known floor options.
 */
export function resolveDepartmentFloorLocation(
  dept: Department | undefined,
  floorOptions: string[]
): string {
  const deptFloor = (dept?.floor || '').replace(/\s+/g, ' ').trim();
  if (deptFloor && deptFloor.toLowerCase() !== 'unassigned' && deptFloor.toLowerCase() !== 'unknown floor') {
    const matched = floorOptions.find((f) => f.toLowerCase() === deptFloor.toLowerCase());
    if (matched) return matched;
    return deptFloor;
  }
  return floorOptions[0] || 'Unassigned';
}
