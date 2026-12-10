import type { RecoveryRequest } from './recovery';
export function planArgs(args: string[]): RecoveryRequest {
  const [runId, ...flags] = args;
  if (!runId) throw Error('Missing run id');
  const values = new Map<string, string>();
  for (const flag of flags) {
    const match = flag.match(/^--(codes|from|to)=(.+)$/);
    if (!match || values.has(match[1])) throw Error('Invalid plan options');
    values.set(match[1], match[2]);
  }
  return {
    runId,
    ...(values.has('codes') ? { codes: values.get('codes')!.split(',') } : {}),
    ...(values.has('from') ? { from: values.get('from')! } : {}),
    ...(values.has('to') ? { to: values.get('to')! } : {}),
  };
}
export function applyArgs(args: string[]) {
  const [file, ...flags] = args;
  if (!file || flags.length !== 2 || !flags.includes('--apply'))
    throw Error('Explicit recovery apply required');
  const confirm = flags.find((v) => /^--confirm=[a-f0-9]{64}$/.test(v));
  if (!confirm) throw Error('Plan confirmation required');
  return { file, hash: confirm.slice(10) };
}
