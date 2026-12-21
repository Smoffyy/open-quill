import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { VISUAL_MAX_HEIGHT, hasScripts, usesChart, visualLabel, visualTheme, withoutScripts } from '../../lib/visual.js';
import { VISUAL_DOC, chartReady, fontFaces, loadChart } from '../../lib/visualframe.js';
import { t } from '../../i18n.jsx';

const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
const THEME_ATTRS = ['data-theme', 'data-palette', 'data-layout', 'style'];

function readTheme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return visualTheme((name) => style.getPropertyValue(name).trim(), root.getAttribute('data-theme'));
}

function useHostTheme() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const update = () => setTheme(prev => {
      const next = readTheme();
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: THEME_ATTRS });
    mo.observe(document.head, { childList: true });
    return () => mo.disconnect();
  }, []);
  return theme;
}

function useChart(wanted) {
  const [source, setSource] = useState(chartReady);
  useEffect(() => {
    if (!wanted || source) return;
    let alive = true;
    loadChart().then(src => { if (alive) setSource(src); }).catch(() => { if (alive) setSource(''); });
    return () => { alive = false; };
  }, [wanted, source]);
  return source;
}

function VisualBlock({ code, pending }) {
  const frameRef = useRef(null);
  const animate = useRef(!!pending);
  const finished = useRef(null);
  const theme = useHostTheme();
  const [generation, setGeneration] = useState(0);
  const [ready, setReady] = useState(false);
  const [themed, setThemed] = useState(false);
  const [height, setHeight] = useState(0);
  const wantsChart = usesChart(code);
  const chart = useChart(wantsChart);

  useLayoutEffect(() => {
    const onMessage = (e) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data || {};
      if (d.type === 'size' && Number.isFinite(d.height)) setHeight(Math.min(VISUAL_MAX_HEIGHT, Math.max(0, d.height)));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const post = (fonts) => frameRef.current?.contentWindow?.postMessage({ type: 'theme', vars: theme.vars, scheme: theme.scheme, fonts }, '*');
    post();
    setThemed(true);
    let alive = true;
    fontFaces(theme.vars['--font-sans']).then(fonts => {
      if (alive && fonts) post(fonts);
    });
    return () => { alive = false; };
  }, [ready, theme]);

  useEffect(() => {
    if (!themed) return;
    if (finished.current != null && finished.current !== code) {
      finished.current = null;
      animate.current = false;
      setReady(false);
      setThemed(false);
      setGeneration(g => g + 1);
      return;
    }
    const scripted = hasScripts(code);
    const waiting = !pending && scripted && wantsChart && chart == null;
    const done = !pending && !waiting;
    if (done) finished.current = code;
    frameRef.current?.contentWindow?.postMessage({
      type: 'render',
      body: withoutScripts(code),
      html: done ? code : '',
      done,
      loading: waiting,
      animate: animate.current,
      libs: done && chart ? { chart } : null
    }, '*');
  }, [themed, code, pending, chart, wantsChart]);

  return (
    <div className="visual-block">
      <iframe
        key={generation}
        ref={frameRef}
        className={'visual-frame' + (animate.current ? ' grows' : '')}
        sandbox={SANDBOX}
        srcDoc={VISUAL_DOC}
        aria-label={visualLabel(code) || t('Visual')}
        referrerPolicy="no-referrer"
        onLoad={() => setReady(true)}
        style={{ height, opacity: ready ? 1 : 0.001, colorScheme: theme.scheme }}
      />
    </div>
  );
}

export default React.memo(VisualBlock);