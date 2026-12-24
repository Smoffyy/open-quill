import { useEffect, useState } from 'react';
import { api } from '../../../lib/api.js';
import { notify } from '../../../lib/notify.js';
import { t, fmtDateTime } from '../../../i18n.jsx';
import { Card, Rows, Row, ToggleRow, Fields, Field, Input, Area, Seg, Select, Btn, Acts, Confirm } from '../ui.jsx';

const DAY_MS = 24 * 60 * 60 * 1000;

function toInput(at) {
  if (!at) return '';
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const fromInput = (value) => (value ? new Date(value).getTime() || 0 : 0);

function LimitsCard({ settings, set, num, models }) {
  const free = models.filter(m => m.kind !== 'router' && !(Number(m.cost_in) > 0) && !(Number(m.cost_out) > 0));
  return (
    <Card title={t('Usage limits')}
      sub={t('What members may spend, worked out from the price of each model. Models without a price are free and never count. Zero means no limit.')}>
      <Fields cols={3}>
        <Field label={t('Member cap ($/month)')} hint={t('Members can have a cap of their own under Users.')}>{num('budgetUser', 0, { step: 'any' })}</Field>
        <Field label={t('Admin cap ($/month)')}>{num('budgetAdmin', 0, { step: 'any' })}</Field>
        <Field label={t('Warn at fraction')} hint={t('The banner appears once this share of the cap is spent.')}>
          {num('budgetWarnFraction', 0.8, { min: '0.1', max: '0.99', step: '0.05' })}
        </Field>
        <Field label={t('Member window limit ($)')} hint={t('A window starts with the first message and resets when its time is up.')}>{num('usageWindowUser', 0, { step: 'any' })}</Field>
        <Field label={t('Admin window limit ($)')}>{num('usageWindowAdmin', 0, { step: 'any' })}</Field>
        <Field label={t('Window length (hours)')}>{num('usageWindowHours', 5, { min: '0.25', max: '720', step: 'any' })}</Field>
      </Fields>
      <Rows>
        <ToggleRow label={t('Enforce the limits')} on={!!settings.budgetEnforce} onToggle={() => set('budgetEnforce', !settings.budgetEnforce)}
          note={t('On, a reply that reaches a limit is wrapped up, and the member can only use free models until it resets. Off, members only see a warning. Admins are never blocked.')} />
        <Row label={t('Model after the limit')} note={t('Chats switch to this model when usage runs out, and back when it resets. Only free models can be chosen.')}>
          <Select value={settings.usageFallbackModel || ''} onChange={(v) => set('usageFallbackModel', v)} label={t('Model after the limit')}
            options={[{ value: '', label: t('Let the member choose') }, ...free.map(m => ({ value: m.id, label: m.display_name || m.internal_name }))]} />
        </Row>
      </Rows>
    </Card>
  );
}

function BoostCard({ settings, set, num }) {
  const on = Number(settings.usageBoostFactor) > 1;
  return (
    <Card title={t('Usage multiplier')} sub={t('Makes usage go further for everyone for a while. At 2, a message counts half. Members see it on their Usage page.')}>
      <Fields cols={on ? 2 : 1}>
        <Field label={t('Multiplier')} hint={t('1 is off.')}>{num('usageBoostFactor', 1, { min: '1', max: '100', step: 'any' })}</Field>
        {on && (
          <Field label={t('Ends')} hint={t('Leave empty for no end date.')}>
            <Input type="datetime-local" value={toInput(settings.usageBoostEndsAt)} onChange={(e) => set('usageBoostEndsAt', fromInput(e.target.value))} />
          </Field>
        )}
      </Fields>
      {on && (
        <>
          <Fields cols={1}>
            <Field label={t('Title')} optional><Input value={settings.usageBoostTitle || ''} maxLength={80} placeholder={t('Holiday usage')} onChange={(e) => set('usageBoostTitle', e.target.value)} /></Field>
            <Field label={t('Message')} optional><Area rows={2} value={settings.usageBoostText || ''} maxLength={300} onChange={(e) => set('usageBoostText', e.target.value)} /></Field>
          </Fields>
          <Rows>
            <Row label={t('Applies to')}>
              <Seg value={settings.usageBoostCovers || 'both'} label={t('Applies to')} onChange={(v) => set('usageBoostCovers', v)}
                options={[{ value: 'both', label: t('Both limits') }, { value: 'window', label: t('Window') }, { value: 'month', label: t('Month') }]} />
            </Row>
          </Rows>
        </>
      )}
    </Card>
  );
}

function ResetCard() {
  const [gift, setGift] = useState(null);
  const [until, setUntil] = useState(() => toInput(Date.now() + 7 * DAY_MS));
  const [ask, setAsk] = useState(null);
  useEffect(() => { api.get('/api/admin/usage-gift').then(r => setGift(r.gift)).catch(() => {}); }, []);

  const run = async (work, done) => {
    try { await work(); notify(done, { kind: 'success' }); }
    catch (e) { notify(e.message, { kind: 'error' }); }
  };
  const give = () => run(async () => setGift((await api.put('/api/admin/usage-gift', { expiresAt: fromInput(until) })).gift), t('Everyone has a free reset.'));
  const withdraw = () => run(async () => { await api.del('/api/admin/usage-gift'); setGift(null); }, t('The free reset was withdrawn.'));

  return (
    <Card title={t('Usage resets')} sub={t('These take effect immediately, without publishing. Usage history is kept.')}>
      <Rows>
        <Row label={t('Reset everyone now')} note={t('Sets the month and the current window back to zero for every member.')}>
          <Btn onClick={() => setAsk({
            title: t('Reset usage for everyone?'), confirm: t('Reset everyone'),
            message: t('Every member starts again from zero, in both the month and the current window. This cannot be undone.'),
            onConfirm: () => run(() => api.post('/api/admin/usage-reset', {}), t('Usage was reset for everyone.'))
          })}>{t('Reset everyone')}</Btn>
        </Row>
        <Row wide label={t('Give a free reset')}
          note={gift ? t('Each member can use one until {when}.', { when: fmtDateTime(gift.expiresAt, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('Each member gets one reset to use when they choose, until it expires.')}>
          <Acts>
            <Input type="datetime-local" aria-label={t('Expires')} value={until} onChange={(e) => setUntil(e.target.value)} />
            <Btn onClick={give}>{gift ? t('Replace') : t('Give everyone a reset')}</Btn>
            {gift && <Btn onClick={withdraw}>{t('Withdraw')}</Btn>}
          </Acts>
        </Row>
      </Rows>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </Card>
  );
}

export default function UsageCards({ settings, set, num, models }) {
  return (
    <>
      <LimitsCard settings={settings} set={set} num={num} models={models} />
      <BoostCard settings={settings} set={set} num={num} />
      <ResetCard />
    </>
  );
}