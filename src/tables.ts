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

  /**
   * Moves an assigned table to `slot`. If another table holds that slot, the two
   * swap and the displaced table's id is returned.
   */
  moveTo(id: bigint, slot: number): bigint | undefined {
    const from = this.#assigned.get(id);
    if (from === undefined || from === slot || slot < 0 || slot >= this.#slotCount) return undefined;
    let displaced: bigint | undefined;
    for (const [otherId, otherSlot] of this.#assigned) {
      if (otherSlot === slot) displaced = otherId;
    }
    this.#assigned.set(id, slot);
    if (displaced !== undefined) this.#assigned.set(displaced, from);
    return displaced;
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

/** Index of the slot whose centre is closest to the centre of `rect`. */
export function nearestSlot(rect: Rect, slots: readonly Rect[]): number {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  let best = 0;
  let bestDist = Infinity;
  slots.forEach((slot, i) => {
    const d = (slot.x + slot.width / 2 - cx) ** 2 + (slot.y + slot.height / 2 - cy) ** 2;
    if (d < bestDist) {
      best = i;
      bestDist = d;
    }
  });
  return best;
}

/**
 * Detects tables the user just moved and dropped: same size as the last
 * observation but a different position. Resizes (size changed) are ignored, so a
 * resized table keeps its new size. Call `dropped` only while no mouse button is
 * held, so drags in progress are ignored.
 */
export class Magnet {
  readonly #previous = new Map<bigint, Rect>();

  dropped(tables: ReadonlyArray<{ id: bigint; rect: Rect }>): bigint[] {
    const moved: bigint[] = [];
    const seen = new Set<bigint>();

    for (const { id, rect } of tables) {
      seen.add(id);
      const prev = this.#previous.get(id);
      this.#previous.set(id, rect);
      if (!prev) continue;
      const resized = rect.width !== prev.width || rect.height !== prev.height;
      const movedNow = rect.x !== prev.x || rect.y !== prev.y;
      if (!resized && movedNow) moved.push(id);
    }

    for (const id of this.#previous.keys()) {
      if (!seen.has(id)) this.#previous.delete(id);
    }
    return moved;
  }

  /**
   * Forget a table's rect after the tool moved it, so the move isn't mistaken for
   * a user drop (and a client that refuses the position can't cause a snap loop).
   */
  forget(id: bigint): void {
    this.#previous.delete(id);
  }
}
