import { readFileSync, writeFileSync } from 'node:fs';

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
  sites: SiteMatcher[];
  layouts: Record<string, Layout>;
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

  return { pollIntervalMs, sites, layouts };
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
