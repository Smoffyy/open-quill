import { useState, useEffect } from 'react';
import { api } from '../../../lib/api.js';
import { Card, Rows, Row, ToggleRow, Input, Btn, Table, Badge, KV, Note, fmtBytes } from '../ui.jsx';
import { t, tk, fmtDateTime } from '../../../i18n.jsx';
import { notify } from '../../../lib/notify.js';

const KINDS = { __proto__: null, daily: tk('Nightly'), manual: tk('By hand'), update: tk('Before an update') };

export default function BackupsCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState('');

  const show = (d) => { setData(d); setKeep(String(d.keep)); setError(d.error); };
  useEffect(() => { api.get('/api/admin/backups').then(show).catch(e => setError(e.message)); }, []);

  async function save(patch) {
    try { show(await api.put('/api/admin/backups', patch)); }
    catch (e) { setError(e.message); }
  }

  async function backUp() {
    setBusy(true);
    const job = notify(t('Making a backup'), { progress: true });
    try {
      show(await api.post('/api/admin/backups', {}));
      job.done(t('Backup saved'));
    } catch (e) {
      setError(e.message);
      job.fail(t('The backup failed'));
    }
    setBusy(false);
  }

  if (!data) return error ? <Note tone="bad">{error}</Note> : null;
  const newest = data.backups[0]?.name || 'NAME';

  return (
    <Card title={t('Backups')} sub={t('Copies of this database with its uploads, project files and artifacts. Files of Code sessions are not included.')}
      actions={<Btn size="sm" onClick={backUp} disabled={busy || data.running} aria-busy={busy}>{busy ? t('Making a backup') : t('Back up now')}</Btn>}>
      <div role="alert">{!!error && <Note tone="bad">{error}</Note>}</div>
      <Rows>
        <ToggleRow label={t('Back up every night')} on={data.daily} onToggle={() => save({ daily: !data.daily })}
          note={t('The database is also saved before every update, whether this is on or off.')} />
        <Row label={t('Nightly backups to keep')} note={t('Unchanged files take up space only once.')}>
          <Input type="number" min="1" max="60" step="1" value={keep} aria-label={t('Nightly backups to keep')}
            onChange={(e) => setKeep(e.target.value)} onBlur={() => { if (Number(keep) !== data.keep) save({ keep }); }} />
        </Row>
      </Rows>
      {data.backups.length > 0 && (
        <Table head={[{ label: t('Made') }, { label: t('Reason'), fit: true }, { label: t('Name'), mono: true }, { label: t('Added on disk'), num: true, fit: true }]}>
          {data.backups.map(b => (
            <tr key={b.name}>
              <td>{fmtDateTime(b.at, { dateStyle: 'medium', timeStyle: 'short' })}<div className="dim">{b.app ? t('Version {v}', { v: b.app }) : t('An earlier version')}</div></td>
              <td className="fit"><Badge tone={b.kind === 'update' ? 'on' : undefined}>{t(KINDS[b.kind] || KINDS.manual)}</Badge></td>
              <td className="mono dim">{b.name}</td>
              <td className="num mono">{fmtBytes(b.added)}</td>
            </tr>
          ))}
        </Table>
      )}
      <KV items={[
        [t('Folder'), data.folder, true],
        [t('To restore'), t('Stop the server, then run this command with the name of a backup.')],
        ['', `${data.restore} ${newest}`, true]
      ]} />
      <Note tone="warn">{t('This folder is on the same machine as the server. Copy it to another machine or disk as well, so a broken disk does not take the backups with it.')}</Note>
    </Card>
  );
}