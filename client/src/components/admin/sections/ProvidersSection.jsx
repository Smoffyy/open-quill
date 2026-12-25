import { useState, useEffect, useCallback, useRef } from 'react';
import { useAdmin } from '../store.jsx';
import { Card, Fields, Field, Input, Select, Btn, IconBtn, Acts, Badge, KV, Empty, Dialog, Table, Logo, SecretInput, Note, keyMovedHint, fmtInt } from '../ui.jsx';
import { Cube, Plus, Trash, Sliders } from '../../ui/icons.jsx';
import { api } from '../../../lib/api.js';
import { t } from '../../../i18n.jsx';
import { Skel, SkelRows } from '../../ui/Skeleton.jsx';
import { reasoningSummary } from '../../../lib/modelcatalog.js';
import { fmtTokens } from '../../../lib/modeldocs.js';

function KeyField({ p, optional, onSave }) {
  const hint = (v) => (v.length >= 12 ? '\u2026' + v.slice(-4) : '');
  return (
    <Field label={t('API key')} optional={optional}
      hint={p.has_key ? t('Held server-side and never sent to the browser. A new key is saved when you leave the field.') : t('Held server-side and never sent to the browser.')}>
      <SecretInput saved={p.has_key} hint={p.key_hint} label={t('API key')}
        emptyText={optional ? t('not needed locally') : t('required')}
        onSave={(v) => onSave({ api_key: v, has_key: true, key_hint: hint(v), key_moved: false })}
        onRemove={() => onSave({ api_key: '', has_key: false, key_hint: '', key_moved: false })} />
      {p.key_moved && <Note>{keyMovedHint()}</Note>}
    </Field>
  );
}

function Engine({ e }) {
  const rows = [];
  if (e.ctx > 0) rows.push([t('Context per slot'), fmtInt(e.ctx) + ' ' + t('tokens'), true]);
  if (e.slots > 0) rows.push([t('Slots'), e.slotsBusy == null ? String(e.slots) : t('{busy} busy of {total}', { busy: e.slotsBusy, total: e.slots }), true]);
  rows.push([t('Image input'), e.vision ? t('yes') : t('no')]);
  if (e.models?.length) rows.push([t('Loaded'), e.models.map(m => m.id).join(', '), true]);
  return (
    <>
      <KV items={rows} />
      {e.slotsHidden && <div className="cp-hint">{t('This server was started with slot reporting off, so occupancy cannot be read.')}</div>}
    </>
  );
}

function Caps({ caps }) {
  if (!caps) return <span className="cp-hint">{t('set up by hand')}</span>;
  const kind = reasoningSummary(caps);
  return (
    <span className="cp-badges">
      {kind && <Badge>{kind === 'switch' ? t('Thinking switch') : kind === 'builtin' ? t('Reasoning') : t('Effort {range}', { range: kind })}</Badge>}
      {caps.vision && <Badge>{t('Images')}</Badge>}
      {caps.ctx > 0 && <Badge>{fmtTokens(caps.ctx)}</Badge>}
    </span>
  );
}

function Discover({ providerId, onClose, onAdded }) {
  const [state, setState] = useState({ loading: true, error: '', list: [] });
  const [bulk, setBulk] = useState(null);
  const [bulkError, setBulkError] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    setState({ loading: true, error: '', list: [] });
    setBulkError('');
    try {
      const r = await api.get('/api/admin/discover-models?provider=' + encodeURIComponent(providerId));
      setState({ loading: false, error: '', list: r.models || [] });
    } catch (e) {
      setState({ loading: false, error: e?.message || t('The backend did not answer.'), list: [] });
    }
  }, [providerId]);

  useEffect(() => { load(); }, [load]);

  const mark = (id, patch) => setState(s => ({ ...s, list: s.list.map(x => (x.id === id ? { ...x, ...patch } : x)) }));

  const createModel = useCallback((id) => api.post('/api/admin/models', {
    display_name: id, internal_name: id, provider_id: providerId
  }), [providerId]);

  async function add(id) {
    mark(id, { busy: true });
    try {
      await createModel(id);
      mark(id, { added: true, busy: false });
      onAdded();
    } catch {
      mark(id, { busy: false });
    }
  }

  async function addAll() {
    const pending = state.list.filter(x => !x.added);
    if (!pending.length) return;
    setBulkError('');
    setBulk({ done: 0, total: pending.length });
    let done = 0;
    let failed = 0;
    for (const x of pending) {
      if (!alive.current) return;
      mark(x.id, { busy: true });
      try { await createModel(x.id); mark(x.id, { added: true, busy: false }); }
      catch { failed++; mark(x.id, { busy: false }); }
      done++;
      if (!alive.current) return;
      setBulk({ done, total: pending.length });
    }
    setBulk(null);
    if (failed) setBulkError(t('{n} of {total} could not be added.', { n: failed, total: pending.length }));
    onAdded();
  }

  const remaining = state.list.filter(x => !x.added).length;
  const withCaps = state.list.some(x => x.caps);

  return (
    <Dialog title={t('Models this backend reports')} onClose={onClose}
      foot={<>
        <Btn onClick={load} disabled={state.loading || !!bulk}>{t('Refresh')}</Btn>
        {remaining > 0 && (
          <Btn onClick={addAll} disabled={!!bulk}>
            {bulk ? t('Adding {done} of {total}…', { done: bulk.done, total: bulk.total }) : t('Add all {n}', { n: remaining })}
          </Btn>
        )}
        <div className="cp-spacer" />
        <Btn kind="primary" onClick={onClose}>{t('Done')}</Btn>
      </>}>
      <p className="cp-hint" style={{ marginTop: 0 }}>
        {t('Adding one creates a catalog entry bound to this provider. It behaves like any other entry afterwards, so you can rename, hide, or delete it.')}
      </p>
      <Skel when={state.loading}><SkelRows count={5} /></Skel>
      {state.error && <div className="cp-err">{state.error}</div>}
      {bulkError && <div className="cp-err">{bulkError}</div>}
      {!state.loading && !state.error && state.list.length === 0 && (
        <Empty icon={Cube} title={t('Nothing reported')}>{t('The backend answered but listed no models.')}</Empty>
      )}
      {state.list.length > 0 && (
        <Table scroll head={[{ label: t('Model id'), mono: true }, ...(withCaps ? [{ label: t('Supports') }] : []), { label: '', fit: true }]}>
          {state.list.map(x => (
            <tr key={x.id}>
              <td className="mono"><span className="cp-logo-row"><Logo name={x.id} />{x.id}</span></td>
              {withCaps && <td><Caps caps={x.caps} /></td>}
              <td className="acts">
                {x.added
                  ? <Badge tone="good">{t('added')}</Badge>
                  : <Btn size="sm" disabled={x.busy || !!bulk} onClick={() => add(x.id)}>{x.busy ? t('Adding…') : t('Add')}</Btn>}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Dialog>
  );
}

export default function ProvidersSection() {
  const { catalog, confirm } = useAdmin();
  const { providers, providerTypes, models, patchProvider, addProvider, removeProvider, probeProvider, probe, reload } = catalog;
  const [discover, setDiscover] = useState(null);

  function changeType(p, type) {
    const was = providerTypes[p.type] || {};
    const next = providerTypes[type] || {};
    const patch = { type };
    if (!p.base_url || p.base_url === was.defaultBaseUrl) patch.base_url = next.defaultBaseUrl || '';
    if (!p.name || p.name === was.label) patch.name = next.label || p.name;
    patchProvider(p.id, patch);
  }

  function del(p) {
    confirm({
      title: t('Delete connection'),
      message: t('Models bound to this connection will have no backend to run through until you point them somewhere else.'),
      confirm: t('Delete connection'),
      onConfirm: () => removeProvider(p.id)
    });
  }

  if (providers.length === 0) {
    return (
      <Empty icon={Sliders} title={t('No connections')}
        actions={<Btn kind="primary" onClick={addProvider}><Plus /> {t('Add connection')}</Btn>}>
        {t('A connection is one base URL the server talks to. Every model in the catalog runs through one.')}
      </Empty>
    );
  }

  return (
    <>
      {providers.map((p, i) => {
        const type = providerTypes[p.type] || {};
        const state = probe[p.id];
        const attached = models.filter(m => (m.provider_id || providers[0]?.id) === p.id).length;
        return (
          <Card key={p.id}
            title={<span className="cp-logo-row"><Logo name={p.type} size={18} />{p.name || t('Connection {n}', { n: i + 1 })}</span>}
            sub={t('{type} · {n} models bound', { type: type.label || p.type, n: attached })}
            actions={<>
              {state && !state.busy && (state.ok
                ? <Badge tone="good">{t('reachable · {n} models', { n: state.count })}</Badge>
                : <Badge tone="bad">{state.error}</Badge>)}
              <Btn size="sm" disabled={state?.busy} onClick={() => probeProvider(p.id)}>
                {state?.busy ? t('Testing…') : t('Test')}
              </Btn>
              <Btn size="sm" onClick={() => setDiscover(p.id)}><Cube /> {t('Discover')}</Btn>
              <IconBtn kind="danger" label={t('Delete connection')} disabled={providers.length <= 1}
                onClick={() => del(p)}><Trash /></IconBtn>
            </>}>
            <Fields cols={2}>
              <Field label={t('Name')}>
                <Input value={p.name || ''} placeholder={t('local')}
                  onChange={(e) => patchProvider(p.id, { name: e.target.value })} />
              </Field>
              <Field label={t('Type')} hint={t('Decides which request shape and endpoints the server uses.')}>
                <Select value={p.type} onChange={(v) => changeType(p, v)} label={t('Type')}
                  options={Object.entries(providerTypes).map(([k, v]) => ({ value: k, label: v.label }))} />
              </Field>
              <Field label={t('Base URL')} hint={t('No trailing slash. The server appends the endpoint path itself.')}>
                <Input mono value={p.base_url || ''} placeholder={type.defaultBaseUrl || ''}
                  onChange={(e) => patchProvider(p.id, { base_url: e.target.value })} />
              </Field>
              <KeyField p={p} optional={!!type.keyOptional} onSave={(patch) => patchProvider(p.id, patch)} />
            </Fields>
            {state?.engine?.ok && <Engine e={state.engine} />}
          </Card>
        );
      })}

      <Acts>
        <Btn onClick={addProvider}><Plus /> {t('Add connection')}</Btn>
      </Acts>

      {discover && <Discover providerId={discover} onClose={() => setDiscover(null)} onAdded={reload} />}
    </>
  );
}