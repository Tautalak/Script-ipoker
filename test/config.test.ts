import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ConfigError, parseConfig } from '../src/config.ts';

describe('parseConfig', () => {
  it('accepts the example config', () => {
    const raw = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'));
    const config = parseConfig(raw);
    assert.equal(config.sites[0]?.name, 'pokerstars');
    assert.equal(config.layouts.grid4?.slots.length, 4);
  });

  it('applies defaults', () => {
    const config = parseConfig({ sites: [] });
    assert.equal(config.pollIntervalMs, 500);
    assert.deepEqual(config.layouts, {});
  });

  it('allows negative coordinates (secondary monitors)', () => {
    const config = parseConfig({ sites: [], layouts: { l: { slots: [{ x: -1920, y: -100, width: 800, height: 600 }] } } });
    assert.equal(config.layouts.l?.slots[0]?.x, -1920);
  });

  it('rejects invalid input', () => {
    const cases: unknown[] = [
      null,
      { sites: {} },
      { sites: [{ name: 'a' }] },
      { sites: [{ name: 'a', exe: 'a.exe', classPattern: '(' }] },
      { sites: [{ name: 'a', exe: 'a.exe' }, { name: 'a', exe: 'b.exe' }] },
      { sites: [], layouts: { l: { slots: [{ x: 0, y: 0, width: 0, height: 10 }] } } },
      { sites: [], pollIntervalMs: -1 },
    ];
    for (const raw of cases) assert.throws(() => parseConfig(raw), ConfigError, JSON.stringify(raw));
  });
});
