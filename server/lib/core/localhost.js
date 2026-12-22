export const LOCAL_HOST = String(process.env.LOCALHOST_ADDRESS || '').trim() || 'localhost';

const LOOPBACK = /^(\w+:\/\/(?:[^/?#@]*@)?)(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])(?=[:/?#]|$)/i;

export function hostAddress(url, host = LOCAL_HOST) {
  const text = String(url || '');
  return host === 'localhost' ? text : text.replace(LOOPBACK, (_, start) => start + host);
}