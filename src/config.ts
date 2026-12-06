import { readFileSync, writeFileSync } from 'node:fs';
import { RNG_DEFAULTS, type Corner, type RngConfig } from './rng.ts';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rules that identify the table windows of one poker client. Every rule that is set must match. */
export interface SiteMatcher {
  name: string;
  /** Process executable name, case-insensitive (e.g. "PokerStars.exe"). */
  exe: string;
  /** Regex tested against the window class name. */
  classPattern?: string;
  /** Regex tested against the window title. */
  titlePattern?: string;
  /** Regex that rejects a window when its title matches (lobby, cashier...). */
  titleExcludePattern?: string;
  /** Windows smaller than this are ignored (popups, dialogs). */
  minWidth?: number;
  minHeight?: number;
}

export interface Layout {
  slots: Rect[];
}

export interface Config {
  pollIntervalMs: number;
  /** A table dropped within this many px of its slot snaps back to it. 0 disables the magnet. */
  magnetDistance: number;
  sites: SiteMatcher[];
  layouts: Record<string, Layout>;
  rng: RngConfig;
}

export class ConfigError extends Error {}

export function loadConfig(path: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    const hint = (err as NodeJS.ErrnoException).code === 'ENOENT' ? ' (copy config.example.json to config.json)' : '';
    throw new ConfigError(`Cannot read config "${path}": ${(err as Error).message}${hint}`);
  }
  return parseConfig(raw);
}

export function saveConfig(path: string, config: Config): void {
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export function parseConfig(raw: unknown): Config {
  if (!isObject(raw)) throw new ConfigError('Config must be a JSON object');

  const pollIntervalMs = raw.pollIntervalMs ?? 500;
  if (!isPositiveInt(pollIntervalMs)) throw new ConfigError('pollIntervalMs must be a positive integer');

  if (!Array.isArray(raw.sites)) throw new ConfigError('sites must be an array');
  const sites = raw.sites.map((site, i) => parseSite(site, `sites[${i}]`));

  const names = new Set<string>();
  for (const site of sites) {
    if (names.has(site.name)) throw new ConfigError(`Duplicate site name "${site.name}"`);
    names.add(site.name);
  }

  const rawLayouts = raw.layouts ?? {};
  if (!isObject(rawLayouts)) throw new ConfigError('layouts must be an object');
  const layouts: Record<string, Layout> = {};
  for (const [name, layout] of Object.entries(rawLayouts)) {
    if (!isObject(layout) || !Array.isArray(layout.slots)) {
      throw new ConfigError(`layouts.${name}.slots must be an array`);
    }
    layouts[name] = { slots: layout.slots.map((slot, i) => parseRect(slot, `layouts.${name}.slots[${i}]`)) };
  }

  const magnetDistance = raw.magnetDistance ?? 80;
  if (!Number.isInteger(magnetDistance) || (magnetDistance as number) < 0) {
    throw new ConfigError('magnetDistance must be an integer >= 0');
  }

  return { pollIntervalMs, magnetDistance: magnetDistance as number, sites, layouts, rng: parseRng(raw.rng) };
}

const CORNERS: readonly Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

function parseRng(raw: unknown): RngConfig {
  if (raw === undefined) return { ...RNG_DEFAULTS };
  if (!isObject(raw)) throw new ConfigError('rng must be an object');
  const cfg = { ...RNG_DEFAULTS, ...raw } as Record<string, unknown>;

  for (const key of ['enabled', 'clickToReroll'] as const) {
    if (typeof cfg[key] !== 'boolean') throw new ConfigError(`rng.${key} must be true or false`);
  }
  if (!CORNERS.includes(cfg.corner as Corner)) throw new ConfigError(`rng.corner must be one of: ${CORNERS.join(', ')}`);
  for (const key of ['intervalSeconds', 'width', 'height', 'fontSize'] as const) {
    if (!isPositiveInt(cfg[key])) throw new ConfigError(`rng.${key} must be a positive integer`);
  }
  for (const key of ['min', 'max', 'offsetX', 'offsetY', 'opacity'] as const) {
    if (!Number.isInteger(cfg[key])) throw new ConfigError(`rng.${key} must be an integer`);
  }
  if ((cfg.min as number) >= (cfg.max as number)) throw new ConfigError('rng.min must be lower than rng.max');
  if ((cfg.opacity as number) < 0 || (cfg.opacity as number) > 255) throw new ConfigError('rng.opacity must be 0-255');

  return {
    enabled: cfg.enabled as boolean,
    intervalSeconds: cfg.intervalSeconds as number,
    min: cfg.min as number,
    max: cfg.max as number,
    corner: cfg.corner as Corner,
    offsetX: cfg.offsetX as number,
    offsetY: cfg.offsetY as number,
    width: cfg.width as number,
    height: cfg.height as number,
    fontSize: cfg.fontSize as number,
    opacity: cfg.opacity as number,
    clickToReroll: cfg.clickToReroll as boolean,
  };
}

function parseSite(raw: unknown, path: string): SiteMatcher {
  if (!isObject(raw)) throw new ConfigError(`${path} must be an object`);
  if (typeof raw.name !== 'string' || raw.name === '') throw new ConfigError(`${path}.name is required`);
  if (typeof raw.exe !== 'string' || raw.exe === '') throw new ConfigError(`${path}.exe is required`);

  const site: SiteMatcher = { name: raw.name, exe: raw.exe };
  for (const key of ['classPattern', 'titlePattern', 'titleExcludePattern'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new ConfigError(`${path}.${key} must be a string`);
    try {
      new RegExp(value);
    } catch {
      throw new ConfigError(`${path}.${key} is not a valid regex: ${value}`);
    }
    site[key] = value;
  }
  for (const key of ['minWidth', 'minHeight'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!isPositiveInt(value)) throw new ConfigError(`${path}.${key} must be a positive integer`);
    site[key] = value;
  }
  return site;
}

function parseRect(raw: unknown, path: string): Rect {
  if (!isObject(raw)) throw new ConfigError(`${path} must be an object`);
  const { x, y, width, height } = raw;
  // x/y can be negative: monitors left of / above the primary one.
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new ConfigError(`${path}.x/y must be integers`);
  if (!isPositiveInt(width) || !isPositiveInt(height)) {
    throw new ConfigError(`${path}.width/height must be positive integers`);
  }
  return { x: x as number, y: y as number, width, height };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}
