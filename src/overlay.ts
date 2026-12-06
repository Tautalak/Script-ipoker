import { overlayRect, RngBoard, type RngConfig } from './rng.ts';
import type * as Win32 from './win32.ts';

/** How often overlays follow their table and repaint. Separate from (and faster than) table discovery. */
export const OVERLAY_FRAME_MS = 50;

/** One RNG overlay per table, glued to the table and hidden while it's minimized. */
export class RngOverlays {
  readonly #win32: typeof Win32;
  readonly #cfg: RngConfig;
  readonly #board: RngBoard;
  /** table window id -> overlay window id */
  readonly #overlays = new Map<bigint, bigint>();

  constructor(win32: typeof Win32, cfg: RngConfig) {
    this.#win32 = win32;
    this.#cfg = cfg;
    this.#board = new RngBoard(cfg);
    win32.initOverlays({ ...cfg, clickable: cfg.clickToReroll }, (overlayId) => this.#reroll(overlayId));
  }

  /** Creates overlays for new tables and removes the ones of closed tables. */
  sync(tableIds: readonly bigint[]): void {
    const current = new Set(tableIds);
    for (const [tableId, overlayId] of this.#overlays) {
      if (!current.has(tableId)) this.#remove(tableId, overlayId);
    }
    for (const tableId of tableIds) {
      if (!this.#overlays.has(tableId)) this.#overlays.set(tableId, this.#win32.createOverlay());
    }
  }

  render(nowMs: number): void {
    for (const [tableId, overlayId] of this.#overlays) {
      const state = this.#win32.getWindowState(tableId);
      if (!state.exists) {
        this.#remove(tableId, overlayId);
        continue;
      }
      const value = this.#board.valueFor(tableId, nowMs);
      this.#win32.updateOverlay(
        overlayId,
        overlayRect(state.rect, this.#cfg),
        String(value),
        state.visible && !state.minimized,
      );
    }
    this.#win32.pumpMessages();
  }

  destroyAll(): void {
    for (const [tableId, overlayId] of this.#overlays) this.#remove(tableId, overlayId);
  }

  #reroll(overlayId: bigint): void {
    for (const [tableId, id] of this.#overlays) {
      if (id !== overlayId) continue;
      this.#board.reroll(tableId, Date.now());
      return; // the next frame (≤ OVERLAY_FRAME_MS) paints the new value
    }
  }

  #remove(tableId: bigint, overlayId: bigint): void {
    this.#win32.destroyOverlay(overlayId);
    this.#overlays.delete(tableId);
    this.#board.forget(tableId);
  }
}
