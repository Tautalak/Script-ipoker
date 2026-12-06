import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, saveConfig, type Config, type Layout } from './config.ts';
import { findTables, Magnet, matchSite, nearestSlot, SlotAssigner, sortByPosition, type Table } from './tables.ts';
import { OVERLAY_FRAME_MS, RngOverlays } from './overlay.ts';
import type * as Win32 from './win32.ts';

// Loaded lazily so --help and config errors work without user32.dll.
let win32: typeof Win32;

const USAGE = `Usage: npm run tiler -- <command> [layout] [options]

Commands:
  list              Show visible windows (use it to write the site matchers)
  save <layout>     Store the current position of every open table as <layout>
  apply <layout>    Move the open tables into the slots of <layout> once
  watch <layout>    Keep running: every new table goes to the first free slot
                    (also shows the RNG on each table with --rng or "rng.enabled": true)
  rng               Keep running: only show the RNG on each table, no placing

Options:
  --config <path>   Config file (default: config.json)
  --tables          With "list": show only windows that match a site
  --rng             With "watch": show the RNG even if disabled in the config
  --site <name>     With "apply"/"watch"/"rng": only handle tables of this site`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: 'config.json' },
      tables: { type: 'boolean', default: false },
      site: { type: 'string' },
      rng: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const [command, layoutName] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }

  const configPath = values.config;
  const config = loadConfig(configPath);
  if (process.platform !== 'win32') throw new ConfigError('This tool only runs on Windows.');
  win32 = await import('./win32.ts');
  win32.enableDpiAwareness();

  switch (command) {
    case 'list':
      return list(config, values.tables);
    case 'save':
      return save(config, configPath, requireName(layoutName));
    case 'apply':
      return apply(getLayout(config, requireName(layoutName)), getTables(config, values.site));
    case 'watch':
      if (values.rng) config.rng.enabled = true;
      return watch(config, getLayout(config, requireName(layoutName)), values.site);
    case 'rng':
      return watch(config, undefined, values.site);
    default:
      throw new ConfigError(`Unknown command "${command}"\n\n${USAGE}`);
  }
}

function list(config: Config, onlyTables: boolean): void {
  const rows = win32.listWindows()
    .map((win) => ({ win, site: matchSite(win, config.sites)?.name ?? '' }))
    .filter(({ site }) => !onlyTables || site !== '');

  if (rows.length === 0) {
    console.log(onlyTables ? 'No table matches the configured sites.' : 'No visible windows.');
    return;
  }
  console.table(
    rows.map(({ win, site }) => ({
      site,
      exe: win.exe,
      class: win.className,
      pos: win.minimized ? 'minimized' : `${win.rect.x},${win.rect.y}`,
      size: `${win.rect.width}x${win.rect.height}`,
      title: win.title.length > 60 ? `${win.title.slice(0, 57)}...` : win.title,
    })),
  );
}

function save(config: Config, configPath: string, name: string): void {
  const tables = sortByPosition(getTables(config));
  if (tables.length === 0) {
    throw new ConfigError('No open tables found. Open and place your tables first (check matchers with "list").');
  }
  config.layouts[name] = { slots: tables.map((t) => t.rect) };
  saveConfig(configPath, config);
  console.log(`Saved layout "${name}" with ${tables.length} slot(s):`);
  tables.forEach((t, i) => console.log(`  #${i + 1} ${t.rect.width}x${t.rect.height} at ${t.rect.x},${t.rect.y}  [${t.site}]`));
}

function apply(layout: Layout, tables: Table[]): void {
  const sorted = sortByPosition(tables);
  sorted.slice(0, layout.slots.length).forEach((table, i) => place(table, layout, i));
  const extra = sorted.length - layout.slots.length;
  if (extra > 0) console.warn(`${extra} table(s) left in place: the layout only has ${layout.slots.length} slot(s).`);
}

/**
 * Long-running loop. With a layout it places new tables into slots; with RNG
 * enabled (or no layout, i.e. the "rng" command) it draws a number on each table.
 */
function watch(config: Config, layout: Layout | undefined, siteFilter: string | undefined): void {
  const assigner = layout ? new SlotAssigner(layout.slots.length) : undefined;
  const magnet = layout && config.magnet ? new Magnet() : undefined;
  const overlays = !layout || config.rng.enabled ? new RngOverlays(win32, config.rng) : undefined;
  const warned = new Set<bigint>();

  const tick = (): void => {
    const all = getTables(config, siteFilter, { includeMinimized: true });
    overlays?.sync(all.map((t) => t.id));
    if (!assigner || !layout) return;

    // Minimized tables don't take a slot; they get one when restored.
    const tables = sortByPosition(all.filter((t) => !t.minimized));
    const byId = new Map(tables.map((t) => [t.id, t]));
    const { placed, unplaced } = assigner.update(tables.map((t) => t.id));

    for (const { id, slot } of placed) {
      const table = byId.get(id);
      if (table) place(table, layout, slot);
      magnet?.forget(id);
    }

    // While a button is held the user may be dragging or resizing: wait for the drop.
    if (magnet && !win32.isMouseButtonDown()) {
      const justPlaced = new Set(placed.map((p) => p.id));
      const settled = tables.filter((t) => !justPlaced.has(t.id));
      for (const id of magnet.dropped(settled)) {
        const table = byId.get(id);
        if (!table || assigner.slotOf(id) === undefined) continue; // tables without a slot stay free
        const target = nearestSlot(table.rect, layout.slots);
        const displaced = assigner.moveTo(id, target);
        snapTo(table, layout, target);
        magnet.forget(id);
        if (displaced !== undefined) {
          const other = byId.get(displaced);
          const otherSlot = assigner.slotOf(displaced);
          if (other && otherSlot !== undefined) snapTo(other, layout, otherSlot);
          magnet.forget(displaced);
        }
      }
    }

    for (const id of unplaced) {
      if (warned.has(id)) continue;
      warned.add(id);
      console.warn(`No free slot for "${byId.get(id)?.title}"; it stays where it is.`);
    }
    for (const id of warned) {
      if (!unplaced.includes(id)) warned.delete(id);
    }
  };

  // A window can close mid-call; log and keep running.
  const safe = (label: string, fn: () => void) => (): void => {
    try {
      fn();
    } catch (err) {
      console.error(`${label} failed: ${(err as Error).message}`);
    }
  };

  const parts = [
    layout && `${layout.slots.length} slots`,
    magnet && 'magnet',
    overlays && `RNG ${config.rng.min}-${config.rng.max} every ${config.rng.intervalSeconds}s`,
  ].filter(Boolean);
  console.log(`Watching (${parts.join(', ')}). Ctrl+C to stop.`);

  const runTick = safe('Tick', tick);
  runTick();
  const timers = [setInterval(runTick, config.pollIntervalMs)];
  if (overlays) {
    timers.push(setInterval(safe('Overlay', () => overlays.render(Date.now())), OVERLAY_FRAME_MS));
  }

  process.on('SIGINT', () => {
    timers.forEach(clearInterval);
    overlays?.destroyAll();
    console.log('\nStopped.');
    process.exit(0);
  });
}

function place(table: Table, layout: Layout, slot: number): void {
  const rect = layout.slots[slot];
  if (!rect) return;
  const ok = win32.moveWindow(table.id, rect);
  console.log(`${ok ? 'Placed' : 'FAILED to place'} [${table.site}] "${table.title}" -> slot #${slot + 1}`);
}

/** Moves a table to a slot's position, keeping the table's current size. */
function snapTo(table: Table, layout: Layout, slot: number): void {
  const rect = layout.slots[slot];
  if (!rect || (table.rect.x === rect.x && table.rect.y === rect.y)) return;
  if (!win32.moveWindowTo(table.id, rect.x, rect.y)) {
    console.log(`FAILED to snap [${table.site}] "${table.title}" -> slot #${slot + 1}`);
  }
}

function getTables(config: Config, siteFilter?: string, opts = { includeMinimized: false }): Table[] {
  if (siteFilter && !config.sites.some((s) => s.name === siteFilter)) {
    throw new ConfigError(`Unknown site "${siteFilter}"`);
  }
  const sites = siteFilter ? config.sites.filter((s) => s.name === siteFilter) : config.sites;
  const windows = win32.listWindows();
  return findTables(opts.includeMinimized ? windows : windows.filter((w) => !w.minimized), sites);
}

function getLayout(config: Config, name: string): Layout {
  const layout = config.layouts[name];
  if (!layout || layout.slots.length === 0) {
    const known = Object.keys(config.layouts).join(', ') || 'none';
    throw new ConfigError(`Layout "${name}" not found or empty (known: ${known}). Create it with "save".`);
  }
  return layout;
}

function requireName(name: string | undefined): string {
  if (!name) throw new ConfigError(`This command needs a layout name.\n\n${USAGE}`);
  return name;
}

main().catch((err: unknown) => {
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
