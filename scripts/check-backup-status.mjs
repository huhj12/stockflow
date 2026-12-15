// Read-only local audit. Never creates a backup, restores a DB, or changes scheduling.
import { lstat, readdir, readFile, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const markerPattern = /^stockflow-archive-(\d{8}T\d{6}Z)-[a-zA-Z0-9]+\.sha256$/;
export async function inspectBackupStatus(
  directory,
  { now = Date.now(), maxAgeHours = 36 } = {},
) {
  const result = {
    status: 'unavailable',
    reason: null,
    checkedAt: null,
    backupTimestamp: null,
    ageSeconds: null,
    maxAgeHours:
      Number.isInteger(maxAgeHours) && maxAgeHours >= 1 && maxAgeHours <= 168
        ? maxAgeHours
        : null,
    checksumVerified: false,
  };
  if (
    typeof directory !== 'string' ||
    !path.isAbsolute(directory) ||
    !Number.isFinite(now) ||
    !Number.isFinite(new Date(now).getTime()) ||
    !Number.isInteger(maxAgeHours) ||
    maxAgeHours < 1 ||
    maxAgeHours > 168
  )
    return { ...result, reason: 'invalid-options' };
  result.checkedAt = new Date(now).toISOString();
  try {
    const folder = await lstat(directory);
    if (folder.isSymbolicLink() || !folder.isDirectory())
      return { ...result, status: 'invalid', reason: 'invalid-directory' };
    const entries = await readdir(directory);
    if (entries.length > 10000)
      return { ...result, status: 'invalid', reason: 'too-many-entries' };
    const markers = entries.filter(
      (v) => v.startsWith('stockflow-archive-') && v.endsWith('.sha256'),
    );
    if (!markers.length)
      return { ...result, status: 'missing', reason: 'no-completed-bundle' };
    if (markers.some((v) => v.length > 200 || !markerPattern.test(v)))
      return { ...result, status: 'invalid', reason: 'malformed-marker-name' };
    const latest = markers.sort().at(-1),
      stamp = latest.match(markerPattern)[1];
    const iso =
      stamp.slice(0, 4) +
      '-' +
      stamp.slice(4, 6) +
      '-' +
      stamp.slice(6, 8) +
      'T' +
      stamp.slice(9, 11) +
      ':' +
      stamp.slice(11, 13) +
      ':' +
      stamp.slice(13, 15) +
      '.000Z';
    const timestamp = Date.parse(iso);
    if (
      !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString() !== iso
    )
      return { ...result, status: 'invalid', reason: 'invalid-backup-time' };
    result.backupTimestamp = iso;
    result.ageSeconds = Math.floor((now - timestamp) / 1000);
    if (timestamp > now)
      return { ...result, status: 'invalid', reason: 'future-backup-time' };
    const base = latest.slice(0, -7),
      expected = new Set([base + '.dump', base + '.manifest.jsonl']);
    const markerPath = path.join(directory, latest),
      markerStat = await lstat(markerPath);
    if (
      !markerStat.isFile() ||
      markerStat.isSymbolicLink() ||
      markerStat.size > 8192
    )
      return {
        ...result,
        status: 'invalid',
        reason: 'invalid-checksum-marker',
      };
    const text = await readFile(markerPath, 'utf8'),
      lines = text.trim().split(/\r?\n/);
    if (lines.length !== 2)
      return {
        ...result,
        status: 'invalid',
        reason: 'invalid-checksum-marker',
      };
    const checks = [];
    for (const line of lines) {
      const match = line.match(/^([a-f0-9]{64}) [ *](.+)$/);
      if (!match || !expected.delete(match[2]))
        return {
          ...result,
          status: 'invalid',
          reason: 'invalid-checksum-marker',
        };
      checks.push({ digest: match[1], name: match[2] });
    }
    if (expected.size)
      return {
        ...result,
        status: 'invalid',
        reason: 'invalid-checksum-marker',
      };
    for (const item of checks) {
      const file = path.join(directory, item.name),
        before = await lstat(file);
      if (!before.isFile() || before.isSymbolicLink() || before.size === 0)
        return { ...result, status: 'invalid', reason: 'invalid-bundle-file' };
      const handle = await open(
        file,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      try {
        const start = await handle.stat();
        if (start.ino !== before.ino || start.dev !== before.dev)
          return {
            ...result,
            status: 'invalid',
            reason: 'bundle-changed-during-check',
          };
        const digest = createHash('sha256');
        for await (const chunk of handle.createReadStream({ autoClose: false }))
          digest.update(chunk);
        const end = await handle.stat(),
          current = await lstat(file);
        if (
          end.size !== start.size ||
          end.mtimeMs !== start.mtimeMs ||
          current.ino !== start.ino ||
          current.dev !== start.dev ||
          current.isSymbolicLink()
        )
          return {
            ...result,
            status: 'invalid',
            reason: 'bundle-changed-during-check',
          };
        if (digest.digest('hex') !== item.digest)
          return { ...result, status: 'invalid', reason: 'checksum-mismatch' };
      } finally {
        await handle.close();
      }
    }
    const after = await lstat(markerPath);
    if (
      after.ino !== markerStat.ino ||
      after.dev !== markerStat.dev ||
      after.mtimeMs !== markerStat.mtimeMs ||
      after.size !== markerStat.size ||
      after.isSymbolicLink()
    )
      return {
        ...result,
        status: 'invalid',
        reason: 'marker-changed-during-check',
      };
    return {
      ...result,
      status: now - timestamp > maxAgeHours * 3600000 ? 'stale' : 'fresh',
      reason: null,
      checksumVerified: true,
    };
  } catch {
    return { ...result, reason: 'filesystem-check-failed' };
  }
}
function options(args) {
  let directory = '/var/backups/stockflow',
    maxAgeHours = 36;
  const seen = new Set();
  for (const arg of args) {
    const equal = arg.indexOf('=');
    if (equal < 0) throw Error();
    const key = arg.slice(0, equal),
      value = arg.slice(equal + 1);
    if (seen.has(key)) throw Error();
    seen.add(key);
    if (key === '--directory' && value) directory = value;
    else if (key === '--max-age-hours' && /^[0-9]+$/.test(value))
      maxAgeHours = Number(value);
    else throw Error();
  }
  return { directory, maxAgeHours };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { directory, maxAgeHours } = options(process.argv.slice(2));
    const result = await inspectBackupStatus(directory, { maxAgeHours });
    console.log(JSON.stringify(result));
    process.exitCode =
      result.status === 'fresh' ? 0 : result.status === 'unavailable' ? 2 : 1;
  } catch {
    console.error('Invalid backup status options; values withheld');
    process.exitCode = 2;
  }
}
