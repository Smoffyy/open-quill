import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { writingVisual } from './visual.js';

export function revealChunk(remaining, instant) {
  if (remaining <= 0) return 0;
  if (instant) return remaining;
  if (remaining > 1200) return Math.ceil(remaining / 3);
  if (remaining > 240) return Math.ceil(remaining / 6);
  return Math.min(remaining, Math.max(2, Math.ceil(remaining / 9)));
}

export function revealPeriod(ms) {
  return Math.max(8, Math.min(100, ms || 0));
}

export const BATCH_MS = 90;

export function hasMarker(text) {
  return text.indexOf('[[OQR:') !== -1 || text.indexOf('[[OQT:') !== -1;
}

const PHASE_STATIC = 'static';

export function useTurnStream(opts = {}) {
  const [content, setContent] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [segs, setSegs] = useState(null);
  const [phase, setPhase] = useState(PHASE_STATIC);
  const [streaming, setStreaming] = useState(false);
  const [queued, setQueued] = useState(false);

  const target = useRef('');
  const targetReason = useRef('');
  const shown = useRef(0);
  const donePending = useRef(false);
  const assistantId = useRef(null);
  const modelId = useRef(null);
  const timer = useRef(null);
  const streamingRef = useRef(false);
  const queuedRef = useRef(false);
  useEffect(() => { streamingRef.current = streaming; }, [streaming]);
  useEffect(() => { queuedRef.current = queued; }, [queued]);
  useEffect(() => { shown.current = content.length; }, [content]);

  const animate = useRef(!!opts.animate);
  const batch = useRef(!!opts.batch);
  const speed = useRef(opts.speedMs || 0);
  animate.current = !!opts.animate;
  batch.current = !!opts.batch;
  speed.current = opts.speedMs || 0;

  const cb = useRef(opts);
  cb.current = opts;

  const stopTimer = useCallback(() => {
    clearInterval(timer.current);
    timer.current = null;
    cb.current.onFollowStop?.();
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    cb.current.onFollowStart?.();
    timer.current = setInterval(() => {
      const full = target.current;
      if (shown.current >= full.length) {
        if (donePending.current) cb.current.onRevealComplete?.();
        return;
      }
      if (!animate.current) {
        shown.current = full.length;
        setContent(full);
        return;
      }
      const instant = speed.current <= 0 || writingVisual(full);
      setContent(prev => {
        const next = full.slice(0, prev.length + revealChunk(full.length - prev.length, instant));
        shown.current = next.length;
        return next;
      });
    }, animate.current ? revealPeriod(speed.current) : BATCH_MS);
  }, [stopTimer]);

  const begin = useCallback(({ messageId, modelId: mid, content: from = '', reasoning: fromReason = '', segs: fromSegs = null }) => {
    target.current = from;
    targetReason.current = fromReason;
    donePending.current = false;
    shown.current = from.length;
    assistantId.current = messageId;
    modelId.current = mid;
    setContent(from); setReasoning(fromReason); setSegs(fromSegs ? fromSegs.slice() : null);
    setPhase('generating'); setStreaming(true); setQueued(false);
    startTimer();
  }, [startTimer]);

  const pushContent = useCallback((full, delta) => {
    target.current = full;
    setPhase('generating');
    if (hasMarker(delta)) {
      shown.current = full.length;
      setContent(full);
      return true;
    }
    if (!animate.current && !batch.current) {
      setContent(full);
      shown.current = full.length;
    }
    return false;
  }, []);

  const pushReasoning = useCallback((full) => {
    targetReason.current = full;
    setReasoning(full);
    if (!target.current) setPhase('thinking');
  }, []);

  const setSegments = useCallback((list) => { setSegs(list); setPhase('thinking'); }, []);

  const restore = useCallback((rec, fallbackModelId) => {
    target.current = rec.content;
    targetReason.current = rec.reasoning;
    assistantId.current = rec.assistantId;
    modelId.current = rec.model_id || fallbackModelId;
    donePending.current = false;
    shown.current = rec.content.length;
    setContent(rec.content);
    setReasoning(rec.reasoning);
    setSegs(rec.reasonSegs ? rec.reasonSegs.slice() : null);
    setPhase(rec.phase === 'thinking' ? 'thinking' : 'generating');
    setStreaming(true);
    setQueued(rec.phase === 'queued');
    startTimer();
  }, [startTimer]);

  const clear = useCallback(() => {
    stopTimer();
    target.current = '';
    targetReason.current = '';
    donePending.current = false;
    shown.current = 0;
    setContent(''); setReasoning(''); setSegs(null);
    setStreaming(false); setQueued(false); setPhase(PHASE_STATIC);
  }, [stopTimer]);

  const markDone = useCallback(() => {
    donePending.current = true;
    if (animate.current || batch.current) return shown.current >= target.current.length;
    return true;
  }, []);

  const commit = useCallback(() => {
    stopTimer();
    const out = {
      content: target.current,
      reasoning: targetReason.current,
      assistantId: assistantId.current,
      modelId: modelId.current
    };
    target.current = '';
    targetReason.current = '';
    donePending.current = false;
    shown.current = 0;
    setStreaming(false); setPhase(PHASE_STATIC); setQueued(false);
    setContent(''); setReasoning(''); setSegs(null);
    return out;
  }, [stopTimer]);

  return useMemo(() => ({
    content, reasoning, segs, phase, streaming, queued,
    streamingRef, queuedRef, assistantId, modelId,
    donePending,
    setQueued, setPhase,
    begin, pushContent, pushReasoning, setSegments, restore, clear, markDone, commit,
    stopTimer, startTimer
  }), [content, reasoning, segs, phase, streaming, queued,
       begin, pushContent, pushReasoning, setSegments, restore, clear, markDone, commit, stopTimer, startTimer]);
}