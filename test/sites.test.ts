/**
 * Built-in site rules against window lists. PokerStars and Winamax rows are copied
 * from real `list` output on the user's machine; iPoker and CoinPoker rows are
 * built from public descriptions of those clients (their rules are unverified).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadBuiltInSites } from '../src/config.ts';
import { findTables, type WindowInfo } from '../src/tables.ts';

let nextId = 1n;
function win(exe: string, className: string, title: string, width: number, height: number, minimized = false): WindowInfo {
  return { id: nextId++, exe, className, title, rect: { x: 0, y: 0, width, height }, minimized };
}

const sites = loadBuiltInSites();
const detect = (windows: WindowInfo[]) => findTables(windows, sites).map((t) => [t.site, t.title]);

describe('built-in site rules', () => {
  it('PokerStars: GLFW30 tables, not the lobby or PokerTracker', () => {
    const windows = [
      win('PokerStars.exe', 'GLFW30', "Reseda - No Limit Hold'em €0.50/€1 EUR", 969, 696),
      win('PokerStars.exe', 'GLFW30', "Spades - No Limit Hold'em €0.25/€0.50 EUR - 1 on 1", 969, 696),
      win('PokerStars.exe', 'GLFW30', "Atria - No Limit Hold'em €0.10/€0.25 EUR", 634, 465),
      win('PokerStars.exe', '#32770', 'PokerStars Lobby - Last Login: 2026/12/06 18:14:09 CET', 160, 28, true),
      win('PokerStars.exe', '#32770', 'PokerStars Lobby - Last Login: 2026/12/06 18:14:09 CET', 1200, 800),
      win('PokerTracker4.exe', '#32770', 'Database Management', 800, 325),
      win('PokerTracker4.exe', 'wxWindowNR', 'PokerTracker v4.20 - Database: 2026.12.06', 1376, 744),
    ];
    assert.deepEqual(detect(windows), [
      ['pokerstars', "Reseda - No Limit Hold'em €0.50/€1 EUR"],
      ['pokerstars', "Spades - No Limit Hold'em €0.25/€0.50 EUR - 1 on 1"],
      ['pokerstars', "Atria - No Limit Hold'em €0.10/€0.25 EUR"],
    ]);
  });

  it('Winamax: table windows, not the lobby nor other Chromium apps', () => {
    const windows = [
      win('Winamax.exe', 'Chrome_WidgetWin_1', 'Winamax Holdem NL2 SH Real 41', 566, 454),
      win('Winamax.exe', 'Chrome_WidgetWin_1', 'Winamax Holdem NL2 SH Real 60', 577, 462),
      win('Winamax.exe', 'Chrome_WidgetWin_1', 'Winamax', 160, 28, true),
      win('Winamax.exe', 'Chrome_WidgetWin_1', 'Winamax', 1300, 800),
      win('brave.exe', 'Chrome_WidgetWin_1', 'Script para ordenar mesas de poker - Claude - Brave', 974, 1031),
    ];
    assert.deepEqual(detect(windows).map(([site]) => site), ['winamax', 'winamax']);
  });

  it('iPoker (unverified): "name id | game | ..." titles, not the lobby', () => {
    const windows = [
      win('PokerClient.exe', 'Qt693QWindowIcon', "Bray 1234567 | No Limit Hold'em | €0.01/€0.02", 800, 600),
      win('PokerClient.exe', 'Qt693QWindowIcon', 'HC Online', 1200, 800),
      win('PokerClient.exe', 'Qt693QWindowIcon', 'Hand history', 700, 500),
    ];
    assert.deepEqual(detect(windows).map(([site]) => site), ['ipoker']);
  });

  it('CoinPoker (unverified): Unity table windows only', () => {
    const windows = [
      win('CoinPoker.exe', 'UnityWndClass', "NL Hold'em 0.02/0.05", 900, 650),
      win('CoinPoker.exe', 'Chrome_WidgetWin_1', 'CoinPoker', 1200, 800),
    ];
    assert.deepEqual(detect(windows).map(([site]) => site), ['coinpoker']);
  });

  it('only PokerStars and Winamax are marked verified', () => {
    const verified = sites.filter((s) => s.verified).map((s) => s.name).sort();
    assert.deepEqual(verified, ['pokerstars', 'winamax']);
  });

  it('GGPoker is deliberately not supported (third-party tool ban)', () => {
    assert.equal(sites.some((s) => /^gg/i.test(s.name) || /^ggnet/i.test(s.exe)), false);
  });
});
