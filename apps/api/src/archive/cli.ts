import { planRecovery, applyRecovery } from './recovery';
import { planArgs, applyArgs } from './recovery-args';
import 'reflect-metadata';
import { readFile, stat } from 'node:fs/promises';
import { isArchiveStockCode } from '@stockflow/shared';
import { parseMaster, importMaster } from './master';
import { ArchiveRepository } from './archive.repository';
import { collectDaily } from './collector';
import { closedDate, dateWindows, shiftDate } from './config';
import { KisClient } from './kis-client';
import { mockStocks } from '../stocks/stocks.mock';
async function main() {
  const command = process.argv[2];
  if (
    ![
      'check',
      'migrate',
      'collect',
      'import-master',
      'recovery-plan',
      'recovery-apply',
    ].includes(command ?? '')
  )
    throw new Error('Use check, migrate, collect, or import-master');
  const repo = new ArchiveRepository();
  try {
    if (command === 'recovery-plan') {
      console.log(
        JSON.stringify(
          await planRecovery(repo, planArgs(process.argv.slice(3))),
          null,
          2,
        ),
      );
      return;
    }
    if (command === 'recovery-apply') {
      const args = applyArgs(process.argv.slice(3));
      const fileStat = await stat(args.file);
      if (
        process.env.KIS_ENV !== 'prod' ||
        !process.env.KIS_APP_KEY ||
        !process.env.KIS_APP_SECRET ||
        !fileStat.isFile() ||
        fileStat.size > 128 * 1024
      )
        throw Error('Invalid recovery configuration/file');
      const plan: unknown = JSON.parse(await readFile(args.file, 'utf8'));
      let provider: KisClient | undefined;
      const result = await applyRecovery(repo, plan, args.hash, {
        source: 'kis',
        daily: (...args) => {
          provider ??= new KisClient(
            process.env.KIS_APP_KEY ?? '',
            process.env.KIS_APP_SECRET ?? '',
          );
          return provider.daily(...args);
        },
      });
      console.log(JSON.stringify(result));
      if (result.status !== 'success') process.exitCode = 1;
      return;
    }
    if (command === 'check') {
      if (process.argv.length !== 3)
        throw new Error('check does not accept arguments');
      const result = await repo.checkSchema();
      console.log(JSON.stringify(result));
      if (!result.compatible) process.exitCode = 1;
      return;
    }
    if (command === 'migrate') {
      await repo.migrate(mockStocks);
      console.log('Archive migration completed');
      return;
    }
    if (command === 'import-master') {
      const file = process.argv[3];
      if (
        !file ||
        process.argv.slice(4).some((flag) => flag !== '--apply') ||
        (await stat(file)).size > 8 * 1024 * 1024
      )
        throw new Error('Invalid master file');
      const batch = parseMaster(JSON.parse(await readFile(file, 'utf8')));
      console.log(
        JSON.stringify(
          await importMaster(repo, batch, process.argv.includes('--apply')),
        ),
      );
      return;
    }
    if (process.env.KIS_ENV !== 'prod')
      throw new Error('KIS_ENV=prod required for this read-only KRX collector');
    const end = process.env.ARCHIVE_TO || closedDate();
    const from = process.env.ARCHIVE_FROM || shiftDate(end, -89);
    dateWindows(from, end);
    if (end > closedDate())
      throw new Error('Collection end must be a closed KRX date');
    const requested = process.env.ARCHIVE_CODES?.split(',').map((c) =>
      c.trim(),
    );
    if (
      requested &&
      (!requested.length ||
        new Set(requested).size !== requested.length ||
        requested.some((c) => !isArchiveStockCode(c)))
    )
      throw new Error('ARCHIVE_CODES must contain unique catalog codes');
    const stocks = requested ? await repo.catalogStocks(requested) : mockStocks;
    if (requested && stocks.length !== requested.length)
      throw new Error('Requested code is not in the stored catalog');
    const provider = new KisClient(
      process.env.KIS_APP_KEY ?? '',
      process.env.KIS_APP_SECRET ?? '',
    );
    const result = await collectDaily(repo, provider, stocks, from, end);
    console.log(JSON.stringify(result));
    if (result.status === 'failed' || result.status === 'partial')
      process.exitCode = 1;
  } finally {
    await repo.onModuleDestroy();
  }
}
void main().catch(() => {
  console.error(
    'Archive command failed. Check configuration, database and private run history; credentials are never printed.',
  );
  process.exitCode = 1;
});
