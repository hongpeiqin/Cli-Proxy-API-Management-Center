import { describe, expect, test } from 'bun:test';
import { firstRecovery, museApi, parseMusePool } from '../src/services/api/muse';

const row = { label: 'Muse-01', state: 'ready', day: 3, used: null, enabled: true, verified: true };
const pool = {
  asOf: 12,
  capacity: 2,
  live: true,
  queued: 8,
  running: 2,
  timeout: 3600,
  accounts: [row],
};

describe('Muse management', () => {
  test('unknown usage stays distinct from zero, and upstream diagnostics are excluded', () => {
    const parsed = parseMusePool({
      ...pool,
      accounts: [
        { ...row, detail: 'internal' },
        { ...row, label: 'Muse-02', used: 0 },
      ],
    });
    expect(parsed.accounts.map((a) => a.used)).toEqual([null, 0]);
    expect(parsed.accounts[0]).not.toHaveProperty('detail');
    expect(parsed.queued).toBe(8);
  });
  test('reject invalid labels, duplicates and malformed counters', () => {
    for (const accounts of [
      [row, row],
      [{ ...row, label: 'not a pool account' }],
      [{ ...row, day: -1 }],
      [{ ...row, state: 'oops' }],
    ]) {
      expect(() => parseMusePool({ ...pool, accounts })).toThrow();
    }
  });
  test('do not expose raw reset strings, out-of-range values or arbitrary reasons', () => {
    const a = parseMusePool({
      ...pool,
      accounts: [{ ...row, reset: 'private', reason: 'private', used: 101 }],
    }).accounts[0];
    expect(a.reason).toBe('other');
    expect(a.reset).toBe('');
    expect(a.used).toBeNull();
  });
  test('only announce earliest recovery when all eligible accounts are cooling', () => {
    const base = parseMusePool(pool).accounts[0];
    const cool = { ...base, state: 'cooling' as const, until: 92 };
    expect(firstRecovery([])).toBeNull();
    expect(firstRecovery([base, cool])).toBeNull();
    expect(firstRecovery([cool, { ...base, state: 'busy' }])).toBeNull();
    expect(firstRecovery([cool, { ...base, state: 'invalid' }, { ...base, enabled: false }])).toBe(
      92
    );
    expect(firstRecovery([cool, { ...cool, label: 'Muse-02', until: 44 }])).toBe(44);
  });
  test('reject arbitrary operations and invalid names before sending', async () => {
    const signal = new AbortController().signal;
    await expect(museApi.change('Muse-00', 'pause', signal)).rejects.toThrow();
    await expect(museApi.change('Muse-01', 'reset' as never, signal)).rejects.toThrow();
  });
});
