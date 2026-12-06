import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Magnet, nearestSlot, SlotAssigner } from '../src/tables.ts';

const at = (x: number, y: number, width = 800, height = 600) => ({ x, y, width, height });
// 2x2 grid of 960x540 slots
const slots = [at(0, 0, 960, 540), at(960, 0, 960, 540), at(0, 540, 960, 540), at(960, 540, 960, 540)];

describe('nearestSlot', () => {
  it('picks the slot whose centre is closest, however far the table was moved', () => {
    assert.equal(nearestSlot(at(20, 10, 960, 540), slots), 0);
    assert.equal(nearestSlot(at(900, 500, 960, 540), slots), 3);
    assert.equal(nearestSlot(at(1500, -200, 600, 400), slots), 1);
    assert.equal(nearestSlot(at(5000, 5000), slots), 3);
  });
});

describe('Magnet', () => {
  it('reports a drop when position changed and size did not', () => {
    const m = new Magnet();
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(0, 0) }]), []);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(700, 300) }]), [1n]);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(700, 300) }]), []);
  });

  it('ignores resizes, including from the left/top edge', () => {
    const m = new Magnet();
    m.dropped([{ id: 1n, rect: at(0, 0) }]);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(40, 0, 760, 600) }]), []);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(40, 0, 760, 600) }]), []);
  });

  it('does not report moves made by the tool after forget()', () => {
    const m = new Magnet();
    m.dropped([{ id: 1n, rect: at(0, 0) }]);
    m.forget(1n);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(960, 0) }]), []);
  });

  it('forgets closed tables', () => {
    const m = new Magnet();
    m.dropped([{ id: 1n, rect: at(0, 0) }]);
    m.dropped([]);
    assert.deepEqual(m.dropped([{ id: 1n, rect: at(500, 0) }]), []);
  });
});

describe('SlotAssigner.moveTo', () => {
  it('moves into a free slot', () => {
    const a = new SlotAssigner(3);
    a.update([10n]);
    assert.equal(a.moveTo(10n, 2), undefined);
    assert.equal(a.slotOf(10n), 2);
    // slot 0 is free again for the next table
    assert.deepEqual(a.update([10n, 20n]).placed, [{ id: 20n, slot: 0 }]);
  });

  it('swaps with the table holding the target slot', () => {
    const a = new SlotAssigner(2);
    a.update([10n, 20n]);
    assert.equal(a.moveTo(10n, 1), 20n);
    assert.equal(a.slotOf(10n), 1);
    assert.equal(a.slotOf(20n), 0);
  });

  it('is a no-op for the same slot, unknown tables and out-of-range slots', () => {
    const a = new SlotAssigner(2);
    a.update([10n]);
    assert.equal(a.moveTo(10n, 0), undefined);
    assert.equal(a.moveTo(99n, 1), undefined);
    assert.equal(a.moveTo(10n, 5), undefined);
    assert.equal(a.slotOf(10n), 0);
  });
});
