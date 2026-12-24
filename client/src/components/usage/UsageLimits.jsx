import { useEffect, useState } from 'react';
import { t, fmtCurrency } from '../../i18n.jsx';
import { limitsOf, elapsedShare, runsOutAt } from '../../lib/usage.js';
import { factorText, nowText, percentText, resetText, whenText } from './usagetext.js';

const TICK_MS = 30000;

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}

const at = (share) => ({ left: share * 100 + '%', transform: `translateX(-${share * 100}%)` });

function LimitRow({ limit, now, compact }) {
  const name = limit.kind === 'window' ? t('Current session') : t('This month');
  const share = elapsedShare(limit, now);
  const runsOut = runsOutAt(limit, now);
  const percent = percentText(limit);
  return (
    <div className={'ul-row ' + limit.state + (compact ? ' compact' : '')}>
      <div className="ul-head">
        <span className="ul-name">{name}{limit.factor > 1 && <span className="ul-boost">{factorText(limit.factor)}</span>}</span>
        <span className="ul-sub">{limit.resetsAt ? resetText(limit.resetsAt, now) : t('Starts with your next message')}</span>
      </div>
      <div className="ul-meter">
        <div className="ul-track" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.min(100, Math.floor(limit.fraction * 100))} aria-valuetext={percent}>
          <span className="ul-fill" style={{ width: Math.min(100, limit.fraction * 100) + '%' }} />
          {limit.factor > 1 && <span className="ul-normal" style={{ left: 100 / limit.factor + '%' }} />}
        </div>
        {share !== null && <span className="ul-now" style={{ left: share * 100 + '%' }} aria-hidden="true" />}
        {share !== null && !compact && <span className="ul-now-text" style={at(share)}>{nowText(limit, now)}</span>}
      </div>
      <span className="ul-percent">{percent}</span>
      <div className="ul-foot">
        <span>{t('{used} of {cap} used, {left} left', { used: fmtCurrency(limit.used), cap: fmtCurrency(limit.cap), left: fmtCurrency(limit.left) })}</span>
        {runsOut && <span className="ul-pace">{t('At this pace you will run out around {when}', { when: whenText(runsOut, now) })}</span>}
      </div>
    </div>
  );
}

export default function UsageLimits({ usage, compact = false }) {
  const now = useNow();
  return (
    <div className="ul-list">
      {limitsOf(usage).map(limit => <LimitRow key={limit.kind} limit={limit} now={now} compact={compact} />)}
    </div>
  );
}