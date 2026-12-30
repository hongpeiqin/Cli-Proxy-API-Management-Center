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
  const [login, setLogin] = useState(false);
  const [frame, setFrame] = useState(false);
  const [connected, setConnected] = useState(false);
  const [missing, setMissing] = useState(false);
  const portal = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!frame || !login) return;
    const timer = window.setTimeout(() => {
      setFrame(false);
      setMissing(true);
    }, 5500);
    function ready(event: MessageEvent) {
      if (
        event.source !== portal.current?.contentWindow ||
        event.origin !== 'http://127.0.0.1:18611' ||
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
  const isLocal = location.origin === 'http://127.0.0.1:8317' && base === location.origin;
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
          ? await museApi.change(account.label, act, op.signal)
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
  const watch = !!pool?.live && !!(pool.running || pool.queued);
  useEffect(() => {
    if (!watch || error) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    return () => window.clearInterval(id);
  }, [watch, error, refresh]);
  const accounts = pool?.accounts ?? [];
  const count = (state: string) => accounts.filter((a) => a.state === state).length;
  const recovery = firstRecovery(accounts);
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
          <h1>{t('nav.muse')}</h1>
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
                  </div>
                </article>
              );
            })}
          </div>
          <div className={s.note}>
            {t('muse.caveat')}{' '}
            {pool.timeout > 0 ? t('muse.limit', { minutes: Math.round(pool.timeout / 60) }) : null}
          </div>
        </>
      )}
      <Modal
        open={login}
        width={1080}
        title={t('muse.login')}
        onClose={() => {
          setLogin(false);
          setFrame(false);
          void refresh();
        }}
      >
        <p className={s.note}>{t('muse.guide')}</p>
        {missing && (
          <p role="alert" className={s.warning}>
            {t('muse.offline')}
          </p>
        )}
        {!frame ? (
          <Button
            onClick={() => {
              setConnected(false);
              setMissing(false);
              setFrame(true);
            }}
          >
            {t('muse.connect')}
          </Button>
        ) : (
          <>
            {!connected && <p role="status">{t('muse.connecting')}</p>}
            <iframe
              ref={portal}
              hidden={!connected}
              className={s.frame}
              title={t('muse.login')}
              src="http://127.0.0.1:18611/embed"
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin"
            />
          </>
        )}
      </Modal>
    </section>
  );
}
