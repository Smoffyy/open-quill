import { useState, useEffect, useCallback } from 'react';
import { api } from '../../../lib/api.js';
import { Card, Btn, Table, Badge, KV, fmtInt, fmtBytes, fmtAgo } from '../ui.jsx';
import { Skel, SkelLines } from '../../ui/Skeleton.jsx';
import { t, tk, tp, fmtUnit, fmtNumber } from '../../../i18n.jsx';

const STATE = {
  ok: { tone: 'good', label: tk('Healthy') },
  down: { tone: 'bad', label: tk('Unreachable') },
  pending: { tone: 'warn', label: tk('Connecting') },
  skipped: { tone: 'on', label: tk('Dev server') }
};

function StatusBadge({ status }) {
  const s = STATE[status] || STATE.pending;
  return <Badge tone={s.tone}>{t(s.label)}</Badge>;
}

function uptime(ms) {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return fmtUnit(days, 'day') + ' ' + fmtUnit(hours % 24, 'hour');
  if (hours) return fmtUnit(hours, 'hour') + ' ' + fmtUnit(minutes % 60, 'minute');
  return fmtUnit(minutes, 'minute');
}

function checkLine(check, detail) {
  return <><StatusBadge status={check.status} />{detail ? <span className="dim"> {detail}</span> : null}{check.error ? <span className="dim"> {check.error}</span> : null}</>;
}

function codeLine({ policy, trusted, boxes, busy, internet }) {
  if (policy === 'off') return <Badge tone="warn">{t('Files only')}</Badge>;
  if (policy === 'owner') return <><Badge tone="warn">{t('Not isolated')}</Badge><span className="dim"> {t('Only the owner runs commands, directly on this server. Everyone else edits files. Install with Docker to isolate commands for the whole team.')}</span></>;
  if (policy === 'trusted') return <><Badge tone="warn">{t('Not isolated')}</Badge><span className="dim"> {tp(trusted, 'Owners and {n} trusted person run commands, directly on this server. Everyone else edits files.', 'Owners and {n} trusted people run commands, directly on this server. Everyone else edits files.')}</span></>;
  if (!boxes) return <><Badge tone="bad">{t('Unreachable')}</Badge><span className="dim"> {t('No Code box is running, so nobody can run commands.')}</span></>;
  return <><Badge tone="good">{t('Isolated')}</Badge><span className="dim"> {t('{busy} of {boxes} boxes in use', { busy: fmtInt(busy), boxes: fmtInt(boxes) })} · {internet ? t('Internet on') : t('Internet off')}</span></>;
}

const STALE_MS = 3 * 24 * 60 * 60 * 1000;

function backupLine({ daily, last, error }) {
  if (error) return <><Badge tone="bad">{t('Failed')}</Badge><span className="dim"> {error}</span></>;
  if (!last) return <><Badge tone="warn">{t('None yet')}</Badge>{daily && <span className="dim"> {t('The first one is made shortly after the server starts.')}</span>}</>;
  const stale = Date.now() - last > STALE_MS;
  return <><Badge tone={stale || !daily ? 'warn' : 'good'}>{daily ? t('Every night') : t('Off')}</Badge><span className="dim"> {t('Last one {when}', { when: fmtAgo(last) })}</span></>;
}

export default function HealthCard() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (fresh) => {
    setBusy(true);
    try {
      setReport(await api.get('/api/admin/health' + (fresh ? '?fresh=1' : '')));
      setError('');
    } catch {
      setError(t('Could not load the health report.'));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);

  const checks = report?.checks;
  const storage = report?.storage;
  const healthy = report?.status === 'ok';

  return (
    <Card title={t('System health')} sub={t('Live checks of this server and everything it depends on.')}
      actions={
        <Btn size="sm" onClick={() => load(true)} disabled={busy} aria-busy={busy}>
          {busy && <span className="btn-spin" aria-hidden="true" />}{busy ? t('Checking…') : t('Check again')}
        </Btn>
      }>
      <div role="alert">{error}</div>
      <Skel when={!report && !error}><SkelLines count={6} /></Skel>
      {report && (
        <>
          <KV items={[
            [t('Status'), <Badge key="s" tone={healthy ? 'good' : 'bad'}>{healthy ? t('Healthy') : t('Needs attention')}</Badge>],
            [t('Database'), checkLine(checks.database, t('{n} ms', { n: checks.database.ms }))],
            [t('Storage'), checkLine(checks.storage, storage.freeBytes != null ? t('{free} free of {total}', { free: fmtBytes(storage.freeBytes), total: fmtBytes(storage.totalBytes) }) : '')],
            [t('Live connections'), checkLine(checks.websocket, fmtInt(checks.websocket.clients || 0))],
            [t('Interface'), checks.interface.status === 'ok' ? <><StatusBadge status="ok" /><span className="dim"> {t('Built bundle')}</span></> : <StatusBadge status="skipped" />],
            [t('Code commands'), codeLine(report.code)],
            [t('Backups'), backupLine(report.backups)],
            [t('Replies in progress'), fmtInt(report.activeTurns)],
            [t('Uptime'), uptime(report.uptimeMs)],
            [t('Version'), `${report.version} · ${report.install} · Node ${report.node} · ${report.platform}`, true],
            [t('Memory'), fmtBytes(report.memory.rssBytes)],
            [t('Event loop busy'), fmtNumber(report.eventLoop.utilization, { style: 'percent', maximumFractionDigits: 1 })]
          ]} />
          {report.providers.length > 0 && (
            <Table head={[{ label: t('Connection') }, { label: t('Status'), fit: true }, { label: t('Response'), num: true, fit: true }]}>
              {report.providers.map(p => (
                <tr key={p.id}>
                  <td>{p.name}<div className="dim">{p.error || (p.models != null ? tp(p.models, '{n} model', '{n} models', { n: p.models }) : '')}</div></td>
                  <td className="fit"><StatusBadge status={p.status} /></td>
                  <td className="num dim fit">{t('{n} ms', { n: p.ms })}</td>
                </tr>
              ))}
            </Table>
          )}
          {report.mcp.length > 0 && (
            <Table head={[{ label: t('MCP servers') }, { label: t('Status'), fit: true }, { label: t('Tools'), num: true, fit: true }]}>
              {report.mcp.map(s => (
                <tr key={s.id}>
                  <td>{s.name}{s.error ? <div className="dim">{s.error}</div> : null}</td>
                  <td className="fit"><StatusBadge status={s.status} /></td>
                  <td className="num dim fit">{fmtInt(s.tools)}</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Card>
  );
}