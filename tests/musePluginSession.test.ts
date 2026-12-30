import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { apiClient } from '@/services/api/client';
import { parseMuseCall, serveMusePort, trustedMuseFrame } from '@/services/api/musePluginSession';

const origin = 'https://console.example';
const src = origin + '/v0/resource/plugins/muse-pool/open';
const base = { id: 1, op: 'list', client: 'a'.repeat(32), view: '', body: '{}' };
const frame = { ...base, op: 'read', view: '000000.123456789', body: new ArrayBuffer(0) };

afterEach(() => mock.restore());

describe('Muse per-frame session', () => {
  test('only opens the exact trusted resource on the active server', () => {
    expect(trustedMuseFrame('muse-pool', src, origin, origin)).toBeTrue();
    for (const url of [src + '?redirect=1', src + '/extra', src.replace('console', 'other')]) {
      expect(trustedMuseFrame('muse-pool', url, origin, origin)).toBeFalse();
    }
    expect(trustedMuseFrame('other', src, origin, origin)).toBeFalse();
    expect(trustedMuseFrame('muse-pool', src, origin + '/other', origin)).toBeFalse();
    expect(trustedMuseFrame('muse-pool', src, 'https://other.example', origin)).toBeFalse();
  });

  test('restricts operations, headers and binary frames', () => {
    for (const op of ['list', 'change', 'window', 'attach']) {
      expect(parseMuseCall({ ...base, op })?.op).toBe(op);
    }
    for (const op of ['read', 'detach']) expect(parseMuseCall({ ...frame, op })?.op).toBe(op);
    expect(parseMuseCall({ ...frame, op: 'write', body: new ArrayBuffer(12) })?.op).toBe('write');
    for (const invalid of [
      null,
      {},
      { ...base, op: '../../config' },
      { ...base, op: 'constructor' },
      { ...base, client: 'bad' },
      { ...base, view: 'other' },
      { ...base, body: 'x'.repeat(321) },
      { ...base, id: -1 },
      { ...frame, view: '' },
      { ...frame, op: 'write' },
      { ...frame, op: 'write', body: new ArrayBuffer(262145) },
    ])
      expect(parseMuseCall(invalid)).toBeUndefined();
    const safe = parseMuseCall({
      ...base,
      url: 'https://other.example',
      headers: { extra: 'test' },
    });
    expect(safe?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Muse-Window': base.client,
    });
  });

  test('limits the transport to the plugin and sends back only the body', async () => {
    const pinned = apiClient.captureConnection();
    spyOn(apiClient, 'captureConnection').mockReturnValue(pinned);
    const post = spyOn(pinned, 'post').mockResolvedValue(new Uint8Array([1, 2]).buffer);
    const { port1, port2 } = new MessageChannel();
    const session = serveMusePort(port1, origin, () => true);
    try {
      const answer = new Promise((resolve) => {
        port2.onmessage = (event) => resolve(event.data);
      });
      port2.postMessage({ ...base, url: 'https://other.example' });
      expect(await answer).toEqual({ id: 1, status: 200, data: new Uint8Array([1, 2]).buffer });
      expect(post.mock.calls[0][0]).toBe(origin + '/v0/management/plugins/muse-pool/list');
      expect(post.mock.calls[0][2]?.fetchOptions?.redirect).toBe('error');
    } finally {
      session.close();
      port2.close();
    }
  });

  test('discards outstanding results after a logout or connection switch', async () => {
    const pinned = apiClient.captureConnection();
    spyOn(apiClient, 'captureConnection').mockReturnValue(pinned);
    let current = true;
    spyOn(pinned, 'post').mockImplementation(async () => {
      current = false;
      return new ArrayBuffer(10);
    });
    const { port1, port2 } = new MessageChannel();
    const session = serveMusePort(port1, origin, () => current);
    try {
      const result = new Promise((resolve) => {
        port2.onmessage = (event) => resolve(event.data);
      });
      port2.postMessage(base);
      expect(await result).toEqual({ closed: true });
      expect(session.current()).toBeFalse();
    } finally {
      session.close();
      port2.close();
    }
  });

  test('does not follow a connection switched away and back to the same host', async () => {
    const pinned = apiClient.captureConnection();
    spyOn(apiClient, 'captureConnection').mockReturnValue(pinned);
    const post = spyOn(pinned, 'post').mockResolvedValue(new ArrayBuffer(0));
    const revision = spyOn(apiClient, 'getConnectionRevision').mockReturnValue(1);
    const { port1, port2 } = new MessageChannel();
    const session = serveMusePort(port1, origin, () => true);
    try {
      revision.mockReturnValue(3);
      const result = new Promise((resolve) => {
        port2.onmessage = (event) => resolve(event.data);
      });
      port2.postMessage(base);
      expect(await result).toEqual({ closed: true });
      expect(post).not.toHaveBeenCalled();
    } finally {
      session.close();
      port2.close();
    }
  });
});
