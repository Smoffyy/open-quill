import { useLayoutEffect, useState } from 'react';
import { Eye } from './icons.jsx';
import { roleLabel } from './roleLabel.jsx';
import { switchView } from '../../lib/viewas.js';
import { notify } from '../../lib/notify.js';
import { t } from '../../i18n.jsx';

export default function ViewFrame({ view }) {
  const [busy, setBusy] = useState(false);
  const active = !!view?.current;

  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-viewing', active);
    return () => document.documentElement.removeAttribute('data-viewing');
  }, [active]);

  if (!active) return null;
  const role = view.roles.find(r => r.id === view.current) || { id: view.current };

  async function leave() {
    setBusy(true);
    try { await switchView(null); }
    catch (e) {
      notify(e.message, { kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <div className="view-frame">
      <div className="view-tab" role="status">
        <Eye aria-hidden="true" />
        <span>{t('Viewing as {role}', { role: roleLabel(role.id, role.name) })}</span>
        <button type="button" onClick={leave} disabled={busy} aria-busy={busy}>{t('Exit')}</button>
      </div>
    </div>
  );
}