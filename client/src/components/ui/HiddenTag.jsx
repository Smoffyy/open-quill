import { EyeOff } from './icons.jsx';
import { t } from '../../i18n.jsx';

export default function HiddenTag() {
  const label = t('Hidden from members');
  return <span className="hidden-tag" role="img" aria-label={label} data-tip={label}><EyeOff /></span>;
}