import { useState, useEffect, useCallback } from 'react';
import { api } from '../../../lib/api.js';
import { Card, Btn, Table, Badge, KV, fmtInt, fmtBytes } from '../ui.jsx';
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
            [t('Replies in progress'), fmtInt(report.activeTurns)],
            [t('Uptime'), uptime(report.uptimeMs)],
            [t('Version'), `${report.version} · Node ${report.node} · ${report.platform}`, true],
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