import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.js';
import { diffLines, stableLineDiff, collapseRuns } from '../../lib/artifacts.js';
import { t } from '../../i18n.jsx';

export function Counts({ adds, dels }) {
  if (!adds && !dels) return null;
  return (
    <span className="cx-counts">
      {adds > 0 && <span className="add">+{adds}</span>}
      {dels > 0 && <span className="del">−{dels}</span>}
    </span>
  );
}

function diffRows(before, after) {
  const a = String(before ?? '').split('\n');
  const b = String(after ?? '').split('\n');
  const rows = (before ? diffLines(a, b) : null) || stableLineDiff(before ? a : [], b);
  return collapseRuns(rows, 3);
}

function DiffRows({ rows }) {
  return (
    <div className="cx-diff">
      {rows.map((r, i) => r.fold
        ? <div key={r.key || i} className="cx-diff-fold">{t('{n} unchanged lines', { n: r.count })}</div>
        : (
          <div key={r.key || i} className={'cx-diff-line ' + r.type}>
            <span className="cx-diff-sign">{r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' '}</span>
            <span className="cx-diff-text">{r.text || ' '}</span>
          </div>
        ))}
    </div>
  );
}

export function TextDiff({ before, after }) {
  const rows = useMemo(() => diffRows(before, after), [before, after]);
  return <DiffRows rows={rows} />;
}

export default function CodeDiff({ chatId, path, from, to }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let on = true;
    const base = '/api/chats/' + chatId + '/file?path=' + encodeURIComponent(path);
    const before = from > 0 ? api.get(base + '&v=' + from) : Promise.resolve({ text: '' });
    Promise.all([api.get(base + (to ? '&v=' + to : '')), before])
      .then(([now, prev]) => {
        if (!on) return;
        if (now.text == null) { setState({ binary: true }); return; }
        setState({ rows: diffRows(prev.text, now.text) });
      })
      .catch(() => { if (on) setState({ error: true }); });
    return () => { on = false; };
  }, [chatId, path, from, to]);
  if (!state) return <div className="cx-out muted">{t('Loading…')}</div>;
  if (state.error) return <div className="cx-out muted">{t('This version is no longer available.')}</div>;
  if (state.binary) return <div className="cx-out muted">{t('Binary file')}</div>;
  return <DiffRows rows={state.rows} />;
}