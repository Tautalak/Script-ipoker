import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { acquireLock, AlreadyRunningError } from '../src/lock.ts';

const lockPath = () => join(mkdtempSync(join(tmpdir(), 'tiler-lock-')), 'tiler.lock');

describe('acquireLock', () => {
  it('creates the lock with our PID and removes it on release', () => {
    const path = lockPath();
    const release = acquireLock(path);
    assert.equal(readFileSync(path, 'utf8'), String(process.pid));
    release();
    assert.equal(existsSync(path), false);
  });

  it('refuses when another live process holds the lock', () => {
    const path = lockPath();
    writeFileSync(path, String(process.ppid)); // parent process: alive while the test runs
    assert.throws(() => acquireLock(path), AlreadyRunningError);
  });

  it('takes over a stale lock from a dead process', () => {
    const path = lockPath();
    writeFileSync(path, '2147483646');
    const release = acquireLock(path);
    assert.equal(readFileSync(path, 'utf8'), String(process.pid));
    release();
  });

  it('takes over a corrupt lock file', () => {
    const path = lockPath();
    writeFileSync(path, 'garbage');
    acquireLock(path)();
  });
});
