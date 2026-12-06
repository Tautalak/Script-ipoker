import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';

export class AlreadyRunningError extends Error {
  readonly pid: number;

  constructor(pid: number, path: string) {
    super(
      `Another instance is already running (PID ${pid}). Close it first. ` +
        `If none is open, delete "${path}" and try again.`,
    );
    this.pid = pid;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only checks that the process exists
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Single-instance lock: a file holding our PID. A lock left behind by a process
 * that no longer exists (window closed, crash) is taken over. Returns a function
 * that releases the lock; it is also released on normal exit.
 */
export function acquireLock(path: string): () => void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      const release = (): void => {
        process.off('exit', release);
        try {
          if (readFileSync(path, 'utf8').trim() === String(process.pid)) unlinkSync(path);
        } catch {
          // already gone
        }
      };
      process.on('exit', release);
      return release;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }

    let owner = Number.NaN;
    try {
      owner = Number.parseInt(readFileSync(path, 'utf8'), 10);
    } catch {
      // vanished between open and read: retry
    }
    if (Number.isInteger(owner) && owner !== process.pid && isAlive(owner)) {
      throw new AlreadyRunningError(owner, path);
    }
    try {
      unlinkSync(path); // stale lock
    } catch {
      // someone else removed it: retry
    }
  }
  throw new Error(`Could not acquire lock "${path}"`);
}
