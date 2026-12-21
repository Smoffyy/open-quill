import { useCallback, useMemo, useRef, useState } from 'react';

export const EMPTY_CALLS = Object.freeze([]);

const FILE_WRITES = new Set(['create_file', 'str_replace', 'artifact', 'artifact_edit']);
const WHOLE_WRITES = new Set(['create_file', 'artifact']);

export function isFileWrite(live) {
  return !!(live && live.path && FILE_WRITES.has(live.tool));
}

export function fileFrom(live) {
  return { path: live.path, content: live.content || '', tool: live.tool, oldStr: live.oldStr ?? null };
}

export function mergeCall(rows, index, call) {
  if (!call || !Number.isFinite(index)) return [];
  return [...(rows || []).filter(x => x.index !== index), { index, call }].sort((a, b) => a.index - b.index);
}

export function supersededFile(prev, live) {
  if (!prev || !prev.path || !WHOLE_WRITES.has(prev.tool)) return null;
  if (live && live.path === prev.path) return null;
  return { path: prev.path, text: prev.content || '' };
}

export function useLiveTools() {
  const [file, setFile] = useState(null);
  const [call, setCall] = useState(null);
  const [calls, setCalls] = useState(EMPTY_CALLS);
  const fileRef = useRef(null);

  const setLiveFile = useCallback((f) => { fileRef.current = f; setFile(f); }, []);

  const clearFile = useCallback(() => setLiveFile(null), [setLiveFile]);

  const clear = useCallback(() => {
    fileRef.current = null;
    setFile(null);
    setCall(null);
    setCalls(EMPTY_CALLS);
  }, []);

  const apply = useCallback((live) => {
    const done = supersededFile(fileRef.current, live);
    if (isFileWrite(live)) setLiveFile(fileFrom(live));
    else if (!live) setLiveFile(null);
    setCall(live && live.tool ? { ...live } : null);
    return done;
  }, [setLiveFile]);

  const restore = useCallback((live, rows) => {
    setLiveFile(isFileWrite(live) ? fileFrom(live) : null);
    setCall(live && live.tool ? { ...live } : null);
    setCalls(Array.isArray(rows) && rows.length ? rows : EMPTY_CALLS);
  }, [setLiveFile]);

  const appendToFile = useCallback((text) => {
    const cur = fileRef.current;
    if (!cur) return;
    setLiveFile({ ...cur, content: (cur.content || '') + text });
  }, [setLiveFile]);

  const setRows = useCallback((rows) => {
    setCalls(Array.isArray(rows) && rows.length ? rows : EMPTY_CALLS);
  }, []);

  return useMemo(() => ({
    file, call, calls, fileRef,
    clear, clearFile, apply, restore, appendToFile, setRows, setCall
  }), [file, call, calls, clear, clearFile, apply, restore, appendToFile, setRows]);
}