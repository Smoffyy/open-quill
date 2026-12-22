import { useAdmin } from '../store.jsx';
import { Card, Rows, Row, ToggleRow, Fields, Field, Input, Seg, Select } from '../ui.jsx';
import { t } from '../../../i18n.jsx';

export default function QuotasSection() {
  const { workspace, catalog } = useAdmin();
  const { settings, set } = workspace;

  const num = (key, fallback, extra) => (
    <Input type="number" min="0" step="1" value={settings[key] ?? fallback}
      onChange={(e) => set(key, e.target.value)} {...extra} />
  );

  return (
    <>
      <Card title={t('Attachments')} sub={t('Ceilings on what members may attach to a message. Zero means no ceiling.')}>
        <Fields cols={2}>
          <Field label={t('Admin upload cap (MB)')}>{num('uploadLimitAdminMb', 8)}</Field>
          <Field label={t('Member upload cap (MB)')}>{num('uploadLimitUserMb', 8)}</Field>
        </Fields>
      </Card>

      <Card title={t('Sandbox storage')} sub={t('Total size a single chat’s sandbox may hold. Writes past the ceiling are refused.')}>
        <Fields cols={2}>
          <Field label={t('Admin sandbox cap (MB)')}>{num('sandboxLimitAdminMb', 1024)}</Field>
          <Field label={t('Member sandbox cap (MB)')}>{num('sandboxLimitUserMb', 256)}</Field>
        </Fields>
      </Card>

      <Card title={t('Spend caps')}
        sub={t('Monthly ceilings derived from per-model pricing. A member-specific override in Members wins over these. Zero means no cap.')}>
        <Fields cols={3}>
          <Field label={t('Member cap ($/month)')}>{num('budgetUser', 0, { step: 'any' })}</Field>
          <Field label={t('Admin cap ($/month)')}>{num('budgetAdmin', 0, { step: 'any' })}</Field>
          <Field label={t('Warn at fraction')} hint={t('The banner appears once this share of the cap is spent.')}>
            {num('budgetWarnFraction', 0.8, { min: '0.1', max: '0.99', step: '0.05' })}
          </Field>
        </Fields>
        <Rows>
          <ToggleRow label={t('Block sending at the cap')} on={!!settings.budgetEnforce}
            onToggle={() => set('budgetEnforce', !settings.budgetEnforce)}
            note={t('On, a member at or past their cap cannot send until the month rolls over. Off, the banner is advisory. Admins are never blocked either way.')} />
        </Rows>
      </Card>

      <Card title={t('Message limits')} sub={t('How many messages a member may send, new replies and edits included. Zero means no limit. Admins are never limited.')}>
        <Fields cols={2}>
          <Field label={t('Messages per minute')} hint={t('Far more than anyone types, so it only stops scripts.')}>{num('messagesPerMinute', 30, { max: '10000' })}</Field>
          <Field label={t('Messages per day')} hint={t('Counts again from zero when the server restarts.')}>{num('messagesPerDay', 0, { max: '1000000' })}</Field>
        </Fields>
      </Card>

      <Card title={t('Sessions')} sub={t('How long a sign-in survives, and how many a member may hold at once.')}>
        <Fields cols={2}>
          <Field label={t('Idle lifetime (days)')} hint={t('Activity resets the clock.')}>
            {num('sessionTtlDays', 30, { min: '1', max: '365' })}
          </Field>
          <Field label={t('Concurrent sessions')} hint={t('Oldest sessions are signed out past this. Zero means no limit.')}>
            {num('maxSessions', 0, { max: '50' })}
          </Field>
        </Fields>
      </Card>

      <Card title={t('Scheduling')} sub={t('For single-GPU hosts that can only hold one model in memory at a time.')}>
        <Rows>
          <ToggleRow label={t('Serialise across models')} on={!!settings.modelQueue}
            onToggle={() => set('modelQueue', !settings.modelQueue)}
            note={t('Requests for the same model still run together. A request for a different model waits for the current one to finish instead of forcing a swap mid-reply.')} />
        </Rows>
      </Card>

      <Card title={t('Chat titles')}
        sub={t('Names a new chat from its first exchange. On by default when every connection runs on your own machine, and off when one is metered, so a paid provider is never billed for something nobody asked for.')}>
        <Rows>
          <ToggleRow label={t('Generate titles automatically')} on={!!settings.autoTitleEnabled}
            onToggle={() => set('autoTitleEnabled', !settings.autoTitleEnabled)} />
        </Rows>
        {!!settings.autoTitleEnabled && (
          <Rows>
            <Row label={t('Route through')}
              note={t('The chatting model needs no extra setup, but a metered one is billed for every title. A dedicated model keeps the cost fixed and predictable, whichever model a chat actually uses.')}>
              <Seg value={settings.autoTitleModelMode || 'current'} label={t('Route through')}
                onChange={(v) => set('autoTitleModelMode', v)}
                options={[{ value: 'current', label: t('Chatting model') }, { value: 'specific', label: t('Dedicated model') }]} />
            </Row>
            {settings.autoTitleModelMode === 'specific' && (
              <Fields cols={2}>
                <Field label={t('Model')} hint={t('If this model is deleted, titling falls back to the chatting model.')}>
                  <Select value={settings.autoTitleModelId || ''} onChange={(v) => set('autoTitleModelId', v)} label={t('Model')}
                    options={[{ value: '', label: t('Choose a model') },
                      ...catalog.models.map(m => ({ value: m.id, label: m.display_name || m.internal_name }))]} />
                </Field>
              </Fields>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}