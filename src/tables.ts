import type { Rect, SiteMatcher } from './config.ts';

export interface WindowInfo {
  /** Window handle as a number; stable while the window lives. */
  id: bigint;
  exe: string;
  className: string;
  title: string;
  rect: Rect;
  minimized: boolean;
}

export interface Table extends WindowInfo {
  site: string;
}

export function matchSite(win: WindowInfo, sites: readonly SiteMatcher[]): SiteMatcher | undefined {
  return sites.find((site) => {
    if (win.exe.toLowerCase() !== site.exe.toLowerCase()) return false;
    if (site.classPattern && !new RegExp(site.classPattern).test(win.className)) return false;
    if (site.titlePattern && !new RegExp(site.titlePattern).test(win.title)) return false;
    if (site.titleExcludePattern && new RegExp(site.titleExcludePattern).test(win.title)) return false;
    if (site.minWidth && win.rect.width < site.minWidth) return false;
    if (site.minHeight && win.rect.height < site.minHeight) return false;
    return true;
  });
}

export function findTables(windows: readonly WindowInfo[], sites: readonly SiteMatcher[]): Table[] {
  const tables: Table[] = [];
  for (const win of windows) {
    const site = matchSite(win, sites);
    if (site) tables.push({ ...win, site: site.name });
  }
  return tables;
}

/**
 * Reading order: top-to-bottom, then left-to-right. Windows whose top edges are
 * within `rowTolerance` px are treated as the same row, so slightly misaligned
 * tables don't swap order.
 */
export function sortByPosition<T extends { rect: Rect }>(items: readonly T[], rowTolerance = 40): T[] {
  return [...items].sort((a, b) => {
    const dy = a.rect.y - b.rect.y;
    if (Math.abs(dy) > rowTolerance) return dy;
    return a.rect.x - b.rect.x;
  });
}

export interface AssignResult {
  /** Windows that just got a slot and must be moved. */
  placed: Array<{ id: bigint; slot: number }>;
  /** Windows without a free slot. */
  unplaced: bigint[];
}

/**
 * Keeps each table in the slot it was first given. A slot is freed when its
 * table disappears, and the next new table takes the lowest free slot.
 */
export class SlotAssigner {
  readonly #slotCount: number;
  readonly #assigned = new Map<bigint, number>();

  constructor(slotCount: number) {
    this.#slotCount = slotCount;
  }

  slotOf(id: bigint): number | undefined {
    return this.#assigned.get(id);
  }

  update(currentIds: readonly bigint[]): AssignResult {
    const current = new Set(currentIds);
    for (const id of this.#assigned.keys()) {
      if (!current.has(id)) this.#assigned.delete(id);
    }

    const used = new Set(this.#assigned.values());
    const placed: AssignResult['placed'] = [];
    const unplaced: bigint[] = [];

    for (const id of currentIds) {
      if (this.#assigned.has(id)) continue;
      let slot = 0;
      while (slot < this.#slotCount && used.has(slot)) slot++;
      if (slot === this.#slotCount) {
        unplaced.push(id);
        continue;
      }
      this.#assigned.set(id, slot);
      used.add(slot);
      placed.push({ id, slot });
    }

    return { placed, unplaced };
  }
}

/**
 * Where a table should snap to after the user moved it, or undefined to leave it.
 * Only a pure move (same size as before) near its slot snaps, and only the
 * position is corrected: a resized table keeps its new size.
 */
export function magnetPosition(
  current: Rect,
  previous: Rect,
  slot: Rect,
  distance: number,
): { x: number; y: number } | undefined {
  if (distance <= 0) return undefined;
  if (current.width !== previous.width || current.height !== previous.height) return undefined; // resized
  if (current.x === previous.x && current.y === previous.y) return undefined; // not moved
  if (current.x === slot.x && current.y === slot.y) return undefined; // already there
  if (Math.abs(current.x - slot.x) > distance || Math.abs(current.y - slot.y) > distance) return undefined; // moved away on purpose
  return { x: slot.x, y: slot.y };
}

/**
 * Remembers the last rect of each table and reports the ones that must snap.
 * Call `check` only while no mouse button is held, so drags in progress are ignored.
 */
export class Magnet {
  readonly #distance: number;
  readonly #previous = new Map<bigint, Rect>();

  constructor(distance: number) {
    this.#distance = distance;
  }

  check(tables: ReadonlyArray<{ id: bigint; rect: Rect; slot: Rect | undefined }>): Array<{ id: bigint; x: number; y: number }> {
    const moves: Array<{ id: bigint; x: number; y: number }> = [];
    const seen = new Set<bigint>();

    for (const { id, rect, slot } of tables) {
      seen.add(id);
      const previous = this.#previous.get(id);
      this.#previous.set(id, rect);
      if (!previous || !slot) continue;

      const target = magnetPosition(rect, previous, slot, this.#distance);
      if (!target) continue;
      moves.push({ id, ...target });
      // Take a fresh baseline next time: if the client refuses the position we
      // must not keep snapping in a loop.
      this.#previous.delete(id);
    }

    for (const id of this.#previous.keys()) {
      if (!seen.has(id)) this.#previous.delete(id);
    }
    return moves;
  }

  /** Forget a table's rect, e.g. right after the tool moved it. */
  forget(id: bigint): void {
    this.#previous.delete(id);
  }
}
