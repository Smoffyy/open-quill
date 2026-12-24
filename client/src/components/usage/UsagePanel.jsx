import { useState } from 'react';
import { api } from '../../lib/api.js';
import { askConfirm } from '../../lib/confirm.js';
import { notify } from '../../lib/notify.js';
import { limitsOf, setUsage, useUsage } from '../../lib/usage.js';
import { t, fmtCurrency } from '../../i18n.jsx';
import { Gift, X } from '../ui/icons.jsx';
import UsageLimits from './UsageLimits.jsx';
import { factorText, whenText } from './usagetext.js';

const DISMISSED = 'oq-usage-banner';

function seen(key) {
  try { return localStorage.getItem(DISMISSED) === key; } catch { return false; }
}

async function claim() {
  const ok = await askConfirm({ title: t('Use your free reset now?'), message: t('Your current limits go back to zero. You can only do this once.'), confirm: t('Reset for free') });
  if (!ok) return;
  try {
    setUsage(await api.post('/api/me/usage-reset', {}));
    notify(t('Your usage has been reset.'), { kind: 'success' });
  } catch (e) { notify(e.message, { kind: 'error' }); }
}

function boostText(boost) {
  if (boost.text) return boost.text;
  const amount = factorText(boost.factor);
  return boost.endsAt ? t('Your usage goes {amount} as far until {when}.', { amount, when: whenText(boost.endsAt) }) : t('Your usage goes {amount} as far.', { amount });
}

function UsageBanner({ boost, gift }) {
  const key = [boost?.title, boost?.factor, boost?.endsAt, gift?.id].join('|');
  const [closed, setClosed] = useState(() => seen(key));
  if (closed || (!boost && !gift)) return null;
  const close = () => {
    try { localStorage.setItem(DISMISSED, key); } catch {}
    setClosed(true);
  };
  return (
    <div className="ul-banner">
      <div className="ul-banner-text">
        <h3>{boost ? boost.title || t('{amount} usage', { amount: factorText(boost.factor) }) : t('A free reset for you')}</h3>
        {boost && <p>{boostText(boost)}</p>}
        {gift && <p>{t('Use your free reset by {when} to set your limits back to zero.', { when: whenText(gift.expiresAt) })}</p>}
        {gift && <button type="button" className="btn primary" onClick={claim}>{t('Reset for free')}</button>}
      </div>
      <Gift className="ul-banner-art" aria-hidden="true" />
      <button type="button" className="ul-banner-close" onClick={close} aria-label={t('Dismiss')} data-tip={t('Dismiss')}><X /></button>
    </div>
  );
}

function Extra({ title, sub, children }) {
  return (
    <div className="ul-extra">
      <div className="ul-head"><span className="ul-name">{title}</span><span className="ul-sub">{sub}</span></div>
      {children}
    </div>
  );
}

export default function UsagePanel() {
  const usage = useUsage();
  if (!usage) return null;
  if (!limitsOf(usage).length) return <div className="muted-note ul-none">{t('Your account has no usage limit.')}</div>;
  const { boost, gift } = usage;
  return (
    <>
      <UsageBanner key={[boost?.endsAt, gift?.id].join('|')} boost={boost} gift={gift} />
      <UsageLimits usage={usage} />
      {boost && (
        <Extra title={boost.title || t('Extra usage')} sub={boost.endsAt ? t('Ends {when}', { when: whenText(boost.endsAt) }) : t('No end date')}>
          <span className="ul-extra-value">{t('{amount} as far', { amount: factorText(boost.factor) })}{boost.saved > 0 && <small>{t('{amount} covered this month', { amount: fmtCurrency(boost.saved) })}</small>}</span>
        </Extra>
      )}
      {gift && (
        <Extra title={t('Free reset')} sub={t('Expires {when}', { when: whenText(gift.expiresAt) })}>
          <button type="button" className="btn" onClick={claim}>{t('Reset for free')}</button>
        </Extra>
      )}
    </>
  );
}