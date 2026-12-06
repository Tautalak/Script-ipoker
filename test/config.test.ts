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
    assert.equal(config.rng.enabled, true);
  });

  it('applies defaults', () => {
    const config = parseConfig({ sites: [] });
    assert.equal(config.pollIntervalMs, 500);
    assert.equal(config.magnetDistance, 80);
    assert.deepEqual(config.layouts, {});
    assert.equal(config.rng.enabled, false);
    assert.equal(config.rng.intervalSeconds, 60);
  });

  it('merges a partial rng block with defaults', () => {
    const config = parseConfig({ sites: [], rng: { enabled: true, intervalSeconds: 15 } });
    assert.equal(config.rng.intervalSeconds, 15);
    assert.equal(config.rng.max, 99);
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
      { sites: [], magnetDistance: -5 },
      { sites: [], rng: { corner: 'middle' } },
      { sites: [], rng: { min: 10, max: 5 } },
      { sites: [], rng: { opacity: 300 } },
      { sites: [], rng: { enabled: 'yes' } },
    ];
    for (const raw of cases) assert.throws(() => parseConfig(raw), ConfigError, JSON.stringify(raw));
  });
});
