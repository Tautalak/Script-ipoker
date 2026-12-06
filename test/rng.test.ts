import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { overlayRect, RNG_DEFAULTS, RngBoard, type RngConfig } from '../src/rng.ts';

const cfg: RngConfig = { ...RNG_DEFAULTS, intervalSeconds: 60, offsetX: 10, offsetY: 20, width: 50, height: 30 };
const table = { x: 100, y: 200, width: 800, height: 600 };

describe('overlayRect', () => {
  it('places the overlay inside the chosen corner', () => {
    assert.deepEqual(overlayRect(table, { ...cfg, corner: 'top-left' }), { x: 110, y: 220, width: 50, height: 30 });
    assert.deepEqual(overlayRect(table, { ...cfg, corner: 'top-right' }), { x: 840, y: 220, width: 50, height: 30 });
    assert.deepEqual(overlayRect(table, { ...cfg, corner: 'bottom-left' }), { x: 110, y: 750, width: 50, height: 30 });
    assert.deepEqual(overlayRect(table, { ...cfg, corner: 'bottom-right' }), { x: 840, y: 750, width: 50, height: 30 });
  });
});

describe('RngBoard', () => {
  function sequence(...values: number[]) {
    return () => {
      const v = values.shift();
      if (v === undefined) throw new Error('no more values');
      return v;
    };
  }

  it('keeps the value within a period and rolls a new one in the next', () => {
    const board = new RngBoard(cfg, sequence(7, 42));
    assert.equal(board.valueFor(1n, 0), 7);
    assert.equal(board.valueFor(1n, 59_999), 7);
    assert.equal(board.valueFor(1n, 60_000), 42);
  });

  it('gives each table its own value', () => {
    const board = new RngBoard(cfg, sequence(1, 2));
    assert.equal(board.valueFor(1n, 0), 1);
    assert.equal(board.valueFor(2n, 0), 2);
    assert.equal(board.valueFor(1n, 10), 1);
  });

  it('reroll replaces the value for the rest of the period', () => {
    const board = new RngBoard(cfg, sequence(5, 9, 3));
    assert.equal(board.valueFor(1n, 0), 5);
    assert.equal(board.reroll(1n, 1_000), 9);
    assert.equal(board.valueFor(1n, 30_000), 9);
    assert.equal(board.valueFor(1n, 60_000), 3);
  });

  it('rolls again for a table that was forgotten', () => {
    const board = new RngBoard(cfg, sequence(5, 9));
    board.valueFor(1n, 0);
    board.forget(1n);
    assert.equal(board.valueFor(1n, 0), 9);
  });

  it('default random stays within min..max inclusive', () => {
    const board = new RngBoard({ ...cfg, min: 0, max: 2 });
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) seen.add(board.valueFor(BigInt(i), 0));
    assert.deepEqual([...seen].sort(), [0, 1, 2]);
  });
});
