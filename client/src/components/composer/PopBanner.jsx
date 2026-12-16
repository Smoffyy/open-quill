import { useState, useEffect, useRef } from 'react';

const POP_MS = 300;

export function usePresence(show) {
  const [mounted, setMounted] = useState(show);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (show) {
      setMounted(true);
      let inner = 0;
      const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setOpen(true)); });
      return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
    }
    setOpen(false);
    const id = setTimeout(() => setMounted(false), POP_MS);
    return () => clearTimeout(id);
  }, [show]);
  return { mounted, open };
}

export default function PopBanner({ show, children }) {
  const { mounted, open } = usePresence(show);
  const last = useRef(children);
  if (show) last.current = children;
  if (!mounted) return null;
  return <div className={'banner-pop' + (open ? ' open' : '')}><div className="banner-pop-in">{last.current}</div></div>;
}