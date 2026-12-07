# poker-table-tiler

Small Windows CLI that places online poker table windows into slots **you** define.
You arrange your tables by hand once, save that arrangement as a layout, and from then on
every table you open is moved to the first free slot.

It only reads window titles/classes/positions and moves windows. It does not read game data
or interact with the poker clients in any other way.

## Requirements

- Windows 10 1703+ or Windows 11
- Node.js >= 22.18 (runs the TypeScript sources directly, no build step)

## Setup

```powershell
git clone https://github.com/Tautalak/Script-ipoker.git
cd Script-ipoker
npm install
copy config.example.json config.json
```

## Launcher (no typing)

Run once, from the project folder:

```powershell
.\create-shortcut.cmd
```

It puts a **Poker Tiler** shortcut on the desktop. Double-clicking it:

1. asks for administrator rights (needed when the poker client runs elevated),
2. updates the tool (`git pull`) and its dependencies,
3. opens a menu that shows how many tables of each room are recognised right now, and lets
   you play with one of your saved layouts (tiling + magnet + RNG), save the open tables as a
   layout, delete or rename a layout, show only the RNG, or list open windows (to add a room).

While playing, press **Q** in that window to go back to the menu.

Only one instance can run at a time (`watch`, `rng` and the menu share a lock file,
`tiler.lock`): two instances would fight over the same tables. A lock left behind by a closed
window is taken over automatically.

## Workflow

1. **Check your tables are recognised.** Open a couple of tables and run:

   ```powershell
   npm run tiler -- list --tables
   ```

   Only real tables should show up (no lobby, cashier or popups). Supported rooms are listed in
   [Poker rooms](#poker-rooms); for another one, see there how to add it.

2. **Create a layout.** Place your open tables exactly where you want them (any monitor, any
   size) and run:

   ```powershell
   npm run tiler -- save main
   ```

   Each table becomes a slot, numbered in reading order (top-to-bottom, left-to-right).
   Running `save` again with the same name overwrites the layout. You can keep several
   (`main`, `6tables`, `laptop`...). Slots can also be edited by hand in `config.json`.

3. **Use it.**

   ```powershell
   npm run tiler -- watch main            # keeps running; Q or Ctrl+C to stop
   npm run tiler -- apply main            # one-shot: tidy the tables open right now
   npm run tiler -- watch main --site gg  # only one client
   ```

   `watch` behaviour:
   - A new table takes the lowest free slot.
   - **Magnet:** when you move a table and drop it, it snaps to the nearest slot of the
     layout (by centre), however far you moved it. If that slot is taken, the two tables
     swap. Resizing never snaps: the table keeps its new size and later snaps only change
     its position. Nothing happens while a mouse button is held, so it never fights a drag.
     Tables without a slot (more tables than slots) stay free. Set `"magnet": false` to
     place tables freely.
   - Closing a table frees its slot for the next one.
   - With more tables than slots, the extra ones stay where they are until a slot frees up.
   - Minimized tables don't take a slot; they get one when restored.

## RNG overlay

Optionally, a small box with a random number is drawn on each table. Every table has its
own independent number, and all of them roll at the same time every `intervalSeconds`
(aligned to the clock, so with 60 they change at second :00 of each minute). A table opened
mid-period gets its number straight away.

```powershell
npm run tiler -- watch main --rng   # place tables + RNG
npm run tiler -- rng                # RNG only, no placing
```

Or set `"rng": { "enabled": true }` in `config.json` so `watch` always shows it.

Click the box to roll a new number for that table right away (it then lasts until the next
clock change). The box follows the table when you move it, hides while the table is
minimized and never takes focus from the table. With `"clickToReroll": false` it ignores
clicks and they go through to the table. It is a topmost window, so if
another app covers the table, the box is still drawn on top.

Numbers come from `crypto.randomInt` (uniform, inclusive `min`..`max`).

> A number that lasts a whole minute is shared by every decision you make on that table in
> that minute, so those decisions are not independent. For mixed strategies a shorter
> interval (a few seconds) is usually a better fit.

## Config reference

```jsonc
{
  "pollIntervalMs": 500,            // how often "watch" looks for new tables
  "magnet": true,                   // dropped tables snap to the nearest slot (swap if taken)
  "customSites": [],               // optional, see "Poker rooms" 
  "layouts": {
    "main": { "slots": [{ "x": 0, "y": 0, "width": 960, "height": 540 }] }
  },
  "rng": {                          // whole block optional; missing keys use these defaults
    "enabled": false,               // show the RNG in "watch" without --rng
    "intervalSeconds": 60,
    "min": 0,
    "max": 99,                      // inclusive
    "corner": "top-right",          // top-left | top-right | bottom-left | bottom-right
    "offsetX": 12,                  // px from that corner of the table
    "offsetY": 40,
    "width": 48,
    "height": 30,
    "fontSize": 20,
    "opacity": 230,                 // 0-255
    "clickToReroll": true           // click the box for a new number
  }
}
```

Coordinates are physical pixels in the virtual desktop, so secondary monitors left of or above
the main one have negative `x`/`y`.

## Poker rooms

The rules that recognise each room's table windows live in [`sites.json`](sites.json), which
ships with the tool and updates with it (the launcher runs `git pull`).

| Room       | exe               | Tables are recognised by | Status |
|------------|-------------------|--------------------------|--------|
| PokerStars | `PokerStars.exe`  | class `GLFW30` (lobby is `#32770`) | verified |
| Winamax    | `Winamax.exe`     | class `Chrome_WidgetWin_1`, title not exactly "Winamax" | verified |
| iPoker skins | `PokerClient.exe` | title contains ` \| ` (`name id \| game \| ...`) | **unverified** |
| CoinPoker  | `CoinPoker.exe`   | class `UnityWndClass` (lobby isn't Unity) | **unverified** |
| ACR        | —                 | no reliable public data yet | not supported |
| GGPoker    | —                 | deliberately not supported: GGPoker bans third-party table managers | — |

Unverified rules come from public descriptions of those clients and are marked
`"verified": false`; the launcher flags their tables with `*`. iPoker skins can use their own
executable name, so the iPoker rule may not catch every skin. `test/sites.test.ts` checks the
rules against sample window lists (real ones for the verified rooms).

Window classes and titles can change between client versions. To add a room (GGPoker, iPoker
skins/Optibet, CoinPoker, ACR...), open two or three of its tables plus its lobby and run
`npm run tiler -- list` (or **V** in the launcher menu), then add an entry like this to
`sites.json` (or to `customSites` in your `config.json` to keep it local):

```jsonc
{
  "name": "pokerstars",           // unique; used by --site
  "exe": "PokerStars.exe",        // process name, case-insensitive (required)
  "classPattern": "^GLFW30$",     // regex on the window class (optional)
  "titlePattern": "...",          // regex the title must match (optional)
  "titleExcludePattern": "Lobby", // regex that rejects a window (optional)
  "minWidth": 300,                // ignore smaller windows: popups, dialogs (optional)
  "minHeight": 200
}
```

A window is a table when it matches **all** the rules set for a site. An entry in
`customSites` with the same `name` as a built-in one replaces it.

Older configs had a top-level `"sites"` array; it is now ignored (the built-in list is used)
and dropped the next time a layout is saved.

## Known limitations

- **Elevated clients:** if a poker client runs as administrator, Windows blocks a normal process
  from moving its windows (`FAILED to place` in the output). Run the terminal as administrator
  too, or stop running the client elevated.
- **Fixed aspect ratio:** some clients keep the table aspect ratio and adjust the size you ask
  for. Saving the layout from real tables (step 2) avoids most mismatches.
- **Site rules:** each room has its own list of permitted third-party software. Check it before
  using this tool on a room (including whether overlays on tables are allowed); some rooms are strict.

## Development

```powershell
npm run typecheck
npm test   # pure logic (matching, ordering, slots, magnet, RNG, config validation); runs on any OS
```

`src/win32.ts` holds the Win32 calls (window listing/moving and the overlay windows) (via [koffi](https://koffi.dev)); everything else is
platform-independent.
