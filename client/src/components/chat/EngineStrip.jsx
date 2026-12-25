import { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge } from '../ui/icons.jsx';
import { t, fmtNumber } from '../../i18n.jsx';

const num = (n) => fmtNumber(Number(n || 0));
const rate = (n) => {
  const v = Number(n || 0);
  if (!v) return '-';
  return (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10) + ' tok/s';
};

function Sparkline({ points }) {
  if (points.length < 3) return null;
  const max = Math.max(...points, 1);
  const w = 54, h = 14;
  const step = w / (points.length - 1);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(h - (p / max) * (h - 2) - 1).toFixed(1)}`).join(' ');
  return (
    <svg className="es-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export default function EngineStrip({ telemetry, streaming, route }) {
  const [show, setShow] = useState(false);
  const [history, setHistory] = useState([]);
  const [last, setLast] = useState(null);
  const stopLift = useRef(null);
  useEffect(() => {
    if (!streaming || !telemetry) return;
    const v = Number(telemetry.tps || 0);
    if (!v) return;
    setHistory(h => (h.length > 47 ? [...h.slice(-47), v] : [...h, v]));
  }, [telemetry, streaming]);
  useEffect(() => { if (streaming) setHistory([]); }, [streaming]);
  useEffect(() => { if (telemetry) setLast(telemetry); }, [telemetry]);
  useEffect(() => {
    if (streaming && telemetry) { setShow(true); return; }
    if (!telemetry) { setShow(false); return; }
    const timer = setTimeout(() => setShow(false), 5000);
    return () => clearTimeout(timer);
  }, [streaming, telemetry]);

  const shown = show && !!telemetry;
  const data = telemetry || last;
  const trackLift = useCallback((strip) => {
    stopLift.current?.();
    stopLift.current = null;
    const host = strip?.parentElement?.parentElement;
    if (!host) return;
    const sync = () => host.style.setProperty('--es-lift', strip.offsetHeight + 12 + 'px');
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(strip);
    stopLift.current = () => { observer.disconnect(); host.style.removeProperty('--es-lift'); };
  }, []);
  if (!data) return <div className="es-slot" aria-hidden="true" />;

  const { tps, promptTps, promptTokens, genTokens, ctx } = data;
  const used = (promptTokens || 0) + (genTokens || 0);
  const pct = ctx > 0 ? Math.min(100, Math.round((used / ctx) * 1000) / 10) : 0;
  const level = pct >= 90 ? ' danger' : pct >= 75 ? ' warn' : '';
  return (
    <div className={'es-slot' + (shown ? ' open' : '')}>
      <div ref={trackLift} className={'engine-strip' + (streaming ? '' : ' final')} role="status" aria-live="off">
      <span className="es-icon"><Gauge style={{ width: 13 }} /></span>
      {route && (
        <span className="es-stat es-route" data-tip={route.via ? t('Chosen by {hub} because of: {via}', { hub: route.hubName, via: route.via }) : t('Chosen by {hub}', { hub: route.hubName })}>
          <span className="es-label">{t('via')}</span> {route.modelName}
        </span>
      )}
      <span className="es-stat es-tps">
        <strong>{rate(tps)}</strong>
        <Sparkline points={history} />
      </span>
      {promptTps > 0 && (
        <span className="es-stat" data-tip={t('Prompt evaluation speed')}>
          <span className="es-label">{t('prompt')}</span> {rate(promptTps)}
        </span>
      )}
      <span className="es-stat" data-tip={t('Tokens generated in this response')}>
        <span className="es-label">{t('out')}</span> {num(genTokens)}
      </span>
      {ctx > 0 && (
        <span className={'es-stat es-ctx' + level} data-tip={t('Context used of the loaded window')}>
          <span className="es-label">{t('ctx')}</span>
          <span className="es-bar"><span className="es-fill" style={{ width: pct + '%' }} /></span>
          {pct}%
        </span>
      )}
      </div>
    </div>
  );
}