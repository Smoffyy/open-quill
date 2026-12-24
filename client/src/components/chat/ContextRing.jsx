import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Tip from '../ui/Tip.jsx';
import UsageLimits from '../usage/UsageLimits.jsx';
import { api } from '../../lib/api.js';
import { menuStyleOf, useAnchoredMenu } from '../../lib/anchor.js';
import { limitsOf, loadUsage, useUsage } from '../../lib/usage.js';
import { t, fmtNumber } from '../../i18n.jsx';

function RingPanel({ anchorRef, context, percent, onUsage, onClose }) {
  const usage = useUsage();
  const ref = useRef(null);
  const pos = useAnchoredMenu(true, onClose, anchorRef, ref, { align: 'right', minWidth: 320 });
  return createPortal(
    <div className="popover usage-pop" ref={ref} role="dialog" aria-label={t('Usage')} style={menuStyleOf(pos)}>
      <div className={'ul-row compact' + (limitsOf(usage).length ? ' usage-pop-context' : '')}>
        <div className="ul-head"><span className="ul-name">{t('Context window')}</span></div>
        <div className="ul-meter"><div className="ul-track"><span className="ul-fill" style={{ width: percent + '%' }} /></div></div>
        <span className="ul-percent">{fmtNumber(percent)}%</span>
        <div className="ul-foot">{context}</div>
      </div>
      {limitsOf(usage).length > 0 && <UsageLimits usage={usage} compact />}
      {onUsage && <button type="button" className="usage-pop-link" onClick={() => { onClose(); onUsage(); }}>{t('View usage')}</button>}
    </div>, document.body);
}

export default function ContextRing({ chatId, modelId, revision, streaming, live, snapshot = null, onUsage, className = '' }) {
  const [data, setData] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [hover, setHover] = useState(false);
  const [shift, setShift] = useState(false);
  const [open, setOpen] = useState(false);
  const ringRef = useRef(null);
  const modelRef = useRef(modelId);
  modelRef.current = modelId;
  const forced = useRef(false);

  const wasStreaming = useRef(streaming);
  useEffect(() => {
    const replied = wasStreaming.current && !streaming;
    wasStreaming.current = streaming;
    if (!chatId) { setData(null); setBusy(false); return undefined; }
    if (streaming) return undefined;
    let on = true;
    const now = forced.current;
    forced.current = false;
    const exact = now || replied;
    const timer = setTimeout(() => {
      const id = modelRef.current || '';
      api.get('/api/chats/' + chatId + '/context?modelId=' + encodeURIComponent(id) + (exact ? '&exact=1' : ''))
        .then(d => { if (on) setData(d ? { ...d, modelId: id } : null); })
        .catch(() => { if (on) setData(null); })
        .finally(() => { if (on) setBusy(false); });
    }, now ? 0 : 350);
    return () => { on = false; clearTimeout(timer); };
  }, [chatId, revision, streaming, refresh]);

  useEffect(() => {
    if (!hover) return undefined;
    const onKey = (e) => setShift(e.shiftKey);
    const reset = () => setShift(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', reset);
    };
  }, [hover]);

  const canRefresh = !!chatId && !streaming && !busy;
  const onClick = (e) => {
    if (!e.shiftKey) {
      if (!open) loadUsage();
      setOpen(o => !o);
      return;
    }
    if (!canRefresh) return;
    forced.current = true;
    setBusy(true);
    setRefresh(n => n + 1);
  };

  const liveUsed = streaming && live && live.used > 0 ? live.used : 0;
  const fetched = data && data.modelId === (modelId || '') ? data : null;
  const current = chatId ? fetched : snapshot;
  const pending = !liveUsed && !!data && (!current || !!current.pending);
  const limit = (current && current.limit) || (live && live.limit) || 0;
  const capTokens = current && current.budget > 0 ? current.budget : limit;
  const used = liveUsed || (current ? current.used : 0);
  const pct = capTokens > 0 ? Math.min(100, Math.round((used / capTokens) * 100)) : 0;
  const summarized = current ? current.summarized || 0 : 0;
  const r = 5;
  const len = 2 * Math.PI * r;
  let label = t('Context: nothing used yet');
  if (busy) label = t('Refreshing context…');
  else if (shift && canRefresh) label = t('Shift+Click to refresh context');
  else if (pending) label = t('Send a message to load context');
  else if (capTokens > 0 && used > 0) label = t('Context: {used} of {limit} tokens ({pct}%)', { used: fmtNumber(used), limit: fmtNumber(limit), pct });
  else if (used > 0) label = t('Context: {used} tokens', { used: fmtNumber(used) });
  const context = !busy && !pending && capTokens > 0 && used > 0 ? t('{used} of {limit} tokens', { used: fmtNumber(used), limit: fmtNumber(limit) }) : label;
  if (summarized > 0 && !busy && !(shift && canRefresh)) label += ' · ' + t('{n} earlier messages summarized', { n: summarized });
  let cls = 'cx-ring';
  if (className) cls += ' ' + className;
  if (pct >= 90) cls += ' danger';
  else if (pct >= 75) cls += ' warn';
  if (open) cls += ' open';
  if (busy) cls += ' busy';

  return (
    <Tip label={open ? '' : label}>
      <button type="button" ref={ringRef} className={cls} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={onClick}
        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
        onMouseEnter={(e) => { setHover(true); setShift(e.shiftKey); }}
        onMouseMove={(e) => setShift(e.shiftKey)}
        onMouseLeave={() => { setHover(false); setShift(false); }}>
        <svg viewBox="0 0 12 12">
          <circle cx="6" cy="6" r={r} className="cx-ring-track" />
          <circle cx="6" cy="6" r={r} className="cx-ring-fill" strokeDasharray={len} strokeDashoffset={len - (len * pct) / 100} />
        </svg>
      </button>
      {open && <RingPanel anchorRef={ringRef} context={context} percent={pct} onUsage={onUsage} onClose={() => setOpen(false)} />}
    </Tip>
  );
}