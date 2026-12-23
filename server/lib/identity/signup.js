import crypto from 'crypto';
import { db, getSetting } from '../../db.js';
import { rateLimiter } from '../net/ratelimit.js';

export const SIGNUP_POLICIES = ['open', 'approval', 'closed'];
const DEFAULT_POLICY = 'approval';
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_DOMAINS = 100;
const SIGNUPS_PER_HOUR = 30;
const MAX_SIGNUPS_PER_HOUR = 10000;
const takeSignup = rateLimiter({ windowMs: 60 * 60 * 1000, maxKeys: 50000 });

export function signupPolicy() {
  const v = getSetting('auth_signup_policy', DEFAULT_POLICY);
  return SIGNUP_POLICIES.includes(v) ? v : DEFAULT_POLICY;
}

export function signupDomains() {
  const v = getSetting('auth_signup_domains', []);
  return Array.isArray(v) ? v : [];
}

export function signupsPerHour() {
  return Number(getSetting('auth_signup_per_hour', SIGNUPS_PER_HOUR)) || 0;
}

export function cleanSignupsPerHour(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(MAX_SIGNUPS_PER_HOUR, Math.max(0, n)) : SIGNUPS_PER_HOUR;
}

export function signupAllowedFrom(network) {
  const limit = signupsPerHour();
  return !limit || takeSignup(network, limit);
}

export function cleanDomains(list) {
  const raw = Array.isArray(list) ? list : String(list || '').split(/[\s,]+/);
  const out = raw.map(d => String(d || '').trim().toLowerCase().replace(/^@/, '')).filter(d => DOMAIN.test(d));
  return [...new Set(out)].slice(0, MAX_DOMAINS);
}

export function domainAllowed(email) {
  const domains = signupDomains();
  if (!domains.length) return true;
  const domain = String(email || '').slice(String(email || '').lastIndexOf('@') + 1).toLowerCase();
  return domains.includes(domain);
}

let setup = null;

export function setupToken() {
  if (db.users.count() !== 0) return null;
  if (!setup) setup = String(process.env.OPEN_QUILL_SETUP_TOKEN || '').trim() || crypto.randomBytes(18).toString('base64url');
  return setup;
}

export function setupTokenMatches(value) {
  const want = setupToken();
  if (!want) return false;
  const digest = (v) => crypto.createHash('sha256').update(String(v || '')).digest();
  return crypto.timingSafeEqual(digest(value), digest(want));
}

export function announceSetup() {
  const token = setupToken();
  if (!token) return;
  console.log(`[setup] No owner account yet. Setup token: ${token}`);
  console.log(`[setup] Enter it on the sign-in page, or open the app with ?setup=${token} at the end of its address.`);
}