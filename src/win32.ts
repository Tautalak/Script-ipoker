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

const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
const SWP_NOSIZE = 0x0001;
const VK_LBUTTON = 0x01;
const VK_RBUTTON = 0x02;

/** True while a mouse button is held, e.g. during a drag or resize of any window. */
export function isMouseButtonDown(): boolean {
  return (GetAsyncKeyState(VK_LBUTTON) & 0x8000) !== 0 || (GetAsyncKeyState(VK_RBUTTON) & 0x8000) !== 0;
}

/** Moves a window keeping its current size. */
export function moveWindowTo(id: bigint, x: number, y: number): boolean {
  return SetWindowPos(id, 0, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE) !== 0;
}

export function moveWindow(id: bigint, rect: Rect): boolean {
  return SetWindowPos(id, 0, rect.x, rect.y, rect.width, rect.height, SWP_NOZORDER | SWP_NOACTIVATE) !== 0;
}

export interface WindowState {
  exists: boolean;
  visible: boolean;
  minimized: boolean;
  rect: Rect;
}

const IsWindow = user32.func('int __stdcall IsWindow(intptr_t hWnd)');

/** Cheap per-window lookup, used to keep overlays glued to their table. */
export function getWindowState(id: bigint): WindowState {
  const r = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!IsWindow(id) || !GetWindowRect(id, r)) {
    return { exists: false, visible: false, minimized: false, rect: { x: 0, y: 0, width: 0, height: 0 } };
  }
  return {
    exists: true,
    visible: IsWindowVisible(id) !== 0,
    minimized: IsIconic(id) !== 0,
    rect: { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top },
  };
}

// ---------------------------------------------------------------------------
// Overlay windows: small topmost, click-through, semi-transparent popups that
// paint a line of text. They live in this process, so the message pump must run.
// ---------------------------------------------------------------------------

const gdi32 = koffi.load('gdi32.dll');

const WndProc = koffi.proto(
  'intptr_t __stdcall WndProc(intptr_t hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)',
);
koffi.struct('WNDCLASSEXW', {
  cbSize: 'uint32_t',
  style: 'uint32_t',
  lpfnWndProc: 'WndProc *',
  cbClsExtra: 'int',
  cbWndExtra: 'int',
  hInstance: 'intptr_t',
  hIcon: 'intptr_t',
  hCursor: 'intptr_t',
  hbrBackground: 'intptr_t',
  lpszMenuName: 'str16',
  lpszClassName: 'str16',
  hIconSm: 'intptr_t',
});
koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
koffi.struct('MSG', {
  hwnd: 'intptr_t',
  message: 'uint32_t',
  wParam: 'uintptr_t',
  lParam: 'intptr_t',
  time: 'uint32_t',
  pt: 'POINT',
  lPrivate: 'uint32_t',
});
koffi.struct('PAINTSTRUCT', {
  hdc: 'intptr_t',
  fErase: 'int',
  rcPaint: 'RECT',
  fRestore: 'int',
  fIncUpdate: 'int',
  rgbReserved: koffi.array('uint8_t', 32),
});

const GetModuleHandleW = kernel32.func('intptr_t __stdcall GetModuleHandleW(str16 lpModuleName)');
const RegisterClassExW = user32.func('uint16_t __stdcall RegisterClassExW(const WNDCLASSEXW *lpwcx)');
const CreateWindowExW = user32.func(
  'intptr_t __stdcall CreateWindowExW(uint32_t dwExStyle, str16 lpClassName, str16 lpWindowName, uint32_t dwStyle, int X, int Y, int nWidth, int nHeight, intptr_t hWndParent, intptr_t hMenu, intptr_t hInstance, intptr_t lpParam)',
);
const DestroyWindow = user32.func('int __stdcall DestroyWindow(intptr_t hWnd)');
const ShowWindow = user32.func('int __stdcall ShowWindow(intptr_t hWnd, int nCmdShow)');
const DefWindowProcW = user32.func(
  'intptr_t __stdcall DefWindowProcW(intptr_t hWnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam)',
);
const PeekMessageW = user32.func(
  'int __stdcall PeekMessageW(_Out_ MSG *lpMsg, intptr_t hWnd, uint32_t wMsgFilterMin, uint32_t wMsgFilterMax, uint32_t wRemoveMsg)',
);
const TranslateMessage = user32.func('int __stdcall TranslateMessage(const MSG *lpMsg)');
const DispatchMessageW = user32.func('intptr_t __stdcall DispatchMessageW(const MSG *lpMsg)');
const InvalidateRect = user32.func('int __stdcall InvalidateRect(intptr_t hWnd, const RECT *lpRect, int bErase)');
const BeginPaint = user32.func('intptr_t __stdcall BeginPaint(intptr_t hWnd, _Out_ PAINTSTRUCT *lpPaint)');
const EndPaint = user32.func('int __stdcall EndPaint(intptr_t hWnd, const PAINTSTRUCT *lpPaint)');
const GetClientRect = user32.func('int __stdcall GetClientRect(intptr_t hWnd, _Out_ RECT *lpRect)');
const FillRect = user32.func('int __stdcall FillRect(intptr_t hDC, const RECT *lprc, intptr_t hbr)');
const DrawTextW = user32.func(
  'int __stdcall DrawTextW(intptr_t hdc, str16 lpchText, int cchText, RECT *lprc, uint32_t format)',
);
const LoadCursorW = user32.func('intptr_t __stdcall LoadCursorW(intptr_t hInstance, intptr_t lpCursorName)');
const SetLayeredWindowAttributes = user32.func(
  'int __stdcall SetLayeredWindowAttributes(intptr_t hwnd, uint32_t crKey, uint8_t bAlpha, uint32_t dwFlags)',
);
const CreateSolidBrush = gdi32.func('intptr_t __stdcall CreateSolidBrush(uint32_t color)');
const CreateFontW = gdi32.func(
  'intptr_t __stdcall CreateFontW(int cHeight, int cWidth, int cEscapement, int cOrientation, int cWeight, uint32_t bItalic, uint32_t bUnderline, uint32_t bStrikeOut, uint32_t iCharSet, uint32_t iOutPrecision, uint32_t iClipPrecision, uint32_t iQuality, uint32_t iPitchAndFamily, str16 pszFaceName)',
);
const SelectObject = gdi32.func('intptr_t __stdcall SelectObject(intptr_t hdc, intptr_t h)');
const SetTextColor = gdi32.func('uint32_t __stdcall SetTextColor(intptr_t hdc, uint32_t color)');
const SetBkMode = gdi32.func('int __stdcall SetBkMode(intptr_t hdc, int mode)');

const WM_PAINT = 0x000f;
const WM_ERASEBKGND = 0x0014;
const WM_MOUSEACTIVATE = 0x0021;
const WM_LBUTTONDOWN = 0x0201;
const MA_NOACTIVATE = 3;
const IDC_HAND = 32649;
const PM_REMOVE = 0x0001;
const WS_POPUP = 0x80000000;
const WS_EX_TOPMOST = 0x00000008;
const WS_EX_TRANSPARENT = 0x00000020;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_LAYERED = 0x00080000;
const WS_EX_NOACTIVATE = 0x08000000;
const LWA_ALPHA = 0x2;
const HWND_TOPMOST = -1;
const SWP_SHOWWINDOW = 0x0040;
const SW_HIDE = 0;
const TRANSPARENT_BK = 1;
const DT_CENTER = 0x1;
const DT_VCENTER = 0x4;
const DT_SINGLELINE = 0x20;
const FW_BOLD = 700;
const CLEARTYPE_QUALITY = 5;
const BG_COLOR = 0x202020; // COLORREF is 0x00BBGGRR
const TEXT_COLOR = 0xffffff;
const OVERLAY_CLASS = 'PokerTableTilerOverlay';

interface OverlayEntry {
  text: string;
  rect?: Rect;
  visible: boolean;
}

const overlays = new Map<bigint, OverlayEntry>();
let overlayStyle: { opacity: number; clickable: boolean } | undefined;
let onOverlayClick: ((overlayId: bigint) => void) | undefined;
let font = 0;
let bgBrush = 0;
let hInstance = 0;

function paint(hwnd: number | bigint): void {
  const ps = {};
  const hdc = BeginPaint(hwnd, ps);
  try {
    const rc = { left: 0, top: 0, right: 0, bottom: 0 };
    GetClientRect(hwnd, rc);
    FillRect(hdc, rc, bgBrush);
    SelectObject(hdc, font);
    SetBkMode(hdc, TRANSPARENT_BK);
    SetTextColor(hdc, TEXT_COLOR);
    DrawTextW(hdc, overlays.get(BigInt(hwnd))?.text ?? '', -1, rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
  } finally {
    EndPaint(hwnd, ps);
  }
}

// Registered once and kept alive for the whole process.
const wndProcPtr = koffi.register(
  (hwnd: number | bigint, msg: number, wParam: number | bigint, lParam: number | bigint): number | bigint => {
    try {
      if (msg === WM_PAINT) {
        paint(hwnd);
        return 0;
      }
      if (msg === WM_ERASEBKGND) return 1; // WM_PAINT fills the background; avoids flicker
      if (msg === WM_MOUSEACTIVATE) return MA_NOACTIVATE; // clicking must not steal focus from the table
      if (msg === WM_LBUTTONDOWN) {
        onOverlayClick?.(BigInt(hwnd));
        return 0;
      }
    } catch (err) {
      console.error(`Overlay paint failed: ${(err as Error).message}`);
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
  },
  koffi.pointer(WndProc),
);

/**
 * `clickable`: overlays receive left clicks (reported to `onClick`) instead of
 * letting them through to the window below.
 */
export function initOverlays(
  style: { fontSize: number; opacity: number; clickable: boolean },
  onClick?: (overlayId: bigint) => void,
): void {
  if (overlayStyle) return;
  hInstance = GetModuleHandleW(null);
  const atom = RegisterClassExW({
    cbSize: koffi.sizeof('WNDCLASSEXW'),
    style: 0,
    lpfnWndProc: wndProcPtr,
    cbClsExtra: 0,
    cbWndExtra: 0,
    hInstance,
    hIcon: 0,
    hCursor: style.clickable ? LoadCursorW(0, IDC_HAND) : 0,
    hbrBackground: 0,
    lpszMenuName: null,
    lpszClassName: OVERLAY_CLASS,
    hIconSm: 0,
  });
  if (!atom) throw new Error('RegisterClassExW failed for the overlay window class');
  font = CreateFontW(-style.fontSize, 0, 0, 0, FW_BOLD, 0, 0, 0, 1, 0, 0, CLEARTYPE_QUALITY, 0, 'Segoe UI');
  bgBrush = CreateSolidBrush(BG_COLOR);
  overlayStyle = { opacity: style.opacity, clickable: style.clickable };
  onOverlayClick = onClick;
}

export function createOverlay(): bigint {
  if (!overlayStyle) throw new Error('initOverlays() must be called first');
  const hwnd = CreateWindowExW(
    WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE |
      (overlayStyle.clickable ? 0 : WS_EX_TRANSPARENT),
    OVERLAY_CLASS,
    'RNG',
    WS_POPUP,
    0, 0, 1, 1,
    0, 0, hInstance, 0,
  );
  if (!hwnd) throw new Error('CreateWindowExW failed for an overlay');
  const id = BigInt(hwnd);
  SetLayeredWindowAttributes(id, 0, overlayStyle.opacity, LWA_ALPHA);
  overlays.set(id, { text: '', visible: false });
  return id;
}

/** Moves, shows/hides and repaints an overlay; skips Win32 calls when nothing changed. */
export function updateOverlay(id: bigint, rect: Rect, text: string, visible: boolean): void {
  const entry = overlays.get(id);
  if (!entry) return;

  if (!visible) {
    if (entry.visible) ShowWindow(id, SW_HIDE);
    entry.visible = false;
    return;
  }

  const moved = !entry.rect || entry.rect.x !== rect.x || entry.rect.y !== rect.y ||
    entry.rect.width !== rect.width || entry.rect.height !== rect.height;
  if (moved || !entry.visible) {
    SetWindowPos(id, HWND_TOPMOST, rect.x, rect.y, rect.width, rect.height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    entry.rect = rect;
    entry.visible = true;
  }
  if (entry.text !== text) {
    entry.text = text;
    InvalidateRect(id, null, 0);
  }
}

export function destroyOverlay(id: bigint): void {
  if (!overlays.delete(id)) return;
  DestroyWindow(id);
}

/** Handles pending window messages (paint...). Call it often while overlays exist. */
export function pumpMessages(): void {
  const msg = {};
  while (PeekMessageW(msg, 0, 0, 0, PM_REMOVE)) {
    TranslateMessage(msg);
    DispatchMessageW(msg);
  }
}
