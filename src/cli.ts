import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, saveConfig, type Config, type Layout } from './config.ts';
import { findTables, matchSite, SlotAssigner, sortByPosition, type Table } from './tables.ts';
import type * as Win32 from './win32.ts';

// Loaded lazily so --help and config errors work without user32.dll.
let win32: typeof Win32;

const USAGE = `Usage: npm run tiler -- <command> [layout] [options]

Commands:
  list              Show visible windows (use it to write the site matchers)
  save <layout>     Store the current position of every open table as <layout>
  apply <layout>    Move the open tables into the slots of <layout> once
  watch <layout>    Keep running: every new table goes to the first free slot

Options:
  --config <path>   Config file (default: config.json)
  --tables          With "list": show only windows that match a site
  --site <name>     With "apply"/"watch": only handle tables of this site`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: 'config.json' },
      tables: { type: 'boolean', default: false },
      site: { type: 'string' },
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
      return watch(config, getLayout(config, requireName(layoutName)), values.site);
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

function watch(config: Config, layout: Layout, siteFilter: string | undefined): void {
  const assigner = new SlotAssigner(layout.slots.length);
  const warned = new Set<bigint>();

  const tick = (): void => {
    const tables = sortByPosition(getTables(config, siteFilter));
    const byId = new Map(tables.map((t) => [t.id, t]));
    const { placed, unplaced } = assigner.update(tables.map((t) => t.id));

    for (const { id, slot } of placed) {
      const table = byId.get(id);
      if (table) place(table, layout, slot);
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

  const run = (): void => {
    try {
      tick();
    } catch (err) {
      // A window can close mid-tick; log and keep watching.
      console.error(`Tick failed: ${(err as Error).message}`);
    }
  };

  console.log(`Watching (${layout.slots.length} slots, every ${config.pollIntervalMs} ms). Ctrl+C to stop.`);
  run();
  const timer = setInterval(run, config.pollIntervalMs);
  process.on('SIGINT', () => {
    clearInterval(timer);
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

function getTables(config: Config, siteFilter?: string): Table[] {
  if (siteFilter && !config.sites.some((s) => s.name === siteFilter)) {
    throw new ConfigError(`Unknown site "${siteFilter}"`);
  }
  const sites = siteFilter ? config.sites.filter((s) => s.name === siteFilter) : config.sites;
  // Minimized tables don't take a slot; they get one when restored.
  return findTables(win32.listWindows().filter((w) => !w.minimized), sites);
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
