import { randomInt } from 'node:crypto';
import type { Rect } from './config.ts';

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface RngConfig {
  enabled: boolean;
  /** Every table gets a new number when the wall clock crosses a multiple of this. */
  intervalSeconds: number;
  min: number;
  max: number;
  corner: Corner;
  /** Distance from the chosen corner of the table, in px. */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  fontSize: number;
  /** 0 (invisible) - 255 (opaque). */
  opacity: number;
  /** Clicking the box rolls a new number; when false, clicks go through to the table. */
  clickToReroll: boolean;
}

export const RNG_DEFAULTS: RngConfig = {
  enabled: false,
  intervalSeconds: 60,
  min: 0,
  max: 99,
  corner: 'top-right',
  offsetX: 12,
  offsetY: 40,
  width: 48,
  height: 30,
  fontSize: 20,
  opacity: 230,
  clickToReroll: true,
};

/** Where the overlay goes for a table. */
export function overlayRect(table: Rect, cfg: RngConfig): Rect {
  const left = cfg.corner.endsWith('left');
  const top = cfg.corner.startsWith('top');
  return {
    x: left ? table.x + cfg.offsetX : table.x + table.width - cfg.offsetX - cfg.width,
    y: top ? table.y + cfg.offsetY : table.y + table.height - cfg.offsetY - cfg.height,
    width: cfg.width,
    height: cfg.height,
  };
}

/**
 * One independent random number per table. All tables roll at the same moment
 * (clock-aligned periods); a new table gets its own number immediately.
 */
export class RngBoard {
  readonly #cfg: RngConfig;
  readonly #random: (min: number, maxInclusive: number) => number;
  readonly #values = new Map<bigint, { period: number; value: number }>();

  constructor(cfg: RngConfig, random = (min: number, max: number) => randomInt(min, max + 1)) {
    this.#cfg = cfg;
    this.#random = random;
  }

  /** Current number for `id`, rolling a new one if its period ended. */
  valueFor(id: bigint, nowMs: number): number {
    const period = Math.floor(nowMs / (this.#cfg.intervalSeconds * 1000));
    const entry = this.#values.get(id);
    if (entry && entry.period === period) return entry.value;
    const value = this.#random(this.#cfg.min, this.#cfg.max);
    this.#values.set(id, { period, value });
    return value;
  }

  /** Rolls a new number for `id` now; it lasts until the current period ends. */
  reroll(id: bigint, nowMs: number): number {
    this.#values.delete(id);
    return this.valueFor(id, nowMs);
  }

  forget(id: bigint): void {
    this.#values.delete(id);
  }
}
