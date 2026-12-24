import { t } from '../../i18n.jsx';
import { Gauge } from '../ui/icons.jsx';
import { resetText } from './usagetext.js';
import { useNow } from './UsageLimits.jsx';

export default function LimitNote({ hit }) {
  const now = useNow();
  return (
    <div className="limit-note" role="note">
      <Gauge aria-hidden="true" />
      <span>{t('Wrapped up early at your usage limit.')} {hit.resetsAt > now ? resetText(hit.resetsAt, now) + '.' : t('You can continue it now.')}</span>
    </div>
  );
}