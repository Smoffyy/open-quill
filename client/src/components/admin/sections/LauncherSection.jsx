import { useAdmin } from '../store.jsx';
import { Card, Input, Btn, IconBtn, Acts, Table, Empty, Switch } from '../ui.jsx';
import { GlyphPicker } from '../media.jsx';
import { Plus, Trash, Chat } from '../../ui/icons.jsx';
import { t, fmtDate } from '../../../i18n.jsx';
import { SEASON_ICONS, SEASON_NAMES, SEASON_NOTES } from '../../chat/seasonlabels.js';
import { SEASONS, nextDates } from '../../../lib/seasons/calendar.js';
import { HOME_PATH } from '../../../lib/route.js';

const MAX_PROMPTS = 8;

function seasonDates(season, today) {
  const { start, end } = nextDates(season, today);
  const day = (date) => fmtDate(date, { month: 'short', day: 'numeric' });
  return start.getTime() === end.getTime() ? day(start) : t('{start} to {end}', { start: day(start), end: day(end) });
}

function SeasonsCard({ config, setConfig }) {
  const { seasonalEffects: enabled, seasonalHidden: hidden } = config;
  const today = new Date();
  const toggle = (id) => setConfig(c => ({
    ...c, seasonalHidden: hidden.includes(id) ? hidden.filter(x => x !== id) : [...hidden, id]
  }));
  return (
    <Card title={t('Seasonal effects')} flush
      sub={t('Small scenes and holiday greetings on the new chat screen. Members can turn them off for themselves, and they never play for anyone whose device asks for reduced motion.')}
      actions={<Switch on={enabled} label={t('Seasonal effects')} onToggle={() => setConfig(c => ({ ...c, seasonalEffects: !enabled }))} />}>
      <Table head={[{ label: t('Season') }, { label: t('Dates') }, { label: t('On'), fit: true }, { label: '', fit: true }]}>
        {SEASONS.map(season => {
          const Icon = SEASON_ICONS[season.id];
          const name = t(SEASON_NAMES[season.id]);
          return (
            <tr key={season.id}>
              <td><div className="cp-season"><Icon aria-hidden="true" /><div><b>{name}</b><span>{t(SEASON_NOTES[season.id])}</span></div></div></td>
              <td className="dim">{seasonDates(season, today)}</td>
              <td className="fit"><Switch on={enabled && !hidden.includes(season.id)} disabled={!enabled} label={name} onToggle={() => toggle(season.id)} /></td>
              <td className="acts">
                <Acts end>
                  <Btn size="sm" aria-label={t('Preview {name}', { name })} onClick={() => window.open(HOME_PATH + '?season=' + season.id, '_blank')}>{t('Preview')}</Btn>
                </Acts>
              </td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}

export default function LauncherSection() {
  const { workspace } = useAdmin();
  const { config, setConfig } = workspace;
  const prompts = config.quickPrompts || [];

  const editGreeting = (i, v) => setConfig(c => ({ ...c, greetings: c.greetings.map((x, j) => (j === i ? v : x)) }));
  const dropGreeting = (i) => setConfig(c => {
    const next = c.greetings.filter((_, j) => j !== i);
    return { ...c, greetings: next.length ? next : [''] };
  });
  const editPrompt = (i, patch) => setConfig(c => ({
    ...c, quickPrompts: c.quickPrompts.map((x, j) => (j === i ? { ...x, ...patch } : x))
  }));
  const dropPrompt = (i) => setConfig(c => ({ ...c, quickPrompts: c.quickPrompts.filter((_, j) => j !== i) }));

  return (
    <>
      <Card title={t('Greetings')} flush
        sub={t('One is picked at random each time the new chat screen opens. Leave a single entry for a fixed greeting.')}
        actions={<Btn size="sm" onClick={() => setConfig(c => ({ ...c, greetings: [...c.greetings, ''] }))}>
          <Plus /> {t('Add')}
        </Btn>}>
        <Table head={[{ label: t('Text') }, { label: '', fit: true }]}>
          {config.greetings.map((g, i) => (
            <tr key={i}>
              <td>
                <Input value={g} placeholder={t('How can I help you?')} aria-label={t('Text')}
                  onChange={(e) => editGreeting(i, e.target.value)} />
              </td>
              <td className="acts">
                <Acts end>
                  <IconBtn kind="danger" label={t('Remove')} onClick={() => dropGreeting(i)}><Trash /></IconBtn>
                </Acts>
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t('Starter prompts')} flush
        sub={t('Buttons under the message box on the new chat screen. Selecting one sends its prompt immediately. Up to {n}.', { n: MAX_PROMPTS })}
        actions={prompts.length < MAX_PROMPTS
          ? <Btn size="sm" onClick={() => setConfig(c => ({ ...c, quickPrompts: [...(c.quickPrompts || []), { icon: 'none', label: '', prompt: '' }] }))}>
            <Plus /> {t('Add')}
          </Btn>
          : null}>
        {prompts.length === 0
          ? <Empty icon={Chat} title={t('No starter prompts')}>{t('Without any, the new chat screen shows the greeting and the message box alone.')}</Empty>
          : (
            <Table head={[
              { label: t('Glyph'), fit: true },
              { label: t('Label'), width: '180px' },
              { label: t('Prompt sent') },
              { label: '', fit: true }
            ]}>
              {prompts.map((q, i) => (
                <tr key={i}>
                  <td className="fit"><GlyphPicker value={q.icon || 'none'} onPick={(icon) => editPrompt(i, { icon })} /></td>
                  <td>
                    <Input value={q.label || ''} placeholder={t('Label')} aria-label={t('Label')}
                      onChange={(e) => editPrompt(i, { label: e.target.value })} />
                  </td>
                  <td>
                    <Input value={q.prompt || ''} placeholder={t('The full prompt this button sends')} aria-label={t('Prompt sent')}
                      onChange={(e) => editPrompt(i, { prompt: e.target.value })} />
                  </td>
                  <td className="acts">
                    <Acts end>
                      <IconBtn kind="danger" label={t('Remove')} onClick={() => dropPrompt(i)}><Trash /></IconBtn>
                    </Acts>
                  </td>
                </tr>
              ))}
            </Table>
          )}
      </Card>

      <SeasonsCard config={config} setConfig={setConfig} />
    </>
  );
}