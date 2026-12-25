import { ownsUpload } from '../authz/acl.js';

const UPLOAD_URL = /^\/uploads\/[A-Za-z0-9._-]+$/;

export const MAX_ATTACHMENTS = 20;

const field = (value, cap) => (typeof value === 'string' ? value.slice(0, cap) : '');

export function cleanAttachments(list, user) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const url = field(a.url, 512);
    if (!UPLOAD_URL.test(url) || url.includes('..') || !ownsUpload(user, url)) continue;
    out.push({ url, name: field(a.name, 256), type: field(a.type, 128), size: Number(a.size) || 0 });
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}