export function isExternalUrl(url, origin = window.location.origin) {
  try {
    const target = new URL(url, origin);
    return /^https?:$/.test(target.protocol) && target.origin !== origin;
  } catch { return false; }
}