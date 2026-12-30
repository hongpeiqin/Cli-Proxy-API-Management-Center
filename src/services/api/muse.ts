import { apiClient } from './client';

const statuses = ['ready', 'busy', 'paused', 'cooling', 'invalid', 'duplicate', 'pending'] as const;
export type MuseStatus = (typeof statuses)[number];
export type MuseAction = 'quota' | 'pause' | 'resume' | 'remove';
export type MuseAccount = {
  label: string;
  revision?: string;
  state: MuseStatus;
  enabled: boolean;
  verified: boolean;
  day: number;
  used: number | null;
  extraLeft?: number | null;
  extraUsed?: number | null;
  checked: number | null;
  reset: string;
  until: number | null;
  reason: 'weekly' | 'quota' | 'region' | 'timeout' | 'other';
};
export type MusePool = {
  device?: string;
  upstream?: string;
  asOf: number;
  capacity: number;
  running: number;
  queued: number;
  timeout: number;
  live: boolean;
  accounts: MuseAccount[];
};

function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid pool');
  return value as Record<string, unknown>;
}
function numeric(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error('invalid number');
  return value;
}
const timestamp = (v: unknown) => (typeof v === 'number' && v > 0 && v < 1e11 ? v : null);
export function parseMusePool(raw: unknown): MusePool {
  const d = obj(raw);
  if (!Array.isArray(d.accounts) || d.accounts.length > 99) throw new Error('invalid accounts');
  const unique = new Set<string>();
  const accounts = d.accounts.map((v): MuseAccount => {
    const a = obj(v);
    if (
      typeof a.label !== 'string' ||
      !/^Muse-(?:0[1-9]|[1-9]\d)$/.test(a.label) ||
      unique.has(a.label) ||
      !statuses.includes(a.state as MuseStatus)
    )
      throw new Error('invalid account');
    unique.add(a.label);
    return {
      label: a.label,
      revision:
        typeof a.revision === 'string' && /^[a-f0-9]{16}$/.test(a.revision)
          ? a.revision
          : undefined,
      state: a.state as MuseStatus,
      enabled: a.enabled === true,
      verified: a.verified === true,
      day: numeric(a.day),
      extraLeft:
        typeof a.extraLeft === 'number' && Number.isSafeInteger(a.extraLeft) && a.extraLeft >= 0
          ? a.extraLeft
          : null,
      extraUsed:
        typeof a.extraUsed === 'number' && a.extraUsed >= 0 && a.extraUsed <= 100
          ? a.extraUsed
          : null,
      used: typeof a.used === 'number' && a.used >= 0 && a.used <= 100 ? a.used : null,
      reset: typeof a.reset === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.reset) ? a.reset : '',
      checked: timestamp(a.checked),
      until: timestamp(a.until),
      reason:
        a.reason === 'weekly' ||
        a.reason === 'quota' ||
        a.reason === 'region' ||
        a.reason === 'timeout'
          ? a.reason
          : 'other',
    };
  });
  return {
    device: typeof d.device === 'string' ? d.device : undefined,
    upstream:
      typeof d.upstream === 'string' &&
      /^https?:\/\/[^\s/@?#]+\/management\.html#\/muse$/i.test(d.upstream)
        ? d.upstream
        : undefined,
    asOf: numeric(d.asOf),
    capacity: numeric(d.capacity),
    running: numeric(d.running),
    queued: numeric(d.queued),
    timeout: numeric(d.timeout),
    live: d.live === true,
    accounts,
  };
}

export function firstRecovery(rows: MuseAccount[]): number | null {
  const candidates = rows.filter((a) => a.enabled && a.state !== 'invalid');
  if (!candidates.length || !candidates.every((a) => a.state === 'cooling' && a.until)) return null;
  return Math.min(...candidates.map((a) => a.until ?? Infinity));
}

export const museApi = {
  async get(signal: AbortSignal) {
    return parseMusePool(await apiClient.get('/muse/accounts', { signal }));
  },
  async open(signal: AbortSignal) {
    await apiClient.post('/muse/login', {}, { signal });
  },
  async close() {
    await apiClient.delete('/muse/login');
  },
  async change(name: string, action: MuseAction, signal: AbortSignal, revision?: string) {
    if (action === 'remove' && (!revision || !/^[a-f0-9]{16}$/.test(revision)))
      throw new Error('missing confirmation');
    if (
      !/^Muse-(?:0[1-9]|[1-9]\d)$/.test(name) ||
      !['pause', 'resume', 'quota', 'remove'].includes(action)
    )
      throw new Error('invalid action');
    return parseMusePool(
      await apiClient.post(
        '/muse/accounts/' + name + '/' + action,
        action === 'remove' ? { confirm: name, revision } : {},
        { signal, timeout: 120000 }
      )
    );
  },
};
