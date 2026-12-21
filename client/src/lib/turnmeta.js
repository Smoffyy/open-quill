import { useCallback, useMemo, useState } from 'react';

export const NO_STEERS = Object.freeze([]);

export function useTurnMeta() {
  const [telemetry, setTelemetry] = useState(null);
  const [promptTokens, setPromptTokens] = useState(0);
  const [status, setStatus] = useState(null);
  const [steers, setSteers] = useState(NO_STEERS);
  const [route, setRoute] = useState(null);

  const reset = useCallback(() => {
    setTelemetry(null);
    setPromptTokens(0);
    setStatus(null);
    setSteers(NO_STEERS);
  }, []);

  const restore = useCallback((rec) => {
    setSteers(Array.isArray(rec && rec.steers) && rec.steers.length ? rec.steers : NO_STEERS);
    setStatus((rec && rec.status) || null);
  }, []);

  const addSteers = useCallback((notes) => {
    const list = Array.isArray(notes) ? notes : [notes];
    if (!list.length) return;
    setSteers(prev => [...prev, ...list]);
  }, []);

  return useMemo(() => ({
    telemetry, promptTokens, status, steers, route,
    setTelemetry, setPromptTokens, setStatus, setSteers, setRoute,
    reset, restore, addSteers
  }), [telemetry, promptTokens, status, steers, route, reset, restore, addSteers]);
}