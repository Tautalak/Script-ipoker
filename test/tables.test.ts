import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SiteMatcher } from '../src/config.ts';
import { findTables, matchSite, SlotAssigner, sortByPosition, type WindowInfo } from '../src/tables.ts';

function win(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    id: 1n,
    exe: 'PokerStars.exe',
    className: 'PokerStarsTableFrameClass',
    title: 'Table 1 - NL10',
    rect: { x: 0, y: 0, width: 800, height: 600 },
    minimized: false,
    ...overrides,
  };
}

const stars: SiteMatcher = {
  name: 'stars',
  exe: 'pokerstars.exe',
  classPattern: '^PokerStarsTableFrameClass$',
  titleExcludePattern: 'Lobby',
  minWidth: 300,
};

describe('matchSite', () => {
  it('matches exe case-insensitively and all rules', () => {
    assert.equal(matchSite(win(), [stars])?.name, 'stars');
  });

  it('rejects other exe, class, excluded title and small windows', () => {
    assert.equal(matchSite(win({ exe: 'GGnet.exe' }), [stars]), undefined);
    assert.equal(matchSite(win({ className: 'Other' }), [stars]), undefined);
    assert.equal(matchSite(win({ title: 'PokerStars Lobby' }), [stars]), undefined);
    assert.equal(matchSite(win({ rect: { x: 0, y: 0, width: 200, height: 600 } }), [stars]), undefined);
  });

  it('findTables tags each table with its site', () => {
    const tables = findTables([win(), win({ id: 2n, exe: 'notepad.exe' })], [stars]);
    assert.deepEqual(tables.map((t) => [t.id, t.site]), [[1n, 'stars']]);
  });
});

describe('sortByPosition', () => {
  it('orders rows top-to-bottom and left-to-right, tolerating small y offsets', () => {
    const at = (id: string, x: number, y: number) => ({ id, rect: { x, y, width: 10, height: 10 } });
    const sorted = sortByPosition([at('d', 960, 545), at('b', 960, 10), at('c', 0, 540), at('a', 0, 0)]);
    assert.deepEqual(sorted.map((i) => i.id), ['a', 'b', 'c', 'd']);
  });
});

describe('SlotAssigner', () => {
  it('fills slots in order and reports overflow', () => {
    const a = new SlotAssigner(2);
    const r = a.update([10n, 20n, 30n]);
    assert.deepEqual(r.placed, [{ id: 10n, slot: 0 }, { id: 20n, slot: 1 }]);
    assert.deepEqual(r.unplaced, [30n]);
  });

  it('keeps existing assignments and does not move them again', () => {
    const a = new SlotAssigner(2);
    a.update([10n]);
    const r = a.update([10n, 20n]);
    assert.deepEqual(r.placed, [{ id: 20n, slot: 1 }]);
  });

  it('reuses the slot of a closed table', () => {
    const a = new SlotAssigner(3);
    a.update([10n, 20n, 30n]);
    const r = a.update([10n, 30n, 40n]);
    assert.deepEqual(r.placed, [{ id: 40n, slot: 1 }]);
  });

  it('places an overflowed table once a slot frees up', () => {
    const a = new SlotAssigner(1);
    a.update([10n, 20n]);
    const r = a.update([20n]);
    assert.deepEqual(r.placed, [{ id: 20n, slot: 0 }]);
  });
});
