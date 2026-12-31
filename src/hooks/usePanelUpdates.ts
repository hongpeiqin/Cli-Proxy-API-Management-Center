import { useEffect, useState } from 'react';
import { apiClient } from '@/services/api/client';
import { pluginsApi } from '@/services/api/plugins';
import { useAuthStore } from '@/stores/useAuthStore';
import { useConfigStore } from '@/stores/useConfigStore';
import {
  deploymentTracker,
  panelBusy,
  panelNavigation,
  readPanelBuild,
} from '@/utils/panelUpdates';
import { hasUnsavedChanges } from './useUnsavedChangesGuard';

const interval = 60_000;

export function usePanelUpdates() {
  const [revision, setRevision] = useState(0);
  const authenticated = useAuthStore((state) => state.isAuthenticated);

  useEffect(() => {
    const current = document.querySelector<HTMLMetaElement>(
      'meta[name="cpa-panel-build"]'
    )?.content;
    if (!current || window.parent !== window || !location.pathname.endsWith('/management.html'))
      return;
    const url = new URL(location.href);
    if (url.searchParams.get('__cpa_ui') === current) {
      url.searchParams.delete('__cpa_ui');
      history.replaceState(history.state, '', url.href);
    }

    let disposed = false;
    let running = false;
    let lastCheck = 0;
    let lastInput = 0;
    const changed = deploymentTracker();
    const touch = () => {
      lastInput = Date.now();
    };
    const busy = () =>
      disposed ||
      Date.now() - lastInput < 3000 ||
      hasUnsavedChanges(window) ||
      useAuthStore.getState().connectionStatus === 'connecting' ||
      (location.hash.startsWith('#/login') && lastInput > 0) ||
      panelBusy(document);

    const check = async () => {
      if (disposed || running || document.hidden || Date.now() - lastCheck < 1500) return;
      running = true;
      lastCheck = Date.now();
      const connection = apiClient.getConnectionRevision();
      const stale = () => disposed || connection !== apiClient.getConnectionRevision();
      try {
        const response = await fetch(location.pathname, {
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          headers: { Range: 'bytes=0-511' },
          signal: AbortSignal.timeout(8000),
        });
        const next = await readPanelBuild(response);
        if (stale()) return;
        const target = panelNavigation(location.href, current, next);
        if (target) {
          if (!busy()) location.replace(target);
          return;
        }

        // The CPA binary and native plugin are often upgraded without replacing the HTML.
        const state = useAuthStore.getState();
        if (!authenticated || !state.supportsPlugin || state.connectionStatus !== 'connected')
          return;
        const { plugins } = await pluginsApi.list();
        if (stale()) return;
        const { serverVersion, serverBuildDate } = useAuthStore.getState();
        const muse = plugins.find((plugin) => plugin.id === 'muse-pool');
        const version = JSON.stringify([
          serverVersion,
          serverBuildDate,
          muse?.metadata?.version,
          muse?.effectiveEnabled,
        ]);
        if (changed(connection, version, busy())) {
          useConfigStore.getState().clearCache();
          setRevision((value) => value + 1);
        }
      } catch {
        // A sleeping machine, offline client or incomplete deployment isn't a new release.
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(check, interval);
    const events = ['focus', 'pageshow', 'online', 'visibilitychange'] as const;
    events.forEach((event) => window.addEventListener(event, check));
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    void check();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      events.forEach((event) => window.removeEventListener(event, check));
      window.removeEventListener('pointerdown', touch, true);
      window.removeEventListener('keydown', touch, true);
    };
  }, [authenticated]);

  return revision;
}
