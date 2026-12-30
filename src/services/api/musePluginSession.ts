import { apiClient } from './client';

const resource = '/v0/resource/plugins/muse-pool/open';
const endpoint = '/v0/management/plugins/muse-pool/';
const jsonMethods = new Set(['list', 'window', 'change', 'attach']);
const binaryMethods = new Set(['read', 'write', 'detach']);

export function trustedMuseFrame(plugin: string, src: string, apiBase: string, origin: string) {
  return (
    plugin === 'muse-pool' &&
    /^https?:\/\//.test(origin) &&
    apiBase === origin &&
    src === origin + resource
  );
}

// The child supplies neither a URL nor HTTP headers. The host never sends its
// credentials, error details or response headers through the message port.
export function parseMuseCall(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const { id, op, client, view, body } = value as Record<string, unknown>;
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof op !== 'string' ||
    typeof client !== 'string' ||
    !/^[a-f0-9]{32}$/.test(client)
  )
    return;
  const headers: Record<string, string> = { 'X-Muse-Window': client };
  if (jsonMethods.has(op)) {
    if (view !== '' || typeof body !== 'string' || body.length > 320) return;
    headers['Content-Type'] = 'application/json';
    return { id, op, body, headers };
  }
  if (
    !binaryMethods.has(op) ||
    typeof view !== 'string' ||
    !/^\d{6}\.\d{9}$/.test(view) ||
    !(body instanceof ArrayBuffer) ||
    body.byteLength > 256 * 1024 ||
    (op === 'write') !== body.byteLength > 0
  )
    return;
  headers['Content-Type'] = 'application/octet-stream';
  headers['X-Muse-View'] = view;
  return { id, op, body, headers };
}

export function serveMusePort(port: MessagePort, origin: string, isActive: () => boolean) {
  const controller = new AbortController();
  const { signal } = controller;
  const rev = apiClient.getConnectionRevision();
  const current = () => !signal.aborted && rev === apiClient.getConnectionRevision() && isActive();
  const connection = apiClient.captureConnection(current);
  const close = () => {
    if (signal.aborted) return;
    controller.abort();
    port.postMessage({ closed: true });
    port.close();
  };

  port.onmessage = async (event: MessageEvent<unknown>) => {
    if (!current()) return close();
    const call = parseMuseCall(event.data);
    if (!call) return close();
    const { id, op, headers, body } = call;
    try {
      // Custom plugin HTTP routes retain the paths declared by the plugin.
      const data = await connection.post<ArrayBuffer>(origin + endpoint + op, body, {
        headers,
        signal,
        timeout: op === 'change' ? 119000 : 40000,
        adapter: 'fetch',
        fetchOptions: { redirect: 'error', cache: 'no-store' },
        withCredentials: false,
        responseType: 'arraybuffer',
      });
      if (!current()) return close();
      port.postMessage({ id, status: 200, data }, [data]);
    } catch (error) {
      const status = (error as { status?: number })?.status ?? 503;
      if (!current() || status === 401) return close();
      port.postMessage({ id, status });
    }
  };
  port.onmessageerror = close;
  return { close, current };
}
