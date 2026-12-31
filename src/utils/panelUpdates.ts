/** Only trust this panel's build marker, never an error page or a proxy timestamp. */
export async function readPanelBuild(response: Response): Promise<string | null> {
  if (
    response.status !== 206 ||
    !/^bytes 0-511\/\d+$/.test(response.headers.get('content-range') ?? '') ||
    !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    await response.body?.cancel();
    return null;
  }
  const prefix = await response.text();
  return (
    /<head>\s*<meta name="cpa-panel-build" content="([a-f0-9]{24})" \/>/.exec(prefix)?.[1] ?? null
  );
}

export function panelNavigation(href: string, current: string, next: string | null) {
  if (!next || current === next || !/^[a-f0-9]{24}$/.test(next)) return null;
  const url = new URL(href);
  // If the server still serves an old file, don't loop on the same target.
  if (url.searchParams.get('__cpa_ui') === next) return null;
  url.searchParams.set('__cpa_ui', next);
  return url.href;
}

const holdSelector = 'dialog[open], [role="dialog"][aria-modal="true"], [data-panel-hold="true"]';
function editing(doc: Document) {
  return Boolean(
    doc.querySelector(holdSelector) ||
    doc.activeElement?.matches('input,textarea,select,[contenteditable="true"],[role="textbox"]')
  );
}

export function panelBusy(doc: Document) {
  if (doc.hidden || editing(doc)) return true;
  for (const frame of doc.querySelectorAll('iframe')) {
    // Never tear down an opaque third-party plugin while its work is unknown.
    if (!frame.contentDocument || editing(frame.contentDocument)) return true;
  }
  return false;
}

/** Scope the baseline to one authenticated connection. Keep pending updates until idle. */
export function deploymentTracker() {
  let previous: { connection: number; version: string } | undefined;
  return (connection: number, version: string, busy: boolean) => {
    if (previous?.connection !== connection) {
      previous = { connection, version };
      return false;
    }
    if (previous.version === version || busy) return false;
    previous.version = version;
    return true;
  };
}
