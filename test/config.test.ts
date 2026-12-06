import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConfigError, deleteLayout, loadBuiltInSites, mergeSites, parseConfig, renameLayout, saveConfig } from '../src/config.ts';

const exampleRaw = () => JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'));

describe('built-in sites', () => {
  it('loads and validates sites.json', () => {
    const names = loadBuiltInSites().map((s) => s.name);
    assert.ok(names.includes('pokerstars'));
    assert.ok(names.includes('winamax'));
  });
});

describe('parseConfig', () => {
  it('accepts the example config and merges built-in sites', () => {
    const config = parseConfig(exampleRaw(), loadBuiltInSites());
    assert.ok(config.sites.some((s) => s.name === 'winamax'));
    assert.deepEqual(config.customSites, []);
    assert.equal(config.layouts.grid4?.slots.length, 4);
    assert.equal(config.rng.enabled, true);
  });

  it('applies defaults', () => {
    const config = parseConfig({});
    assert.equal(config.pollIntervalMs, 500);
    assert.equal(config.magnet, true);
    assert.deepEqual(config.layouts, {});
    assert.equal(config.rng.enabled, false);
    assert.equal(config.rng.intervalSeconds, 60);
  });

  it('ignores the legacy "sites" key in favour of the built-in list', () => {
    const builtIn = [{ name: 'pokerstars', exe: 'PokerStars.exe', classPattern: '^GLFW30$' }];
    const config = parseConfig({ sites: [{ name: 'pokerstars', exe: 'PokerStars.exe', classPattern: '^Old$' }] }, builtIn);
    assert.equal(config.sites[0]?.classPattern, '^GLFW30$');
  });

  it('lets customSites add sites and override built-in ones by name', () => {
    const builtIn = [{ name: 'a', exe: 'a.exe' }, { name: 'b', exe: 'b.exe' }];
    const config = parseConfig({ customSites: [{ name: 'b', exe: 'b2.exe' }, { name: 'c', exe: 'c.exe' }] }, builtIn);
    assert.deepEqual(config.sites.map((s) => s.exe), ['a.exe', 'b2.exe', 'c.exe']);
  });

  it('merges a partial rng block with defaults', () => {
    const config = parseConfig({ rng: { enabled: true, intervalSeconds: 15 } });
    assert.equal(config.rng.intervalSeconds, 15);
    assert.equal(config.rng.max, 99);
  });

  it('allows negative coordinates (secondary monitors)', () => {
    const config = parseConfig({ layouts: { l: { slots: [{ x: -1920, y: -100, width: 800, height: 600 }] } } });
    assert.equal(config.layouts.l?.slots[0]?.x, -1920);
  });

  it('rejects invalid input', () => {
    const cases: unknown[] = [
      null,
      { customSites: {} },
      { customSites: [{ name: 'a' }] },
      { customSites: [{ name: 'a', exe: 'a.exe', classPattern: '(' }] },
      { customSites: [{ name: 'a', exe: 'a.exe' }, { name: 'a', exe: 'b.exe' }] },
      { layouts: { l: { slots: [{ x: 0, y: 0, width: 0, height: 10 }] } } },
      { pollIntervalMs: -1 },
      { magnet: 'yes' },
      { rng: { corner: 'middle' } },
      { rng: { min: 10, max: 5 } },
      { rng: { opacity: 300 } },
      { rng: { enabled: 'yes' } },
    ];
    for (const raw of cases) assert.throws(() => parseConfig(raw), ConfigError, JSON.stringify(raw));
  });
});

describe('saveConfig', () => {
  it('writes custom sites and layouts but not the built-in matchers', () => {
    const config = parseConfig({ customSites: [{ name: 'c', exe: 'c.exe' }] }, [{ name: 'a', exe: 'a.exe' }]);
    config.layouts.main = { slots: [{ x: 0, y: 0, width: 10, height: 10 }] };
    const path = join(mkdtempSync(join(tmpdir(), 'tiler-')), 'config.json');
    saveConfig(path, config);
    const written = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(written.sites, undefined);
    assert.deepEqual(written.customSites, [{ name: 'c', exe: 'c.exe' }]);
    assert.equal(written.layouts.main.slots.length, 1);
  });
});

describe('mergeSites', () => {
  it('keeps built-in order and appends custom ones', () => {
    const merged = mergeSites([{ name: 'a', exe: 'a.exe' }], [{ name: 'b', exe: 'b.exe' }]);
    assert.deepEqual(merged.map((s) => s.name), ['a', 'b']);
  });
});

describe('layout editing', () => {
  const make = () => parseConfig({
    layouts: {
      a: { slots: [{ x: 0, y: 0, width: 1, height: 1 }] },
      b: { slots: [{ x: 1, y: 1, width: 1, height: 1 }] },
      c: { slots: [{ x: 2, y: 2, width: 1, height: 1 }] },
    },
  });

  it('deletes a layout', () => {
    const config = make();
    deleteLayout(config, 'b');
    assert.deepEqual(Object.keys(config.layouts), ['a', 'c']);
    assert.throws(() => deleteLayout(config, 'b'), ConfigError);
  });

  it('renames keeping order and slots', () => {
    const config = make();
    renameLayout(config, 'b', 'six');
    assert.deepEqual(Object.keys(config.layouts), ['a', 'six', 'c']);
    assert.equal(config.layouts.six?.slots[0]?.x, 1);
  });

  it('refuses to rename onto an existing, empty or missing name', () => {
    const config = make();
    assert.throws(() => renameLayout(config, 'a', 'c'), ConfigError);
    assert.throws(() => renameLayout(config, 'a', '  '), ConfigError);
    assert.throws(() => renameLayout(config, 'zzz', 'y'), ConfigError);
    assert.deepEqual(Object.keys(config.layouts), ['a', 'b', 'c']);
  });
});
