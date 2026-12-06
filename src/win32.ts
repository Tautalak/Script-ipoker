/**
 * Minimal Win32 bindings through koffi (FFI, prebuilt binaries, no compiler needed).
 * Window handles are passed as intptr_t and exposed as bigint ids.
 */
import koffi from 'koffi';
import { basename } from 'node:path';
import type { Rect } from './config.ts';
import type { WindowInfo } from './tables.ts';

if (process.platform !== 'win32') {
  throw new Error('This tool only runs on Windows');
}

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');

koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
const EnumWindowsProc = koffi.proto('int __stdcall EnumWindowsProc(intptr_t hwnd, intptr_t lParam)');

const EnumWindows = user32.func('int __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr_t lParam)');
const IsWindowVisible = user32.func('int __stdcall IsWindowVisible(intptr_t hWnd)');
const IsIconic = user32.func('int __stdcall IsIconic(intptr_t hWnd)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr_t hWnd, uint16_t *lpString, int nMaxCount)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t hWnd, uint16_t *lpClassName, int nMaxCount)');
const GetWindowRect = user32.func('int __stdcall GetWindowRect(intptr_t hWnd, _Out_ RECT *lpRect)');
const GetWindowThreadProcessId = user32.func(
  'uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *lpdwProcessId)',
);
const SetWindowPos = user32.func(
  'int __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)',
);
const SetProcessDpiAwarenessContext = user32.func('int __stdcall SetProcessDpiAwarenessContext(intptr_t value)');

const OpenProcess = kernel32.func('intptr_t __stdcall OpenProcess(uint32_t dwDesiredAccess, int bInheritHandle, uint32_t dwProcessId)');
const QueryFullProcessImageNameW = kernel32.func(
  'int __stdcall QueryFullProcessImageNameW(intptr_t hProcess, uint32_t dwFlags, uint16_t *lpExeName, _Inout_ uint32_t *lpdwSize)',
);
const CloseHandle = kernel32.func('int __stdcall CloseHandle(intptr_t hObject)');

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4;
const TEXT_BUFFER_CHARS = 512;

/**
 * Work in physical pixels so coordinates are consistent across monitors with
 * different scaling. Must run before any other call that reads coordinates.
 */
export function enableDpiAwareness(): void {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
}

const exeCache = new Map<number, string>();

function getExeName(pid: number): string {
  const cached = exeCache.get(pid);
  if (cached !== undefined) return cached;

  let exe = '';
  const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (handle) {
    try {
      const buf = Buffer.alloc(1024 * 2);
      const size = [1024];
      if (QueryFullProcessImageNameW(handle, 0, buf, size)) {
        exe = basename(buf.toString('utf16le', 0, (size[0] ?? 0) * 2));
      }
    } finally {
      CloseHandle(handle);
    }
  }
  // PIDs get reused, so only cache successful lookups and keep the cache small.
  if (exe) {
    if (exeCache.size > 500) exeCache.clear();
    exeCache.set(pid, exe);
  }
  return exe;
}

function readText(fn: (hwnd: bigint, buf: Buffer, max: number) => number, hwnd: bigint): string {
  const buf = Buffer.alloc(TEXT_BUFFER_CHARS * 2);
  const len = fn(hwnd, buf, TEXT_BUFFER_CHARS);
  return buf.toString('utf16le', 0, len * 2);
}

/** Visible, titled top-level windows. */
export function listWindows(): WindowInfo[] {
  const handles: bigint[] = [];
  EnumWindows((hwnd: number | bigint) => {
    handles.push(BigInt(hwnd));
    return 1;
  }, 0);

  const windows: WindowInfo[] = [];
  for (const hwnd of handles) {
    if (!IsWindowVisible(hwnd)) continue;
    const title = readText(GetWindowTextW, hwnd);
    if (!title) continue;

    const r = { left: 0, top: 0, right: 0, bottom: 0 };
    if (!GetWindowRect(hwnd, r)) continue;

    const pid = [0];
    GetWindowThreadProcessId(hwnd, pid);

    windows.push({
      id: hwnd,
      exe: getExeName(pid[0] ?? 0),
      className: readText(GetClassNameW, hwnd),
      title,
      rect: { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top },
      minimized: IsIconic(hwnd) !== 0,
    });
  }
  return windows;
}

export function moveWindow(id: bigint, rect: Rect): boolean {
  return SetWindowPos(id, 0, rect.x, rect.y, rect.width, rect.height, SWP_NOZORDER | SWP_NOACTIVATE) !== 0;
}
