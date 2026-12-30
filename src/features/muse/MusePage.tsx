import { useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import {
  firstRecovery,
  museApi,
  type MuseAccount,
  type MuseAction,
  type MusePool,
} from '@/services/api/muse';
import { useAuthStore } from '@/stores';
import s from './MusePage.module.scss';

export function MusePage() {
  const base = useAuthStore((st) => st.apiBase);
  return <Pool key={base} base={base} />;
}

function Pool({ base }: { base: string }) {
  const { t, i18n } = useTranslation();
  const [pool, setPool] = useState<MusePool>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('loading');
  const [params, setParams] = useSearchParams();
  const [login, setLogin] = useState(() => params.get('login') === '1' && base === location.origin);
  const [retry, setRetry] = useState(0);
  const [remove, setRemove] = useState<MuseAccount>();
  const [choice, setChoice] = useState('');
  const [frame, setFrame] = useState(false);
  const [connected, setConnected] = useState(false);
  const [missing, setMissing] = useState(false);
  const portal = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!login) return;
    const op = new AbortController();
    void museApi
      .open(op.signal)
      .then(() => {
        if (!op.signal.aborted) setFrame(true);
      })
      .catch(() => {
        if (!op.signal.aborted) setMissing(true);
      });
    return () => op.abort();
  }, [login, retry]);
  useEffect(() => {
    if (!frame || !login) return;
    const timer = window.setTimeout(() => {
      setFrame(false);
      setMissing(true);
    }, 16000);
    function ready(event: MessageEvent) {
      if (
        event.source !== portal.current?.contentWindow ||
        event.origin !== location.origin ||
        event.data !== 'muse-portal-ready'
      )
        return;
      window.clearTimeout(timer);
      setConnected(true);
    }
    window.addEventListener('message', ready);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', ready);
    };
  }, [frame, login]);
  const pending = useRef<AbortController | null>(null);
  const isLocal = base === location.origin;
  const date = (stamp: number | null) =>
    stamp
      ? new Date(stamp * 1000).toLocaleString(i18n.language, {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '—';
  const refresh = useCallback(async (account?: MuseAccount, act?: MuseAction) => {
    if (pending.current) return;
    const op = new AbortController();
    pending.current = op;
    setBusy(account ? account.label + act : 'loading');
    try {
      const result =
        account && act
          ? await museApi.change(account.label, act, op.signal, account.revision)
          : await museApi.get(op.signal);
      if (!op.signal.aborted) {
        setPool(result);
        setError('');
      }
    } catch {
      if (!op.signal.aborted) setError(act ? 'actionFailed' : 'failed');
    } finally {
      if (pending.current === op) {
        pending.current = null;
        setBusy('');
      }
    }
  }, []);
  useHeaderRefresh(refresh);
  useEffect(() => {
    void refresh();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);
  const watch = !!pool?.live && !!pool.accounts.length;
  const interval = pool?.running || pool?.queued ? 15000 : 45000;
  useEffect(() => {
    if (!watch || error) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, interval);
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [watch, error, refresh, interval]);
  const accounts = pool?.accounts ?? [];
  const count = (state: string) => accounts.filter((a) => a.state === state).length;
  const recovery = firstRecovery(accounts);
  const eligible = accounts.filter((a) => a.verified && a.enabled && a.state !== 'duplicate');
  const extra = eligible.filter((a) => a.extraLeft != null);
  const weekly = eligible.filter((a) => a.used !== null);
  const compact = (n: number) =>
    new Intl.NumberFormat(i18n.language, { notation: 'compact', maximumFractionDigits: 2 }).format(
      n
    );
  const percent = weekly.length
    ? Math.round((weekly.reduce((v, a) => v + 100 - (a.used ?? 0), 0) / weekly.length) * 10) / 10 +
      '%'
    : '—';
  const stats = [
    ['available', String(count('ready')) + ' / ' + accounts.length],
    ['active', String(pool?.running ?? 0) + ' / ' + (pool?.capacity || '—')],
    ['queued', String(pool?.queued ?? 0)],
    ['day', String(accounts.reduce((sum, a) => sum + a.day, 0))],
  ];
  return (
    <section className={s.wrap} aria-busy={!!busy}>
      <div className={s.head}>
        <div>
          <h1>
            {t('nav.muse')}
            {pool?.device && <span className={s.device}>{pool.device}</span>}
          </h1>
          <div className={s.meta}>
            {t('muse.snapshot')} · {date(pool?.asOf ?? null)}
          </div>
        </div>
        <div className={s.actions}>
          <Button
            variant="secondary"
            loading={busy === 'loading'}
            disabled={!!busy}
            onClick={() => void refresh()}
          >
            {t('muse.refresh')}
          </Button>
          {isLocal && (
            <Button
              onClick={() => {
                setChoice('');
                setConnected(false);
                setFrame(false);
                setMissing(false);
                setLogin(true);
              }}
            >
              {t('muse.login')}
            </Button>
          )}
        </div>
      </div>
      {pool?.upstream && (
        <div className={s.remote}>
          <div>
            <strong>{t('muse.upstreamTitle')}</strong>
            <p>{t('muse.upstreamHelp')}</p>
          </div>
          <a href={pool.upstream} target="_blank" rel="noopener noreferrer">
            {t('muse.openUpstream')} ↗
          </a>
        </div>
      )}
      {error && (
        <div role="alert" className={s.warning}>
          {t('muse.' + error)}
        </div>
      )}
      {pool && (
        <>
          {!pool.live && <div className={s.warning}>{t('muse.cached')}</div>}
          <div className={s.stats}>
            {stats.map(([k, v]) => (
              <div key={k}>
                <span>{t('muse.' + k)}</span>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          {accounts.length > 0 && (
            <div className={s.totals}>
              <div>
                <span>{t('muse.weekRemaining')}</span>
                <strong>{percent}</strong>
                <small>{t('muse.readCount', { seen: weekly.length, all: eligible.length })}</small>
              </div>
              <div>
                <span>{t('muse.totalBalance')}</span>
                <strong>
                  {extra.length
                    ? compact(extra.reduce((sum, a) => sum + (a.extraLeft ?? 0), 0)) + ' tokens'
                    : '—'}
                </strong>
                <small>{t('muse.readCount', { seen: extra.length, all: eligible.length })}</small>
              </div>
            </div>
          )}
          {recovery && (
            <div className={s.warning}>{t('muse.recovery', { when: date(recovery) })}</div>
          )}
          <div className={s.table}>
            <div className={s.top}>
              <h2>{t('muse.pool')}</h2>
              <span>
                {t('muse.cooling')} {count('cooling')} · {t('muse.paused')} {count('paused')}
              </span>
            </div>
            <div className={s.labels}>
              {['account', 'week', 'day', 'until', 'actions'].map((k) => (
                <span key={k}>{t('muse.' + k)}</span>
              ))}
            </div>
            {!accounts.length && <p className={s.note}>{t('muse.empty')}</p>}
            {accounts.map((a) => {
              const lock = !!busy || !pool.live || a.state === 'duplicate' || !!error;
              const action = a.enabled ? 'pause' : 'resume';
              return (
                <article key={a.label} className={s.row}>
                  <div>
                    <strong>{a.label}</strong>
                    <div>
                      <span className={s.pill} data-state={a.state}>
                        {t('muse.' + a.state)}
                      </span>
                    </div>
                  </div>
                  <div className={s.usage}>
                    <div className={s.flex}>
                      <span>{t('muse.week')}</span>
                      <strong>{a.used === null ? '—' : a.used + '%'}</strong>
                    </div>
                    {a.used !== null && (
                      <progress
                        aria-label={a.label + ' ' + t('muse.week')}
                        value={a.used}
                        max={100}
                      />
                    )}
                    <small>
                      {t('muse.balance')}{' '}
                      {a.extraLeft == null ? '—' : compact(a.extraLeft) + ' tokens'}
                      {a.extraUsed != null
                        ? ' · ' + t('muse.percentUsed', { value: a.extraUsed })
                        : ''}
                    </small>
                    <small>{a.reset ? t('muse.reset') + ' ' + a.reset : t('muse.unknown')}</small>
                    <small>
                      {t('muse.read')} {date(a.checked)}
                    </small>
                  </div>
                  <div>
                    <span className={s.mobile}>{t('muse.day')}</span>
                    <strong>{a.day}</strong>
                  </div>
                  <div>
                    <span className={s.mobile}>{t('muse.until')}</span>
                    {a.until ? (
                      <>
                        <span>{date(a.until)}</span>
                        <small>
                          {a.reason === 'quota' ? t('muse.quotaLimit') : t('muse.' + a.reason)}
                        </small>
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                  <div className={s.actions}>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busy === a.label + 'quota'}
                      disabled={
                        lock || !a.verified || !a.enabled || a.state === 'busy' || !!a.until
                      }
                      onClick={() => void refresh(a, 'quota')}
                    >
                      {t('muse.quota')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === a.label + action}
                      disabled={lock || a.state === 'busy' || (!a.enabled && !a.verified)}
                      onClick={() => void refresh(a, action)}
                    >
                      {t('muse.' + action)}
                    </Button>
                    {isLocal && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={lock || a.state === 'busy'}
                        onClick={() => {
                          setChoice(a.label);
                          setConnected(false);
                          setFrame(false);
                          setMissing(false);
                          setLogin(true);
                        }}
                      >
                        {t('muse.again')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className={s.remove}
                      disabled={lock || !a.revision || a.state === 'busy'}
                      loading={busy === a.label + 'remove'}
                      onClick={() => setRemove(a)}
                    >
                      {t('muse.remove')}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
          <div className={s.note}>
            {t('muse.caveat')} {t('muse.autoRead')}{' '}
            {pool.timeout > 0 ? t('muse.limit', { minutes: Math.round(pool.timeout / 60) }) : null}
          </div>
        </>
      )}
      <Modal
        open={!!remove}
        width={490}
        title={t('muse.removeTitle', { name: remove?.label ?? '' })}
        onClose={() => setRemove(undefined)}
      >
        <p className={s.note}>{t('muse.removeHelp')}</p>
        <div className={s.actions}>
          <Button variant="secondary" onClick={() => setRemove(undefined)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={
              !remove ||
              !!busy ||
              !!error ||
              !pool?.live ||
              !pool.accounts.some(
                (a) =>
                  a.label === remove.label &&
                  a.revision === remove.revision &&
                  a.state !== 'busy' &&
                  a.state !== 'duplicate'
              )
            }
            onClick={() => {
              if (remove) {
                setRemove(undefined);
                void refresh(remove, 'remove');
              }
            }}
          >
            {t('muse.removeConfirm')}
          </Button>
        </div>
      </Modal>
      <Modal
        open={login}
        width={1080}
        title={[pool?.device, t('muse.login')].filter(Boolean).join(' · ')}
        onClose={() => {
          setLogin(false);
          if (params.has('login')) setParams({}, { replace: true });
          void museApi.close().catch(() => undefined);
          setConnected(false);
          setFrame(false);
          void refresh();
        }}
      >
        <p className={s.note}>
          {pool?.upstream && <strong>{t('muse.localOnly')} </strong>}
          {t('muse.guide')}
        </p>
        {missing && (
          <p role="alert" className={s.warning}>
            {t('muse.offline')}
          </p>
        )}
        {missing ? (
          <Button
            onClick={() => {
              setConnected(false);
              setMissing(false);
              setRetry((n) => n + 1);
            }}
          >
            {t('muse.connect')}
          </Button>
        ) : (
          <>
            {!connected && <p role="status">{t('muse.connecting')}</p>}
            {frame && (
              <iframe
                ref={portal}
                hidden={!connected}
                className={s.frame}
                title={t('muse.login')}
                src={'/muse-login/' + (choice ? '?select=' + encodeURIComponent(choice) : '')}
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin"
              />
            )}
          </>
        )}
      </Modal>
    </section>
  );
}
