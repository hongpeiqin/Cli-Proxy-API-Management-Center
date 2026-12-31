import { expect, test } from 'bun:test';
import {
  deploymentTracker,
  panelBusy,
  panelNavigation,
  readPanelBuild,
} from '../src/utils/panelUpdates';
import { guardDocumentExit, hasUnsavedChanges } from '../src/hooks/useUnsavedChangesGuard';

const current = '1'.repeat(24);
const next = '2'.repeat(24);
const prefix = (
  '<!doctype html><html><head><meta name="cpa-panel-build" content="' +
  next +
  '" />'
).padEnd(512);
const headers = {
  'content-range': 'bytes 0-511/4056123',
  'content-type': 'text/html; charset=utf-8',
};

test('only a panel range with a real stamp announces an upgrade', async () => {
  expect(await readPanelBuild(new Response(prefix, { status: 206, headers }))).toBe(next);
  for (const response of [
    new Response(prefix, { status: 502, headers }),
    new Response(prefix, { status: 200, headers }),
    new Response(prefix, { status: 206 }),
    new Response(prefix, { status: 206, headers: { ...headers, 'content-type': 'text/plain' } }),
    new Response('proxy error', { status: 206, headers }),
    new Response(prefix.replace(next, 'invalid'), { status: 206, headers }),
  ])
    expect(await readPanelBuild(response)).toBeNull();
});

test('navigate once, keeping the host, path, parameters and the selected route', () => {
  const href = 'https://panel.example/management.html?lang=zh#/plugin-pages/muse-pool/0';
  const target = panelNavigation(href, current, next)!;
  expect(target).toBe(href.replace('#', '&__cpa_ui=' + next + '#'));
  expect(panelNavigation(target, current, next)).toBeNull();
  for (const version of [current, null, 'unknown'])
    expect(panelNavigation(href, current, version)).toBeNull();
});

test('backend and plugin changes wait for idle and never cross sessions', () => {
  const changed = deploymentTracker();
  expect(changed(1, 'v1', false)).toBe(false);
  expect(changed(1, 'v2', true)).toBe(false);
  expect(changed(1, 'v2', false)).toBe(true);
  expect(changed(1, 'v2', false)).toBe(false);
  expect(changed(2, 'v3', false)).toBe(false);
  expect(changed(2, 'v4', true)).toBe(false);
  expect(changed(2, 'v3', false)).toBe(false);
});

test('a second dirty editor still blocks updates after closing the first one', () => {
  const target = new EventTarget();
  const location = { pathname: '/editor', search: '', hash: '', state: null, key: 'a' };
  const closeA = guardDocumentExit(target, true, true, location);
  const closeB = guardDocumentExit(target, true, true, location);
  closeA?.();
  expect(hasUnsavedChanges(target)).toBe(true);
  closeB?.();
  expect(hasUnsavedChanges(target)).toBe(false);
});

test('hidden tabs, dialogs, active editors and in-progress plugin operations defer updates', () => {
  const idle = { querySelector: () => null, querySelectorAll: () => [] };
  const busy = (overrides: object) => panelBusy({ ...idle, ...overrides } as unknown as Document);
  expect(busy({})).toBe(false);
  expect(busy({ hidden: true })).toBe(true);
  expect(busy({ activeElement: { matches: () => true } })).toBe(true);
  expect(busy({ querySelector: () => ({}) })).toBe(true);
  for (const doc of [null, { querySelector: () => ({}) }, idle]) {
    expect(busy({ querySelectorAll: () => [{ contentDocument: doc }] })).toBe(doc !== idle);
  }
});
