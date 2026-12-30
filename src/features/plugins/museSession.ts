import { serveMusePort, trustedMuseFrame } from '@/services/api/musePluginSession';
import { useAuthStore } from '@/stores/useAuthStore';

export function attachMuseSession(frame: HTMLIFrameElement, plugin: string) {
  const { origin } = window.location;
  const target = frame.contentWindow;
  const page = frame.contentDocument;
  if (!target || !page || window.top !== window || window.location.pathname !== '/management.html')
    return;

  const active = () => {
    const auth = useAuthStore.getState();
    return (
      auth.isAuthenticated &&
      auth.supportsPlugin &&
      auth.connectionStatus === 'connected' &&
      frame.isConnected &&
      frame.contentDocument === page &&
      page.URL === frame.src &&
      trustedMuseFrame(plugin, frame.src, auth.apiBase, origin)
    );
  };
  if (!active()) return;
  const { port1, port2 } = new MessageChannel();
  const session = serveMusePort(port1, origin, active);
  const unsubscribe = useAuthStore.subscribe(() => {
    if (!session.current()) detach();
  });
  const detach = () => {
    unsubscribe();
    window.removeEventListener('pagehide', detach);
    session.close();
  };
  window.addEventListener('pagehide', detach);
  target.postMessage({ type: 'cpa:muse-session:v1' }, origin, [port2]);
  return detach;
}
