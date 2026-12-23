import { Terminal } from '../ui/icons.jsx';
import { t } from '../../i18n.jsx';

function describe({ commands, internet, trusted }) {
  if (commands === 'isolated') {
    return {
      label: t('Isolated commands'),
      tip: internet
        ? t('Commands run in a separate box that cannot reach this server or other sessions. It can use the internet.')
        : t('Commands run in a separate box that cannot reach this server, other sessions or the internet.')
    };
  }
  if (commands === 'direct') {
    return {
      label: t('Commands on this server'),
      tip: trusted
        ? t('An owner lets you run commands directly on this server. They can reach everything on it, so check what the assistant runs.')
        : t('You own this server, so commands run directly on it.')
    };
  }
  return { label: t('Files only'), tip: t('Commands cannot run for your account on this server. The assistant can still create and edit files.') };
}

export default function CommandAccess({ access, className }) {
  if (!access) return null;
  const { label, tip } = describe(access);
  return <span className={className} data-tip={tip}><Terminal aria-hidden="true" /><span>{label}</span></span>;
}