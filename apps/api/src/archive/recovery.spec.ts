import { describe, it, expect } from 'vitest';
import {
  canonical,
  digest,
  parseRecoveryPlan,
  type RecoveryPlan,
} from './recovery';
import { planArgs, applyArgs } from './recovery-args';
const now = new Date('2026-12-10T00:00:00.000Z');
const data: Omit<RecoveryPlan, 'hash'> = {
  format: 1,
  schemaVersion: 4,
  createdAt: now.toISOString(),
  request: { runId: '11111111-1111-4111-8111-111111111111', codes: ['005930'] },
  originalFingerprint: 'a'.repeat(64),
  catalogFingerprint: 'b'.repeat(64),
  items: [
    {
      code: '005930',
      from: '2026-11-01',
      to: '2026-11-02',
      category: 'unknown',
      reason: 'explicit-replay',
    },
  ],
  estimatedWindowRequests: 1,
  mayOverwrite: true,
};
const plan = { ...data, hash: digest(data) };
describe('reviewed recovery plan', () => {
  it('canonicalizes key order without changing array order', () => {
    expect(canonical({ b: 2, a: 1 })).toBe(canonical({ a: 1, b: 2 }));
    expect(digest([1, 2])).not.toBe(digest([2, 1]));
  });
  it('accepts a matching fresh hash', () => {
    expect(parseRecoveryPlan(plan, plan.hash, now)).toEqual(plan);
  });
  it.each([new Date(now.getTime() + 15 * 60000), new Date(now.getTime() - 1)])(
    'rejects expired or future plans %s',
    (time) => {
      expect(() => parseRecoveryPlan(plan, plan.hash, time)).toThrow();
    },
  );
  it('rejects mutation, wrong confirmation and unsupported format', () => {
    expect(() =>
      parseRecoveryPlan({ ...plan, mayOverwrite: false }, plan.hash, now),
    ).toThrow();
    expect(() => parseRecoveryPlan(plan, 'c'.repeat(64), now)).toThrow();
    expect(() =>
      parseRecoveryPlan({ ...plan, schemaVersion: 3 }, plan.hash, now),
    ).toThrow();
  });
  it('requires explicit apply and exact confirmation syntax', () => {
    expect(
      applyArgs(['plan.json', '--apply', '--confirm=' + plan.hash]),
    ).toEqual({ file: 'plan.json', hash: plan.hash });
    for (const a of [
      ['plan.json'],
      ['plan.json', '--apply'],
      ['plan.json', '--apply', '--apply'],
      ['plan.json', '--confirm=bad', '--apply'],
    ])
      expect(() => applyArgs(a)).toThrow();
  });
  it('parses bounded named plan inputs without accepting unknown or duplicate flags', () => {
    expect(
      planArgs([
        'id',
        '--codes=005930,000660',
        '--from=2026-11-01',
        '--to=2026-11-02',
      ]).codes,
    ).toEqual(['005930', '000660']);
    for (const a of [
      [],
      ['id', '--bad=1'],
      ['id', '--from=a', '--from=b'],
      ['id', 'extra'],
    ])
      expect(() => planArgs(a)).toThrow();
  });
});
