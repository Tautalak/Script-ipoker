import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError, deleteLayout, loadConfig, renameLayout, saveConfig, type Config, type Layout } from './config.ts';
import { findTables, Magnet, matchSite, nearestSlot, SlotAssigner, sortByPosition, type Table } from './tables.ts';
import { acquireLock, AlreadyRunningError } from './lock.ts';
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
  menu              Interactive menu (used by the PokerTiler.cmd launcher)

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

  // Two long-running instances would fight over the same tables.
  if (command === 'watch' || command === 'rng' || command === 'menu') {
    try {
      acquireLock(join(dirname(resolve(configPath)), 'tiler.lock'));
    } catch (err) {
      if (err instanceof AlreadyRunningError && command === 'menu') {
        throw new ConfigError(
          `Poker Tiler ya está abierto en otra ventana (PID ${err.pid}). Ciérrala antes de abrir otra.\n` +
            '(Si no hay ninguna abierta, borra el archivo tiler.lock de la carpeta y vuelve a probar.)',
        );
      }
      throw err;
    }
  }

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
    case 'menu':
      return menu(configPath);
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
async function watch(config: Config, layout: Layout | undefined, siteFilter: string | undefined): Promise<void> {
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
  console.log(`Watching (${parts.join(', ')}). Press Q to stop.`);

  const runTick = safe('Tick', tick);
  runTick();
  const timers = [setInterval(runTick, config.pollIntervalMs)];
  if (overlays) {
    timers.push(setInterval(safe('Overlay', () => overlays.render(Date.now())), OVERLAY_FRAME_MS));
  }

  await waitForStopKey();
  timers.forEach(clearInterval);
  overlays?.destroyAll();
  console.log('Stopped.');
}

/**
 * Resolves on Q or Ctrl+C. With a real console, stdin goes to raw mode so Ctrl+C
 * arrives as a key (no "Terminate batch job?" prompt in the launcher).
 */
function waitForStopKey(): Promise<void> {
  const stdin = process.stdin;
  return new Promise((resolve) => {
    const stop = (): void => {
      process.off('SIGINT', stop);
      if (stdin.isTTY) {
        stdin.off('data', onKey);
        stdin.setRawMode(false);
        stdin.pause();
      }
      resolve();
    };
    const onKey = (data: Buffer): void => {
      const key = data.toString();
      if (key === 'q' || key === 'Q' || key === '\u0003') stop();
    };
    process.on('SIGINT', stop);
    if (stdin.isTTY) {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on('data', onKey);
    }
  });
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Interactive menu for the launcher. User-facing text is Spanish on purpose. */
async function menu(configPath: string): Promise<void> {
  for (;;) {
    const config = loadConfig(configPath); // reloaded each time: "save" changes it
    const layouts = Object.entries(config.layouts).filter(([, l]) => l.slots.length > 0);

    console.clear();
    console.log('=== Poker Tiler ===\n');
    console.log(`Mesas detectadas ahora: ${describeDetected(config)}\n`);
    layouts.forEach(([name, l], i) => console.log(`  ${i + 1}) Jugar con "${name}" (${l.slots.length} mesas)`));
    if (layouts.length === 0) console.log('  (todavía no tienes layouts: usa G para crear uno)');
    console.log('  G) Guardar las mesas abiertas como layout');
    console.log('  R) Solo RNG, sin colocar mesas');
    console.log('  E) Borrar o renombrar un layout');
    console.log('  V) Ver ventanas abiertas (para configurar una sala nueva)');
    console.log('  S) Salir\n');

    const choice = (await ask('Elige una opción: ')).toLowerCase();
    try {
      const index = Number.parseInt(choice, 10) - 1;
      const picked = layouts[index];
      if (picked && String(index + 1) === choice) {
        config.rng.enabled = true;
        console.log(`\nJugando con "${picked[0]}". Abre tus mesas. Pulsa Q para volver al menú.\n`);
        await watch(config, picked[1], undefined);
      } else if (choice === 'r') {
        console.log('\nRNG activo. Pulsa Q para volver al menú.\n');
        await watch(config, undefined, undefined);
      } else if (choice === 'v') {
        console.log('');
        list(config, false);
        await ask('\nHaz una captura de esta tabla y pulsa Enter para volver al menú.');
      } else if (choice === 'g') {
        await saveFromMenu(config, configPath);
      } else if (choice === 'e') {
        await editLayoutsFromMenu(config, configPath);
      } else if (choice === 's') {
        return;
      }
    } catch (err) {
      console.error(`\nError: ${err instanceof Error ? err.message : String(err)}`);
      await ask('Pulsa Enter para volver al menú.');
    }
  }
}

/** e.g. "pokerstars 4 · winamax 1", or a hint when nothing is recognised. */
function describeDetected(config: Config): string {
  const counts = new Map<string, number>();
  for (const table of getTables(config, undefined, { includeMinimized: true })) {
    counts.set(table.site, (counts.get(table.site) ?? 0) + 1);
  }
  if (counts.size === 0) return 'ninguna (abre alguna mesa; si no aparece, usa V)';
  const unverified = new Set(config.sites.filter((s) => s.verified === false).map((s) => s.name));
  const parts = [...counts].map(([site, n]) => `${site}${unverified.has(site) ? '*' : ''} ${n}`);
  const note = [...counts.keys()].some((site) => unverified.has(site))
    ? '\n  (* regla sin verificar: comprueba con V que solo cuenta mesas)'
    : '';
  return parts.join(' · ') + note;
}

async function editLayoutsFromMenu(config: Config, configPath: string): Promise<void> {
  const names = Object.keys(config.layouts);
  if (names.length === 0) {
    await ask('\nNo hay layouts. Pulsa Enter para volver al menú.');
    return;
  }
  console.log('');
  names.forEach((name, i) => console.log(`  ${i + 1}) ${name} (${config.layouts[name]?.slots.length ?? 0} mesas)`));
  const picked = names[Number.parseInt(await ask('\n¿Qué layout? (número, Enter para cancelar): '), 10) - 1];
  if (!picked) return;

  const action = (await ask(`"${picked}": (b)orrar, (r)enombrar o Enter para cancelar: `)).toLowerCase();
  if (action === 'b') {
    if ((await ask(`¿Seguro que quieres borrar "${picked}"? (s/n): `)).toLowerCase() !== 's') return;
    deleteLayout(config, picked);
    saveConfig(configPath, config);
    await ask(`\n"${picked}" borrado. Pulsa Enter para volver al menú.`);
  } else if (action === 'r') {
    const to = await ask('Nuevo nombre: ');
    renameLayout(config, picked, to);
    saveConfig(configPath, config);
    await ask(`\n"${picked}" ahora se llama "${to}". Pulsa Enter para volver al menú.`);
  }
}

async function saveFromMenu(config: Config, configPath: string): Promise<void> {
  console.log('\nColoca las mesas abiertas exactamente donde las quieres.');
  const name = (await ask('Nombre del layout [main]: ')) || 'main';
  if (config.layouts[name]) {
    const ok = (await ask(`"${name}" ya existe. ¿Sobrescribir? (s/n): `)).toLowerCase();
    if (ok !== 's') return;
  }
  save(config, configPath, name);
  await ask('\nPulsa Enter para volver al menú.');
}

function place(table: Table, layout: Layout, slot: number): void {
  const rect = layout.slots[slot];
  if (!rect) return;
  const ok = win32.moveWindow(table.id, rect);
  console.log(`${ok ? 'Placed' : 'FAILED to place'} [${table.site}] "${table.title}" -> slot #${slot + 1}`);
  if (!ok) hintElevation();
}

let elevationHinted = false;

/** Most move failures come from a poker client running as administrator (UIPI). */
function hintElevation(): void {
  if (elevationHinted) return;
  elevationHinted = true;
  console.log(
    '  Hint: Windows refused to move the window. If the poker client runs as administrator,\n' +
      '  run this tool as administrator too (the PokerTiler launcher already does).',
  );
}

/** Moves a table to a slot's position, keeping the table's current size. */
function snapTo(table: Table, layout: Layout, slot: number): void {
  const rect = layout.slots[slot];
  if (!rect || (table.rect.x === rect.x && table.rect.y === rect.y)) return;
  if (!win32.moveWindowTo(table.id, rect.x, rect.y)) {
    console.log(`FAILED to snap [${table.site}] "${table.title}" -> slot #${slot + 1}`);
    hintElevation();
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

main().then(() => process.exit(0), (err: unknown) => {
  console.error(err instanceof ConfigError || err instanceof AlreadyRunningError ? err.message : err);
  process.exit(1);
});
