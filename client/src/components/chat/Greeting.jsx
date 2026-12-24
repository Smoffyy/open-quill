import { t } from '../../i18n.jsx';
import { ModelMark } from '../ui/Weave.jsx';
import { HOLIDAY_GREETINGS } from './seasonlabels.js';

function timeOfDay(hour) {
  if (hour < 5) return t('Working late');
  if (hour < 12) return t('Good morning');
  if (hour < 17) return t('Good afternoon');
  if (hour < 22) return t('Good evening');
  return t('Burning the midnight oil');
}

export default function Greeting({ greeting, holiday, userName, icon }) {
  const first = (userName || '').split(' ')[0];
  const part = holiday ? t(HOLIDAY_GREETINGS[holiday]) : timeOfDay(new Date().getHours());
  const line = greeting ? t(greeting) : (first ? part + ', ' + first : part);
  return (
    <div className="greeting">
      <ModelMark src={icon} className="greeting-icon" />
      {icon ? ' ' : null}{line}
    </div>
  );
}