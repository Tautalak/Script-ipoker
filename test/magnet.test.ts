import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Magnet, magnetPosition } from '../src/tables.ts';

const slot = { x: 100, y: 100, width: 800, height: 600 };
const at = (x: number, y: number, width = 800, height = 600) => ({ x, y, width, height });

describe('magnetPosition', () => {
  it('snaps a small move back to the slot position', () => {
    assert.deepEqual(magnetPosition(at(130, 90), at(100, 100), slot, 80), { x: 100, y: 100 });
  });

  it('keeps the new size: a resized table snaps by position only on a later move', () => {
    assert.deepEqual(magnetPosition(at(120, 110, 600, 450), at(100, 100, 600, 450), slot, 80), { x: 100, y: 100 });
  });

  it('ignores resizes, even from the left/top edge', () => {
    assert.equal(magnetPosition(at(140, 100, 760, 600), at(100, 100), slot, 80), undefined);
  });

  it('leaves tables moved far away, unmoved ones and those already in place', () => {
    assert.equal(magnetPosition(at(300, 100), at(100, 100), slot, 80), undefined);
    assert.equal(magnetPosition(at(130, 90), at(130, 90), slot, 80), undefined);
    assert.equal(magnetPosition(at(100, 100), at(130, 90), slot, 80), undefined);
  });

  it('is disabled with distance 0', () => {
    assert.equal(magnetPosition(at(130, 90), at(100, 100), slot, 0), undefined);
  });
});

describe('Magnet', () => {
  it('needs a baseline before snapping, then snaps once and re-baselines', () => {
    const m = new Magnet(80);
    assert.deepEqual(m.check([{ id: 1n, rect: at(100, 100), slot }]), []);
    assert.deepEqual(m.check([{ id: 1n, rect: at(130, 90), slot }]), [{ id: 1n, x: 100, y: 100 }]);
    // Client refused the move and the table is still off-slot: no snap loop.
    assert.deepEqual(m.check([{ id: 1n, rect: at(130, 90), slot }]), []);
    assert.deepEqual(m.check([{ id: 1n, rect: at(130, 90), slot }]), []);
  });

  it('does not snap after a resize from the left edge settles', () => {
    const m = new Magnet(80);
    m.check([{ id: 1n, rect: at(100, 100), slot }]);
    assert.deepEqual(m.check([{ id: 1n, rect: at(140, 100, 760, 600), slot }]), []);
    assert.deepEqual(m.check([{ id: 1n, rect: at(140, 100, 760, 600), slot }]), []);
  });

  it('forgets closed tables', () => {
    const m = new Magnet(80);
    m.check([{ id: 1n, rect: at(100, 100), slot }]);
    m.check([]);
    assert.deepEqual(m.check([{ id: 1n, rect: at(130, 90), slot }]), []);
  });
});
