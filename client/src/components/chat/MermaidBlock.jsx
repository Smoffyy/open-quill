import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import CodeBlock from './CodeBlock.jsx';
import { SegSlide } from '../ui/controls.jsx';
import { isDarkMode, renderMermaid, subscribeThemeMode } from '../../lib/mermaid.js';
import { t } from '../../i18n.jsx';

const RENDER_DELAY = 400;

function MermaidBlock({ code, pending }) {
  const dark = useSyncExternalStore(subscribeThemeMode, isDarkMode, () => true);
  const blockRef = useRef(null);
  const started = useRef(false);
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState('diagram');

  useEffect(() => {
    if (pending) return;
    let alive = true;
    const timer = setTimeout(() => {
      started.current = true;
      const font = blockRef.current ? getComputedStyle(blockRef.current).fontFamily : undefined;
      renderMermaid(code, dark, font)
        .then(out => { if (alive) { setSvg(out); setFailed(false); } })
        .catch(() => { if (alive) setFailed(true); });
    }, started.current ? RENDER_DELAY : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [code, dark, pending]);

  const showDiagram = view === 'diagram' && svg;
  let body;
  if (showDiagram) body = <div className="diagram-svg" role="img" aria-label={t('Mermaid diagram')} dangerouslySetInnerHTML={{ __html: svg }} />;
  else if (!svg && !failed) body = <div className="diagram-svg diagram-wait" role="status"><span className="shimmer">{t('Drawing diagram…')}</span></div>;
  else body = <CodeBlock lang="mermaid" code={code} />;

  return (
    <div className="diagram-block" ref={blockRef}>
      <div className="diagram-bar">
        <span className="diagram-label">{t('Diagram')}</span>
        {failed && <span className="diagram-note">{svg ? t('Showing the last version that could be drawn.') : t('This diagram could not be drawn.')}</span>}
        {svg && (
          <SegSlide label={t('View')} className="diagram-view" value={showDiagram ? 'diagram' : 'code'} onPick={setView}
            options={[{ v: 'diagram', label: t('Diagram') }, { v: 'code', label: t('Code') }]} />
        )}
      </div>
      {body}
    </div>
  );
}

export default React.memo(MermaidBlock);