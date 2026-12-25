import { t } from '../../i18n.jsx';

export default function ConfirmIdentity({ kind, busy, error, onConfirm, onCancel }) {
  const submit = (e) => {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get('proof').trim();
    if (value && !busy) onConfirm({ [kind]: value });
  };
  const label = kind === 'code' ? t('Two-factor code') : t('Password');
  return (
    <form className="confirm-identity" onSubmit={submit} noValidate>
      <div className="muted-note">{t('Confirm that it is you to continue.')}</div>
      <input name="proof" type={kind === 'code' ? 'text' : 'password'} className="short-input" autoFocus placeholder={label} aria-label={label}
        autoComplete={kind === 'code' ? 'one-time-code' : 'current-password'} inputMode={kind === 'code' ? 'numeric' : undefined}
        aria-invalid={error ? true : undefined} aria-describedby="confirm-identity-err" />
      <div id="confirm-identity-err" className="dz-err" role="alert">{error}</div>
      <div className="edit-actions">
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>{t('Cancel')}</button>}
        <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>
          {busy && <span className="btn-spin" aria-hidden="true" />}{t('Continue')}
        </button>
      </div>
    </form>
  );
}