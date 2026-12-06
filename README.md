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

## Workflow

1. **Identify your tables.** Open a couple of tables and run:

   ```powershell
   npm run tiler -- list
   ```

   It prints every visible window with its `exe`, `class`, size and title. Use that to add one
   entry per poker client to `sites` in `config.json` (see below). Check with
   `npm run tiler -- list --tables` that only real tables show up (no lobby, cashier or popups).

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
   npm run tiler -- watch main            # keeps running; Ctrl+C to stop
   npm run tiler -- apply main            # one-shot: tidy the tables open right now
   npm run tiler -- watch main --site gg  # only one client
   ```

   `watch` behaviour:
   - A new table takes the lowest free slot and is moved once. If you then move it yourself,
     it is left alone.
   - Closing a table frees its slot for the next one.
   - With more tables than slots, the extra ones stay where they are until a slot frees up.
   - Minimized tables don't take a slot; they get one when restored.

## Config reference

```jsonc
{
  "pollIntervalMs": 500,            // how often "watch" looks for new tables
  "sites": [
    {
      "name": "pokerstars",         // any unique name, used by --site
      "exe": "PokerStars.exe",      // process name, case-insensitive (required)
      "classPattern": "^PokerStarsTableFrameClass$", // regex on window class (optional)
      "titlePattern": "...",        // regex the title must match (optional)
      "titleExcludePattern": "Lobby", // regex that rejects a window (optional)
      "minWidth": 300,              // ignore smaller windows (optional)
      "minHeight": 200
    }
  ],
  "layouts": {
    "main": { "slots": [{ "x": 0, "y": 0, "width": 960, "height": 540 }] }
  }
}
```

A window is a table when it matches **all** the rules that are set for a site.
Coordinates are physical pixels in the virtual desktop, so secondary monitors left of or above
the main one have negative `x`/`y`.

### Clients to configure

Window class names and titles change between client versions, so the matchers must be taken
from `list` on your own machine. The PokerStars entry in `config.example.json` is a starting
point and also needs checking.

| Client     | What to look for in `list` |
|------------|----------------------------|
| PokerStars | `exe`, table `class`; exclude the lobby by title |
| GGPoker    | `exe`; tables vs lobby usually differ by title or size |
| Winamax    | same approach |
| iPoker skins / Optibet | each skin has its own `exe`: one site entry per skin |
| CoinPoker  | same approach |
| ACR        | same approach |

When the lobby and the tables share `exe` and `class`, use `titleExcludePattern` and/or
`minWidth`/`minHeight` to keep only the tables.

## Known limitations

- **Elevated clients:** if a poker client runs as administrator, Windows blocks a normal process
  from moving its windows (`FAILED to place` in the output). Run the terminal as administrator
  too, or stop running the client elevated.
- **Fixed aspect ratio:** some clients keep the table aspect ratio and adjust the size you ask
  for. Saving the layout from real tables (step 2) avoids most mismatches.
- **Site rules:** each room has its own list of permitted third-party software. Check it before
  using this tool on a room; some rooms are strict.

## Development

```powershell
npm run typecheck
npm test   # pure logic (matching, ordering, slot assignment, config validation); runs on any OS
```

`src/win32.ts` holds the Win32 calls (via [koffi](https://koffi.dev)); everything else is
platform-independent.
