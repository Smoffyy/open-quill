import { useEffect, useState } from 'react';
import { api } from './api.js';

export function useCodeAccess(chatId) {
  const [access, setAccess] = useState(null);
  useEffect(() => {
    let on = true;
    api.get('/api/code/access').then((r) => { if (on) setAccess(r); }).catch(() => {});
    return () => { on = false; };
  }, [chatId]);
  return access;
}