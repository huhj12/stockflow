import { afterEach, describe, expect, it } from 'vitest';
import {
  mkdtemp,
  writeFile,
  readFile,
  readdir,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectBackupStatus } from './check-backup-status.mjs';
const now = Date.parse('2026-12-14T00:00:00Z'),
  owned = [];
async function directory() {
  const d = await mkdtemp(path.join(tmpdir(), 'stockflow-backup-status-'));
  owned.push(d);
  return d;
}
afterEach(async () => {
  for (const d of owned.splice(0)) {
    if (
      !path
        .resolve(d)
        .startsWith(
          path.resolve(tmpdir()) + path.sep + 'stockflow-backup-status-',
        )
    )
      throw Error('Unsafe fixture cleanup');
    await rm(d, { recursive: true, force: true });
  }
});
async function bundle(dir, date = '2026-12-13T23:00:00.000Z') {
  const stamp = new Date(date)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('.000', '');
  const base = 'stockflow-archive-' + stamp + '-fixture';
  const files = {
    [base + '.dump']: 'fixture-dump',
    [base + '.manifest.jsonl']: '{"fixture":true}\n',
  };
  for (const [name, text] of Object.entries(files))
    await writeFile(path.join(dir, name), text);
  await writeFile(
    path.join(dir, base + '.sha256'),
    Object.entries(files)
      .map(
        ([name, text]) =>
          createHash('sha256').update(text).digest('hex') + '  ' + name,
      )
      .join('\n') + '\n',
  );
  return base;
}
describe('read-only backup status', () => {
  it('checks both checksums and leaves all fixture files intact', async () => {
    const d = await directory();
    await bundle(d);
    const names = await readdir(d),
      before = await Promise.all(names.map((n) => readFile(path.join(d, n))));
    expect(await inspectBackupStatus(d, { now })).toMatchObject({
      status: 'fresh',
      checksumVerified: true,
      ageSeconds: 3600,
      maxAgeHours: 36,
    });
    expect(await readdir(d)).toEqual(names);
    expect(
      await Promise.all(names.map((n) => readFile(path.join(d, n)))),
    ).toEqual(before);
  });
  it('reports stale verified data without creating a replacement', async () => {
    const d = await directory();
    await bundle(d, '2026-12-11T11:00:00Z');
    expect(await inspectBackupStatus(d, { now })).toMatchObject({
      status: 'stale',
      checksumVerified: true,
      ageSeconds: 219600,
    });
    expect((await readdir(d)).length).toBe(3);
  });
  it('uses bundle time rather than file mtime', async () => {
    const d = await directory();
    await bundle(d, '2026-12-11T11:00:00Z');
    expect((await inspectBackupStatus(d, { now })).status).toBe('stale');
  });
  it('distinguishes no completed bundle from inaccessible files', async () => {
    const d = await directory();
    await writeFile(path.join(d, 'unfinished.dump'), 'pending');
    expect((await inspectBackupStatus(d, { now })).status).toBe('missing');
    expect(
      (await inspectBackupStatus(path.join(d, 'absent'), { now })).status,
    ).toBe('unavailable');
  });
  it('does not fall back to an older valid backup when the newest is corrupt', async () => {
    const d = await directory();
    await bundle(d, '2026-12-13T22:00:00Z');
    const latest = await bundle(d);
    await writeFile(path.join(d, latest + '.dump'), 'corrupt');
    expect(await inspectBackupStatus(d, { now })).toMatchObject({
      status: 'invalid',
      reason: 'checksum-mismatch',
      checksumVerified: false,
    });
  });
  it('validates the manifest as well as the dump', async () => {
    const d = await directory();
    const b = await bundle(d);
    await writeFile(path.join(d, b + '.manifest.jsonl'), 'corrupt');
    expect((await inspectBackupStatus(d, { now })).reason).toBe(
      'checksum-mismatch',
    );
  });
  it('rejects missing and empty files', async () => {
    const d = await directory();
    const b = await bundle(d);
    await rm(path.join(d, b + '.dump'));
    expect((await inspectBackupStatus(d, { now })).status).toBe('unavailable');
    await writeFile(path.join(d, b + '.dump'), '');
    expect((await inspectBackupStatus(d, { now })).reason).toBe(
      'invalid-bundle-file',
    );
  });
  it('refuses checksum references outside the two expected bundle files', async () => {
    const d = await directory();
    const b = await bundle(d);
    await writeFile(
      path.join(d, b + '.sha256'),
      'a'.repeat(64) +
        '  ../outside-secret\n' +
        'b'.repeat(64) +
        '  ' +
        b +
        '.dump\n',
    );
    const r = await inspectBackupStatus(d, { now });
    expect(r.reason).toBe('invalid-checksum-marker');
    expect(JSON.stringify(r)).not.toContain('outside-secret');
  });
  it('rejects future dates and malformed names', async () => {
    const d = await directory();
    await bundle(d, '2026-12-15T00:00:00Z');
    expect((await inspectBackupStatus(d, { now })).reason).toBe(
      'future-backup-time',
    );
    await writeFile(path.join(d, 'stockflow-archive-bad.sha256'), 'bad');
    expect((await inspectBackupStatus(d, { now })).reason).toBe(
      'malformed-marker-name',
    );
  });
  it('rejects impossible calendar dates', async () => {
    const d = await directory();
    await writeFile(
      path.join(d, 'stockflow-archive-20260230T000000Z-fixture.sha256'),
      'bad',
    );
    expect((await inspectBackupStatus(d, { now })).reason).toBe(
      'invalid-backup-time',
    );
  });
  it('validates the age threshold without reflecting invalid values', async () => {
    const d = await directory();
    expect(
      await inspectBackupStatus(d, { now, maxAgeHours: 'SECRET' }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'invalid-options',
      maxAgeHours: null,
    });
    await bundle(d);
    expect((await inspectBackupStatus(d, { now, maxAgeHours: 1 })).status).toBe(
      'fresh',
    );
    expect(
      (await inspectBackupStatus(d, { now: now + 1, maxAgeHours: 1 })).status,
    ).toBe('stale');
  });
  it.skipIf(process.platform === 'win32')(
    'rejects a symlink instead of following it',
    async () => {
      const d = await directory();
      const b = await bundle(d);
      await rm(path.join(d, b + '.dump'));
      await symlink(
        path.join(d, b + '.manifest.jsonl'),
        path.join(d, b + '.dump'),
      );
      expect((await inspectBackupStatus(d, { now })).reason).toBe(
        'invalid-bundle-file',
      );
    },
  );
  it('returns CLI health exit codes and sanitizes unknown options', async () => {
    const d = await directory();
    const script = fileURLToPath(
      new URL('./check-backup-status.mjs', import.meta.url),
    );
    let r = spawnSync(process.execPath, [script, '--directory=' + d], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout).status).toBe('missing');
    await bundle(
      d,
      new Date(Date.now() - 3600000)
        .toISOString()
        .replace(/\.\d{3}Z$/, '.000Z'),
    );
    r = spawnSync(process.execPath, [script, '--directory=' + d], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    r = spawnSync(process.execPath, [script, '--unknown=SECRET'], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain('SECRET');
  });
});
