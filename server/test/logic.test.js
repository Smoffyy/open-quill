import './isolate.js';
import { test, before, after } from 'node:test';
import { livePreview } from '../tools/preview.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeKwargs, kwargDefs, applyKwargs, resolveKwargValues, kwargPayload, oneShotKwargPayload, controlOf, defaultValueOf, isBoolPair, coerceKwargValue, isRange, clampToRange, normalizeKwarg, gateOpen, kwargVisible, replayFieldOf } from '../lib/catalog/kwargs.js';
import { parseTextToolCalls, parseArgs, toCall, cutOffOf } from '../tools/index.js';
import { classifyToolError } from '../lib/audit/toolstats.js';
import { sanitizeDocsConfig, readDocsConfig, sanitizePairs, sanitizeCards, sanitizeStrList, DOCS_DEFAULTS, docsVars } from '../lib/catalog/modeldocs.js';
import { parseParamCount, formatParamCount, modelSize, sizeLabel } from '../lib/shared/modelsize.js';
import { parseSkillFile, buildSkillFile, normalizeName, validate } from '../lib/skills/skillfile.js';
import { cleanCall, cutOffError } from '../tools/calls.js';
import { makeToolTextFilter, makeEmitter } from '../llm/emitter.js';
import { trimInTurn } from '../lib/context/convo.js';
import { scanTools } from '../lib/shared/toolproto.js';
import { cleanTags, parseTags, MAX_TAGS, MAX_TAG_LENGTH } from '../lib/chats/chattags.js';
import { isContextOverflowError } from '../lib/catalog/llamacpp.js';
import { forceAnswer, answerNudge, reasoningTail, tailChars, FORCE_ANSWER_INSTRUCTION } from '../lib/context/forceanswer.js';
import { outputReserve, shedBulk, slideWithCounter } from '../lib/context/ctxwindow.js';
import { sanitizeDoc, blankLayoutDoc, normalizeStoreForTest, docDiffCount } from '../lib/appearance/theme.js';
import { diffState, applyState, expandKeys } from '../lib/releases/changes.js';
import { winTranslate, wsKey, projectKey, isProjectKey, execTool, childEnv } from '../sandbox.js';
import { screenCommand, normalizeRel, compileSearchPattern } from '../sandbox/guard.js';
import { resolveToolName, makeToolResolver, nearestTool, SANDBOX_TOOLS } from '../tools/aliases.js';
import { isPrivateAddress, hostAllowed, installEgressGuard, connectLookup } from '../lib/net/egress.js';
import { resolveRouted, ruleMatches, routerRules, modelLabel } from '../lib/catalog/router.js';
import { playgroundHistory, sourceOf, sanitizeSuites, MAX_CONTENT, MAX_TURNS, SUITE_LIMITS } from '../lib/evals/playground.js';
import { preferredChild } from '../lib/chats/tree.js';
import { looksTextual, isDocumentName, extractDocument, decodeText, rtfText, extractPdf } from '../lib/files/extract.js';
import zlib from 'zlib';
import { releaseCandidates, parseManifest } from '../lib/core/release.js';
import { remapBrandPath, retireLegacyMark } from '../lib/appearance/brand.js';
import { badgesOf, sanitizeBadgesOff } from '../lib/shared/badges.js';
import { cleanClient, memberContext, languageName } from '../lib/prompt/memberctx.js';
import { samplingParams, parseStop } from '../llm/sampling.js';
import { PROVIDER_TYPES, isProviderType, providerSpec, isLocalType } from '../lib/catalog/providers.js';
import { sameOrigin, sameOriginGuard, requestHost } from '../lib/net/origin.js';
import { SETTING_FIELDS, coerceSetting } from '../lib/releases/settingfields.js';
import { localOnlyCsp, baseCsp } from '../lib/net/localonly.js';
import { safeUrl } from '../lib/shared/safeurl.js';
import { runQueued } from '../lib/core/queue.js';
import { isText } from '../sandbox/ignore.js';
import { openFence, seamFor, steerInstruction } from '../lib/context/steer.js';
import { wrapInstruction, limitName } from '../lib/context/wrapup.js';
import { resumeAfterLimit, LIMIT_RESUME_INSTRUCTION } from '../lib/context/resume.js';
import { createLoopGuard } from '../tools/loopguard.js';
import { stops, beginTurn, endTurn, onTurnFlush, flushTurns } from '../lib/ws/live.js';
import { historyText } from '../lib/context/history.js';
import { bash } from '../sandbox/shell.js';
import { wireToolCalls, normalizeMessages } from '../llm/wire.js';
import { unzipBuffer, zipBuffer } from '../sandbox/zip.js';
import * as sandboxFiles from '../sandbox/files.js';
import { versionOf, readVersion } from '../sandbox/meta.js';
import { resolveSafe, dirFor } from '../sandbox/paths.js';
import { lockWorkspace, unlockWorkspace, isBusy } from '../sandbox/lock.js';
import { createCapture, posixScript, FLOOD_BYTES } from '../sandbox/capture.js';
import { changesCommand } from '../lib/mcp/index.js';
import { turnChanges, undoChanges } from '../lib/files/turnchanges.js';
import { encodeRecord } from '../lib/context/records.js';
import { mcpToolName, MCP_NAME_MAX } from '../lib/mcp/index.js';
import { normalizeSchedule, nextRun, isDue } from '../lib/tasks/tasks.js';
import { changelogEntries, latestEntry, entryFor } from '../lib/core/changelog.js';
import { PassThrough } from 'node:stream';
import { pipeChatPdf } from '../lib/files/chatpdf.js';
import http from 'node:http';
import { setSetting } from '../db.js';

const asReq = (headers = {}, method = 'POST', localAddress = '10.0.0.5') =>
  ({ method, headers, socket: { localAddress } });

test('origin: Sec-Fetch-Site is believed over anything Host says', () => {
  const proxied = { host: 'localhost:3001', origin: 'http://localhost:5173' };
  assert.equal(sameOrigin(asReq({ ...proxied, 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(sameOrigin(asReq({ ...proxied, 'sec-fetch-site': 'same-site' })), false, 'a sibling subdomain or another local port is not this app');
  assert.equal(sameOrigin(asReq({ ...proxied, 'sec-fetch-site': 'none' })), true, 'typed URL or bookmark');
  assert.equal(sameOrigin(asReq({ ...proxied, 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(sameOrigin(asReq({ host: 'quill.local', origin: 'http://quill.local', 'sec-fetch-site': 'cross-site' })), false);
});

test('origin: a request from another site is not the same origin', () => {
  const host = { host: 'quill.local:3001' };
  assert.equal(sameOrigin(asReq({ ...host, origin: 'http://quill.local:3001' })), true);
  assert.equal(sameOrigin(asReq({ ...host, origin: 'https://quill.local:3001' })), true, 'scheme alone does not make it cross-site');
  assert.equal(sameOrigin(asReq({ ...host, origin: 'http://evil.example' })), false);
  assert.equal(sameOrigin(asReq({ ...host, origin: 'http://quill.local:3002' })), false, 'a different port is a different origin');
  assert.equal(sameOrigin(asReq({ ...host, origin: 'http://quill.local.evil.example' })), false, 'suffix tricks do not pass');
});

test('origin: a missing Origin is allowed but a null one is not', () => {
  const host = { host: 'quill.local:3001' };
  assert.equal(sameOrigin(asReq(host)), true);
  assert.equal(sameOrigin(asReq({ ...host, origin: '' })), true);
  assert.equal(sameOrigin(asReq({ ...host, origin: 'null' })), false);
  assert.equal(sameOrigin(asReq({ ...host, origin: 'file://' })), false);
  assert.equal(sameOrigin(asReq({ ...host, origin: 'not a url' })), false);
  assert.equal(sameOrigin(asReq({ origin: 'http://quill.local' })), false, 'no Host to compare against');
});

test('origin: the dev proxy keeps the Host, and another local app is a stranger', () => {
  const page = 'http://localhost:5173';
  assert.equal(sameOrigin(asReq({ host: 'localhost:5173', origin: page }, 'POST', '127.0.0.1')), true, 'Vite passes the Host of the page on');
  assert.equal(sameOrigin(asReq({ host: 'localhost:3001', origin: 'http://localhost:8000' }, 'POST', '127.0.0.1')), false, 'another port on this machine');
  assert.equal(sameOrigin(asReq({ host: 'localhost:3001', origin: page }, 'POST', '::1')), false);
  assert.equal(sameOrigin(asReq({ host: 'localhost:3001', origin: 'http://localhost.evil.example' }, 'POST', '127.0.0.1')), false);
});

test('origin: the guard lets safe methods through and refuses forged writes', () => {
  const run = (req) => {
    let status = 0, body = null, passed = false;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; } };
    sameOriginGuard(req, res, () => { passed = true; });
    return { status, body, passed };
  };
  const evil = { host: 'quill.local', origin: 'http://evil.example' };
  assert.equal(run(asReq(evil, 'GET')).passed, true, 'reads are not state-changing');
  assert.equal(run(asReq(evil, 'HEAD')).passed, true);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const r = run(asReq(evil, method));
    assert.equal(r.passed, false, `${method} must not reach the route`);
    assert.equal(r.status, 403);
  }
  assert.equal(run(asReq({ host: 'quill.local', origin: 'http://quill.local' }, 'POST')).passed, true);
});

test('origin: x-forwarded-host is what a proxy rewrites the host to', () => {
  assert.equal(requestHost(asReq({ host: 'internal:3001', 'x-forwarded-host': 'quill.example' })), 'quill.example');
  assert.equal(requestHost(asReq({ host: 'Quill.Local:3001' })), 'quill.local:3001');
  assert.equal(sameOrigin(asReq({ host: 'internal:3001', 'x-forwarded-host': 'quill.example', origin: 'https://quill.example' })), true);
});

test('every configurable environment variable is documented', () => {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const example = fs.readFileSync(path.join(path.dirname(root), '.env.example'), 'utf8');

  const AMBIENT = new Set(['PATH', 'Path', 'PATHEXT', 'ComSpec', 'NODE_ENV', 'DB_NAME']);
  const found = new Set();
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'data' || ent.name === 'test') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      if (!ent.name.endsWith('.js')) continue;
      for (const m of fs.readFileSync(full, 'utf8').matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) found.add(m[1]);
    }
  };
  walk(root);

  const undocumented = [...found].filter(v => !AMBIENT.has(v) && !new RegExp(`^#?\\s*${v}=`, 'm').test(example));
  assert.deepEqual(undocumented, [], `add these to .env.example: ${undocumented.join(', ')}`);
});

test('providers: an inherited property is not a provider type', () => {
  for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '']) {
    assert.equal(isProviderType(key), false, `${key} must not resolve`);
  }
  assert.equal(isProviderType('llamacpp'), true);
  assert.equal(isProviderType(null), false);
  assert.equal(providerSpec({ type: 'constructor', base_url: 'http://x:1' }).spec, PROVIDER_TYPES.llamacpp);
});

test('tools: an inherited property is not a tool alias', () => {
  for (const key of ['constructor', '__proto__', 'toString', 'valueOf']) {
    assert.equal(resolveToolName(key, true), null, `${key} must not resolve to a tool`);
  }
  assert.equal(resolveToolName('write_file'), 'create_file', 'real aliases still resolve');
});

test('kwargs: legacy effort fields migrate', () => {
  const m = { effort_enabled: 1, effort_levels: ['false', 'true'], effort_default: 'false', effort_kwarg: 'enable_thinking' };
  const defs = kwargDefs(m);
  assert.equal(defs.length, 1);
  assert.equal(defs[0].id, 'effort');
  assert.equal(defs[0].name, 'enable_thinking');
  assert.equal(applyKwargs(m, {}, false).resolved_kwargs.chat_template_kwargs.enable_thinking, false);
  assert.equal(applyKwargs(m, { effort: 'true' }, false).resolved_kwargs.chat_template_kwargs.enable_thinking, true);
});

test('kwargs: a min and a max make a range, and the range owns the value list', () => {
  const d = normalizeKwarg({ id: 'b', name: 'reasoning_budget', min: 0, max: 4096, step: 128, values: ['1', '2'], default: '512' });
  assert.equal(isRange(d), true);
  assert.equal(controlOf(d), 'range');
  assert.deepEqual(d.values, [], 'an enumerated list alongside a range would be a second source of truth');
  assert.equal(d.default, '512');
  assert.equal(d.step, 128);

  const plain = normalizeKwarg({ id: 'p', name: 'x', values: ['low', 'high'] });
  assert.equal(isRange(plain), false);
  assert.equal(plain.min, null);
  assert.equal(plain.max, null);
});

test('kwargs: a range with no usable bounds falls back to a value list', () => {
  for (const bad of [{ min: 5, max: 5 }, { min: 10, max: 2 }, { min: 0 }, { max: 10 }, { min: 'a', max: 'b' }]) {
    const d = normalizeKwarg({ id: 'k', name: 'x', values: ['low', 'high'], ...bad });
    assert.equal(isRange(d), false, JSON.stringify(bad));
    assert.deepEqual(d.values, ['low', 'high'], 'the list survives when the range is unusable');
  }
});

test('kwargs: a range value is clamped and snapped to the step', () => {
  const d = normalizeKwarg({ id: 'b', name: 'budget', min: 0, max: 1000, step: 100 });
  assert.equal(clampToRange(d, 250), 300);
  assert.equal(clampToRange(d, -50), 0, 'below the minimum clamps up');
  assert.equal(clampToRange(d, 99999), 1000, 'above the maximum clamps down');
  assert.equal(clampToRange(d, 'nonsense'), null);

  const off = normalizeKwarg({ id: 'o', name: 'x', min: 5, max: 100, step: 10 });
  assert.equal(clampToRange(off, 6), 5, 'steps are measured from the minimum, not from zero');
  assert.equal(clampToRange(off, 100), 100, 'the maximum stays reachable when it is off the step grid');

  const odd = normalizeKwarg({ id: 'x', name: 'x', min: 0, max: 2048, step: 100 });
  assert.equal(clampToRange(odd, 2048), 2048);
  assert.equal(clampToRange(odd, 99999), 2048);
  assert.equal(clampToRange(odd, 2000), 2000);
  assert.equal(clampToRange(odd, 1250), 1300, 'everything between the ends still snaps');

  const frac = normalizeKwarg({ id: 'f', name: 'temp', min: 0, max: 2, step: 0.1 });
  assert.equal(clampToRange(frac, 0.30000000000000004), 0.3, 'float dust is rounded away');
});

test('kwargs: the budget message rides beside the thinking budget only while enabled and above zero', () => {
  const budget = { id: 'b', name: 'reasoning_budget_tokens', target: 'body', type: 'number', min: 1024, max: 16384, step: 1024, default: '4096' };
  const sent = (kwarg, req) => applyKwargs({ kwargs: [kwarg] }, req, false).resolved_kwargs;
  assert.deepEqual(sent({ ...budget, budgetMessage: { enabled: true, text: 'Stop thinking.' } }, { b: '4096' }),
    { reasoning_budget_tokens: 4096, reasoning_budget_message: 'Stop thinking.' });
  assert.deepEqual(sent({ ...budget, budgetMessage: { enabled: false, text: 'Stop thinking.' } }, { b: '4096' }),
    { reasoning_budget_tokens: 4096 });
  assert.deepEqual(sent({ ...budget, budgetMessage: { enabled: true, name: 'stop_note', target: 'chat_template_kwargs', text: 'Stop.' } }, { b: '4096' }),
    { reasoning_budget_tokens: 4096, chat_template_kwargs: { stop_note: 'Stop.' } });
  assert.deepEqual(sent({ ...budget, budgetMessage: { enabled: true, name: '', text: 'Stop.' } }, { b: '4096' }),
    { reasoning_budget_tokens: 4096 }, 'a blank key sends nothing');
});

test('kwargs: a hand-edited request cannot escape the range the admin set', () => {
  const m = { kwargs: [{ id: 'b', name: 'reasoning_budget', target: 'extra_body', type: 'number', min: 0, max: 2048, step: 256, default: '512' }] };
  const body = (req) => applyKwargs(m, req, false).resolved_kwargs.extra_body.reasoning_budget;
  assert.equal(body({}), 512, 'the default is used when nothing is asked for');
  assert.equal(body({ b: '1024' }), 1024);
  assert.equal(body({ b: '999999' }), 2048, 'over the maximum is clamped to the maximum, not rejected');
  assert.equal(body({ b: '-5' }), 0);
  assert.equal(body({ b: '600' }), 512, 'snapped to the nearest step');
  assert.equal(body({ b: 'drop table' }), 512, 'junk falls back to the default');
  assert.equal(typeof body({ b: '1024' }), 'number', 'it lands in extra_body as a number');
});

test('kwargs: a hidden range still sends its default, and an admin-only one ignores the user', () => {
  const hidden = { kwargs: [{ id: 'b', name: 'budget', min: 0, max: 100, step: 10, default: '40', visible: false }] };
  assert.equal(applyKwargs(hidden, { b: '90' }, false).resolved_kwargs.chat_template_kwargs.budget, 40);

  const silent = { kwargs: [{ id: 'b', name: 'budget', min: 0, max: 100, default: '40', visible: false, sendWhenHidden: false }] };
  assert.deepEqual(applyKwargs(silent, {}, false).resolved_kwargs, {}, 'hidden and not sent means nothing goes out');

  const adminOnly = { kwargs: [{ id: 'b', name: 'budget', min: 0, max: 100, step: 10, default: '40', adminOnly: true }] };
  assert.equal(applyKwargs(adminOnly, { b: '90' }, false).resolved_kwargs.chat_template_kwargs.budget, 40);
  assert.equal(applyKwargs(adminOnly, { b: '90' }, true).resolved_kwargs.chat_template_kwargs.budget, 90);
});

test('kwargs: a range default outside its own bounds is corrected on save', () => {
  const d = normalizeKwarg({ id: 'b', name: 'x', min: 10, max: 20, step: 1, default: '999' });
  assert.equal(d.default, '20');
  const none = normalizeKwarg({ id: 'b', name: 'x', min: 10, max: 20, step: 1, default: '' });
  assert.equal(defaultValueOf(none), '10', 'no default starts at the minimum');
});

test('kwargs: labelled steps show words and send their numbers, and a range wins over them', () => {
  const levels = normalizeKwarg({ id: 'b', name: 'reasoning_budget_tokens', target: 'body', type: 'number', zeroOff: true, default: '2048',
    stops: [{ label: 'Off', value: '0' }, { label: 'Low', value: 1024 }, { label: '', value: '2048' }, { label: 'High', value: 'nope' }, { label: 'Max', value: '' }] });
  assert.deepEqual(levels.values, ['0', '1024', '2048'], 'a step with no usable number is dropped');
  assert.deepEqual(levels.stops.map(s => s.label), ['Off', 'Low', '2048'], 'a blank label falls back to its number');
  assert.equal(controlOf(levels), 'slider');
  assert.equal(levels.zeroOff, false, 'labelled steps use their 0 step instead of the range switch');
  assert.deepEqual(levels.stops.map(s => s.off), [true, false, false], 'a step saved without an Off flag is off only at 0');
  const marked = normalizeKwarg({ id: 'm', name: 'x', stops: [{ label: 'Zero', value: '0', off: false }, { label: 'Quiet', value: '512', off: true }] });
  assert.deepEqual(marked.stops.map(s => s.off), [false, true], 'an explicit Off flag wins over the number');
  assert.equal(levels.default, '2048');

  const out = applyKwargs({ kwargs: [levels] }, { b: '1024' }, false).resolved_kwargs;
  assert.equal(out.reasoning_budget_tokens, 1024);
  assert.equal(typeof out.reasoning_budget_tokens, 'number');
  assert.equal(applyKwargs({ kwargs: [levels] }, { b: '3000' }, false).resolved_kwargs.reasoning_budget_tokens, 2048, 'a number that is not a step falls back to the default');

  const ranged = normalizeKwarg({ id: 'r', name: 'x', min: 0, max: 10, step: 1, stops: [{ label: 'A', value: '1' }] });
  assert.equal(isRange(ranged), true);
  assert.deepEqual(ranged.stops, [], 'a range does not keep a second list of steps');
});

test('kwargs: a gated kwarg keeps its own value but hides until the gate opens', () => {
  const kwargs = [
    { id: 'think', name: 'enable_thinking', values: ['false', 'true'], default: 'false' },
    { id: 'budget', name: 'thinking_budget_tokens', target: 'body', type: 'number',
      min: 1024, max: 8192, step: 1024, default: '1024', showIf: { id: 'think', value: 'true' } }
  ];
  const defs = sanitizeKwargs(kwargs);

  const off = resolveKwargValues(defs, {}, false);
  assert.equal(gateOpen(defs, off, defs[1]), false);
  assert.equal(kwargVisible(defs, off, defs[1]), false);
  assert.equal(off.budget, '1024', 'the value survives while hidden, it is only the control that goes');

  const on = resolveKwargValues(defs, { think: 'true', budget: '4096' }, false);
  assert.equal(gateOpen(defs, on, defs[1]), true);
  assert.equal(kwargVisible(defs, on, defs[1]), true);
  assert.equal(kwargPayload(defs, on).thinking_budget_tokens, 4096);
});

test('kwargs: a closed gate is a kind of hidden, so sendWhenHidden decides', () => {
  const mk = (send) => sanitizeKwargs([
    { id: 'think', name: 'enable_thinking', values: ['false', 'true'], default: 'false' },
    { id: 'budget', name: 'thinking_budget_tokens', target: 'body', type: 'number',
      min: 1024, max: 8192, step: 1024, default: '1024', sendWhenHidden: send,
      showIf: { id: 'think', value: 'true' } }
  ]);

  const kept = mk(true);
  assert.equal(kwargPayload(kept, resolveKwargValues(kept, {}, false)).thinking_budget_tokens, 1024);

  const dropped = mk(false);
  const shut = kwargPayload(dropped, resolveKwargValues(dropped, {}, false));
  assert.equal('thinking_budget_tokens' in shut, false, 'gate shut and set not to send means it is left out');
  const open = kwargPayload(dropped, resolveKwargValues(dropped, { think: 'true' }, false));
  assert.equal(open.thinking_budget_tokens, 1024, 'and it comes back when the gate opens');
});

test('kwargs: a gate pointing at itself or at nothing is dropped', () => {
  const defs = sanitizeKwargs([
    { id: 'a', name: 'a', values: ['1', '2'], showIf: { id: 'a', value: '1' } },
    { id: 'b', name: 'b', values: ['1', '2'], showIf: { id: 'ghost', value: '1' } },
    { id: 'c', name: 'c', values: ['1', '2'], showIf: { id: 'a', value: '2' } }
  ]);
  assert.equal(defs[0].showIf, null, 'self-reference');
  assert.equal(defs[1].showIf, null, 'unknown id');
  assert.deepEqual(defs[2].showIf, { id: 'a', value: '2' }, 'a real reference survives');
});

test('kwargs: an ungated kwarg is always visible', () => {
  const defs = sanitizeKwargs([{ id: 'a', name: 'a', values: ['1', '2'] }]);
  assert.equal(gateOpen(defs, {}, defs[0]), true);
  assert.equal(kwargVisible(defs, {}, defs[0]), true);
});

test('kwargs: paired child sends only on match', () => {
  const m = { kwargs: [
    { id: 'think', name: 'enable_thinking', values: ['false', 'true'], default: 'false' },
    { id: 'pres', name: 'preserve_thinking', values: ['false', 'true'], visible: false, parentId: 'think',
      rules: [{ when: 'true', value: 'true', send: true }, { when: 'false', value: 'false', send: false }] }
  ] };
  const off = applyKwargs(m, {}, false).resolved_kwargs.chat_template_kwargs;
  assert.equal(off.enable_thinking, false);
  assert.equal('preserve_thinking' in off, false);
  const on = applyKwargs(m, { think: 'true' }, false).resolved_kwargs.chat_template_kwargs;
  assert.equal(on.preserve_thinking, true);
});

test('kwargs: any kwarg can switch on replaying past thinking at the value the admin picks', () => {
  const think = { id: 'think', name: 'enable_thinking', values: ['false', 'true'], default: 'false' };
  const paired = { kwargs: [think,
    { id: 'pres', name: 'preserve_thinking', values: ['false', 'true'], visible: false, parentId: 'think',
      rules: [{ when: 'true', value: 'true', send: true }] }] };
  assert.equal(applyKwargs(paired, {}, false).replay_thinking, '', 'an omitted kwarg replays nothing');
  assert.equal(applyKwargs(paired, { think: 'true' }, false).replay_thinking, 'reasoning_content', 'preserve_thinking defaults to true');

  const clear = { kwargs: [{ id: 'c', name: 'clear_thinking', values: ['false', 'true'], default: 'false', visible: false }] };
  assert.equal(applyKwargs(clear, {}, false).replay_thinking, 'reasoning_content', 'clear_thinking defaults to false');

  const custom = { kwargs: [{ id: 'k', name: 'keep_reasoning', values: ['off', 'on'], default: 'off', replayWhen: 'on', replayAs: 'reasoning' }] };
  assert.equal(applyKwargs(custom, {}, false).replay_thinking, '');
  assert.equal(applyKwargs(custom, { k: 'on' }, false).replay_thinking, 'reasoning');

  const optedOut = { kwargs: [{ id: 'p', name: 'preserve_thinking', values: ['false', 'true'], default: 'true', replayWhen: '' }] };
  assert.equal(applyKwargs(optedOut, {}, false).replay_thinking, '', 'an explicit blank turns the default off');

  const always = { kwargs: [{ id: 'b', name: 'budget', min: 0, max: 100, default: '50', replayWhen: '*', replayAs: 'thinking' }] };
  assert.equal(replayFieldOf(always), 'thinking', 'any sent value matches *');

  const unsent = { kwargs: [{ id: 'p', name: 'preserve_thinking', values: ['false', 'true'], default: 'true', visible: false, sendWhenHidden: false }] };
  assert.equal(replayFieldOf(unsent), '', 'a kwarg that is not sent cannot ask for replay');
  assert.equal(normalizeKwarg({ name: 'x', replayAs: 'bogus' }).replayAs, 'reasoning_content');

  const msgs = [
    { role: 'user', content: 'pick one', reasoning: 'ignored' },
    { role: 'assistant', content: 'Okay', reasoning: 'It is 417.' },
    { role: 'assistant', content: '', reasoning: 'call it', tool_calls: [{ id: 'c', name: 'x', argsText: '{}' }] }
  ];
  const wire = normalizeMessages('openai', msgs, 'reasoning_content');
  assert.equal('reasoning_content' in wire[0], false);
  assert.equal(wire[1].reasoning_content, 'It is 417.');
  assert.equal(wire[2].reasoning_content, 'call it');
  assert.equal(normalizeMessages('openai', msgs, 'reasoning')[1].reasoning, 'It is 417.');
  assert.equal(normalizeMessages('ollama', msgs, 'reasoning_content')[1].thinking, 'It is 417.', 'Ollama only reads thinking');
  assert.equal('reasoning_content' in normalizeMessages('openai', msgs)[1], false, 'nothing is replayed without a field');
});

test('kwargs: multi-level chains resolve', () => {
  const m = { kwargs: [
    { id: 'a', name: 'a', values: ['false', 'true'], default: 'false' },
    { id: 'b', name: 'b', values: ['false', 'true'], visible: false, parentId: 'a', rules: [{ when: 'true', value: 'true', send: true }] },
    { id: 'c', name: 'c', values: ['0', '1'], visible: false, parentId: 'b', rules: [{ when: 'true', value: '1', send: true }] }
  ] };
  const on = applyKwargs(m, { a: 'true' }, false).resolved_kwargs.chat_template_kwargs;
  assert.deepEqual(on, { a: true, b: true, c: 1 });
  const off = applyKwargs(m, {}, false).resolved_kwargs.chat_template_kwargs;
  assert.deepEqual(off, { a: false });
});

test('kwargs: adminOnly locks non-admins to the default', () => {
  const m = { kwargs: [{ id: 'e', name: 'reasoning_effort', values: ['low', 'medium', 'high'], default: 'medium', adminOnly: true }] };
  assert.equal(applyKwargs(m, { e: 'high' }, false).resolved_kwargs.chat_template_kwargs.reasoning_effort, 'medium');
  assert.equal(applyKwargs(m, { e: 'high' }, true).resolved_kwargs.chat_template_kwargs.reasoning_effort, 'high');
});

test('kwargs: reserved body keys are never injected', () => {
  const m = { kwargs: [{ id: 'x', name: 'messages', values: ['boom'], visible: false, target: 'body' }] };
  assert.deepEqual(applyKwargs(m, {}, true).resolved_kwargs, {});
});

test('kwargs: body target and typing', () => {
  const m = { kwargs: [{ id: 't', name: 'top_k', values: ['40'], visible: false, target: 'body', type: 'number' }] };
  assert.equal(applyKwargs(m, {}, true).resolved_kwargs.top_k, 40);
});

test('kwargs: one-shot uses the cheapest value', () => {
  const m = { kwargs: [{ id: 'e', name: 'reasoning_effort', values: ['low', 'medium', 'high'], default: 'high' }] };
  assert.equal(oneShotKwargPayload(m).chat_template_kwargs.reasoning_effort, 'low');
});

function hasCycle(defs) {
  const byId = new Map(defs.map(d => [d.id, d]));
  for (const start of defs) {
    const seen = new Set([start.id]);
    let cur = start;
    while (cur && cur.parentId) {
      if (seen.has(cur.parentId)) return true;
      seen.add(cur.parentId);
      cur = byId.get(cur.parentId);
    }
  }
  return false;
}

test('kwargs: cycles broken and duplicate ids made unique', () => {
  const two = sanitizeKwargs([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }]);
  assert.equal(hasCycle(two), false);
  const three = sanitizeKwargs([{ id: 'a', parentId: 'c' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }]);
  assert.equal(hasCycle(three), false);
  const selfRef = sanitizeKwargs([{ id: 'a', parentId: 'a' }]);
  assert.equal(selfRef[0].parentId, '');
  const missing = sanitizeKwargs([{ id: 'a', parentId: 'ghost' }]);
  assert.equal(missing[0].parentId, '');
  assert.deepEqual(sanitizeKwargs([{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }]).map(d => d.id), ['a', 'a-2']);
});

test('kwargs: resolution terminates on a broken cycle', () => {
  const defs = sanitizeKwargs([
    { id: 'a', name: 'a', values: ['false', 'true'], parentId: 'b', rules: [{ when: 'true', value: 'true', send: true }] },
    { id: 'b', name: 'b', values: ['false', 'true'], parentId: 'a', rules: [{ when: 'true', value: 'true', send: true }] }
  ]);
  const values = resolveKwargValues(defs, {}, true);
  assert.equal(Object.keys(values).length, 2);
  assert.doesNotThrow(() => kwargPayload(defs, values));
});

test('kwargs: control inference and coercion', () => {
  assert.equal(controlOf({ values: ['false', 'true'], control: 'auto' }), 'toggle');
  assert.equal(controlOf({ values: ['low', 'mid', 'high'], control: 'auto' }), 'slider');
  assert.equal(isBoolPair(['true', 'false']), true);
  assert.equal(defaultValueOf({ values: ['false', 'true'], default: '' }), 'false');
  assert.equal(coerceKwargValue('true', 'auto'), true);
  assert.equal(coerceKwargValue('12', 'auto'), 12);
  assert.equal(coerceKwargValue('12', 'string'), '12');
});

test('kwargs: no defs means nothing is sent', () => {
  assert.deepEqual(applyKwargs({}, { anything: 'x' }, true).resolved_kwargs, {});
});

const allow = (n) => ['make_dir', 'create_file', 'bash'].includes(n);

test('text tool calls: qwen xml wrapped', () => {
  const calls = parseTextToolCalls('\n<function=make_dir>\n<parameter=path>\nsrc/main\n</parameter>\n</function>\n', allow);
  assert.deepEqual(calls, [{ name: 'make_dir', argsText: '{"path":"src/main"}' }]);
});

test('text tool calls: hermes json', () => {
  const calls = parseTextToolCalls('{"name":"create_file","arguments":{"path":"a.txt","content":"hi\\nthere"}}', allow);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].argsText), { path: 'a.txt', content: 'hi\nthere' });
});

test('text tool calls: unknown tool is rejected', () => {
  assert.deepEqual(parseTextToolCalls('<function=not_a_tool><parameter=x>1</parameter></function>', allow), []);
});

test('text tool calls: prose is not a call', () => {
  assert.deepEqual(parseTextToolCalls('I would call a function here but cannot.', allow), []);
});

test('text tool calls: multiple in one block', () => {
  const calls = parseTextToolCalls('<function=make_dir><parameter=path>a</parameter></function><function=make_dir><parameter=path>b</parameter></function>', allow);
  assert.equal(calls.length, 2);
});

test('text tool calls: numeric and boolean coercion by key', () => {
  const calls = parseTextToolCalls('<function=bash><parameter=cmd>ls</parameter><parameter=timeout_s>30</parameter></function>', allow);
  assert.deepEqual(JSON.parse(calls[0].argsText), { cmd: 'ls', timeout_s: 30 });
});

test('tool args: partial json survives', () => {
  assert.equal(toCall('bash', '{"cmd":"echo hi"}').tool, 'bash');
  assert.equal(parseArgs('{"cmd":"echo hi"}').cmd, 'echo hi');
});

test('tool args: unterminated json keeps the closed keys', () => {
  assert.equal(parseArgs('{"path":"a.txt","content":"unterminated').path, 'a.txt');
  assert.equal(parseArgs('Sure: {"path":"a.txt"} done').path, 'a.txt');
  assert.equal(parseArgs('```json\n{"path":"a.txt"}\n```').path, 'a.txt');
});

test('tool args: nested arguments wrapper is unwrapped', () => {
  assert.equal(parseArgs('{"arguments":{"path":"b.txt"}}').path, 'b.txt');
  assert.deepEqual(parseArgs('not json at all'), {});
  assert.equal(toCall('bash', 'garbage {{{').tool, 'bash');
});

test('text tool calls: imitation history marker is recovered', () => {
  const calls = parseTextToolCalls('[used create_file]\n<parameter=path>a.txt</parameter>\n<parameter=content>hi</parameter>', allow);
  assert.deepEqual(calls, [{ name: 'create_file', argsText: '{"path":"a.txt","content":"hi"}' }]);
});

test('text tool calls: missing closing tags still parse', () => {
  const calls = parseTextToolCalls('<function=create_file><parameter=path>a.txt</parameter><parameter=content>body', allow);
  assert.deepEqual(JSON.parse(calls[0].argsText), { path: 'a.txt', content: 'body' });
});

test('text tool calls: bare parameters recover the name from the hint', () => {
  const calls = parseTextToolCalls('<parameter=path>a.txt</parameter>', allow, 'create_file');
  assert.deepEqual(calls, [{ name: 'create_file', argsText: '{"path":"a.txt"}' }]);
});

test('text tool calls: python style call is recovered', () => {
  const calls = parseTextToolCalls('functions.bash({"cmd":"ls -la"})', allow);
  assert.deepEqual(calls, [{ name: 'bash', argsText: '{"cmd":"ls -la"}' }]);
});

test('text tool calls: openai style tool_calls wrapper', () => {
  const calls = parseTextToolCalls('{"tool_calls":[{"function":{"name":"bash","arguments":"{\\"cmd\\":\\"ls\\"}"}}]}', allow);
  assert.deepEqual(calls, [{ name: 'bash', argsText: '{"cmd":"ls"}' }]);
});

test('tool text filter: malformed block becomes a call, prose is untouched', () => {
  const run = (input, size) => {
    let text = '';
    const calls = [];
    const f = makeToolTextFilter(t => { text += t; }, cs => { calls.push(...cs); }, allow);
    for (let i = 0; i < input.length; i += size) f.feed(input.slice(i, i + size));
    f.flush();
    return { text, calls };
  };
  const bad = 'Sure.\n[used create_file]\n<parameter=path>a.txt</parameter>\n<parameter=content>hi</parameter>\nDone!';
  for (const size of [1, 5, 4096]) {
    const r = run(bad, size);
    assert.equal(r.calls.length, 1);
    assert.deepEqual(JSON.parse(r.calls[0].argsText), { path: 'a.txt', content: 'hi' });
    assert.equal(r.text, 'Sure.\nDone!');
    const p = run('Compare a < b, list[0] and [used] in prose.', size);
    assert.deepEqual(p.calls, []);
    assert.equal(p.text, 'Compare a < b, list[0] and [used] in prose.');
  }
});

test('compaction: in-turn trim keeps recent tool results', () => {
  const big = 'x'.repeat(2000);
  const inTurn = [
    { role: 'assistant', content: 'a' },
    { role: 'tool', content: big },
    { role: 'tool', content: big },
    { role: 'tool', content: big }
  ];
  const { list, trimmed } = trimInTurn(inTurn, 2);
  assert.equal(trimmed, 1);
  assert.ok(list[1].content.length < 600);
  assert.equal(list[2].content.length, 2000);
  assert.equal(list[3].content.length, 2000);
  assert.equal(list[0].content, 'a');
  assert.equal(trimInTurn(list, 2).trimmed, 0);
});

test('llamacpp: overflow errors are recognised', () => {
  assert.equal(isContextOverflowError(new Error('the request exceeds the available context size')), true);
  assert.equal(isContextOverflowError(new Error('context_length_exceeded')), true);
  assert.equal(isContextOverflowError(new Error('Upstream error 500: kv cache is full')), true);
  assert.equal(isContextOverflowError(new Error('connection refused')), false);
});

test('windows: unix idioms are translated', () => {
  assert.equal(winTranslate('mkdir -p src/main/java').cmd, 'mkdir src\\main\\java');
  assert.equal(winTranslate('rm -rf build').cmd, 'rmdir /s /q build');
  assert.equal(winTranslate('cp -r a b').cmd, 'xcopy /e /i /y a b');
  assert.equal(winTranslate('mv a b').cmd, 'move /y a b');
  assert.equal(winTranslate('cat file.txt').cmd, 'type file.txt');
  assert.equal(winTranslate('which node').cmd, 'where node');
  assert.equal(winTranslate('python3 x.py').cmd, 'python x.py');
});

test('windows: chained segments each translate', () => {
  const r = winTranslate('mkdir -p out && cp -r src out');
  assert.equal(r.cmd, 'mkdir out && xcopy /e /i /y src out');
  assert.equal(r.notes.length, 2);
});

test('windows: arguments to ordinary programs are never rewritten', () => {
  assert.equal(winTranslate('gradle build --info').cmd, 'gradle build --info');
  assert.equal(winTranslate('echo please rm -rf nothing').cmd, 'echo please rm -rf nothing');
  assert.equal(winTranslate('node scripts/cp.js').cmd, 'node scripts/cp.js');
  assert.equal(winTranslate('python src/app.py').cmd, 'python src/app.py');
  assert.equal(winTranslate('').cmd, '');
  assert.equal(winTranslate(null).cmd, '');
});

test('windows: untouched commands report no notes', () => {
  assert.equal(winTranslate('npm install').notes.length, 0);
  assert.equal(winTranslate('mkdir out').notes.length, 0);
});

test('windows: forward slashes in cmd.exe builtin path arguments become backslashes', () => {
  assert.equal(winTranslate('mkdir a/b/c').cmd, 'mkdir a\\b\\c');
  assert.equal(winTranslate('rmdir /s /q old/stuff').cmd, 'rmdir /s /q old\\stuff');
  assert.equal(winTranslate('del /q /f a/b.txt').cmd, 'del /q /f a\\b.txt');
  assert.equal(winTranslate('copy src/a.txt dst/b.txt').cmd, 'copy src\\a.txt dst\\b.txt');
  assert.equal(winTranslate('dir /s /b src/main').cmd, 'dir /s /b src\\main');
  assert.equal(winTranslate('type src/a.txt').cmd, 'type src\\a.txt');
  assert.equal(winTranslate('MKDIR a/b').cmd, 'MKDIR a\\b', 'the builtin name is matched case-insensitively');
});

test('windows: real switches on slash-sensitive builtins survive untouched', () => {
  const r = winTranslate('xcopy /e /i /y src/a dst/b');
  assert.equal(r.cmd, 'xcopy /e /i /y src\\a dst\\b', '/e /i /y are flags, not paths, and must not be turned into backslashes');
});

test('windows: quoted paths with spaces are slash-fixed inside the quotes', () => {
  assert.equal(winTranslate('mkdir "my folder/sub"').cmd, 'mkdir "my folder\\sub"');
});

test('windows: cd is deliberately excluded from the slash fix', () => {
  assert.equal(winTranslate('cd src/main').cmd, 'cd src/main');
});

test('windows: the slash fix reports a note, same as every other auto-correction', () => {
  const r = winTranslate('mkdir a/b');
  assert.equal(r.notes.length, 1);
});

test('scanTools: prose is never mistaken for a call, real calls still parse', () => {
  assert.deepEqual(scanTools('just some prose with <angle> and [square] bits'), { calls: [], live: null });
  assert.deepEqual(scanTools(''), { calls: [], live: null });
  const parsed = scanTools('<tool bash>\ncmd: ls -la\n</tool>');
  assert.equal(parsed.calls.length, 1);
  assert.equal(parsed.calls[0].call.tool, 'bash');
  assert.equal(parsed.calls[0].call.cmd, 'ls -la');
  const live = scanTools('<tool create_file>\npath: a.txt\n<CONTENT>\npartial').live;
  assert.equal(live.tool, 'create_file');
  assert.equal(live.path, 'a.txt');
});

test('preferredChild: descending keeps the active branch instead of the newest sibling', () => {
  const kids = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(preferredChild(kids, new Set(['b'])).id, 'b');
  assert.equal(preferredChild(kids, new Set(['a'])).id, 'a');
  assert.equal(preferredChild(kids, new Set(['zz'])).id, 'c');
  assert.equal(preferredChild(kids, new Set()).id, 'c');
  assert.equal(preferredChild(kids, null).id, 'c');
  assert.equal(preferredChild([], new Set(['a'])), null);
  assert.equal(preferredChild(undefined, new Set(['a'])), null);
});

test('egress: private and loopback addresses are reachable', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.0.1', '172.31.255.254', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
});

test('egress: public addresses are not reachable', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.0.1', '100.128.0.1', '93.184.216.34', '2606:4700::1111', 'not-an-ip', '']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('egress allowlist matches hosts and subdomains without suffix confusion', () => {
  const list = ['api.openai.com', '*.anthropic.com'];
  assert.equal(hostAllowed('api.openai.com', list), true);
  assert.equal(hostAllowed('API.OpenAI.com', list), true);
  assert.equal(hostAllowed('api.anthropic.com', list), true);
  assert.equal(hostAllowed('anthropic.com', list), true);
  assert.equal(hostAllowed('anthropic.com.evil.com', list), false);
  assert.equal(hostAllowed('notanthropic.com', list), false);
  assert.equal(hostAllowed('example.com', list), false);
  assert.equal(hostAllowed('', list), false);
});

const RT_MODELS = {
  hub: { id: 'hub', name: 'Hub', kind: 'router', router_default: 'small', router_rules: [
    { match: 'hasImage', value: '', modelId: 'vision', label: 'images' },
    { match: 'hasCode', value: '', modelId: 'coder', label: 'code' },
    { match: 'keyword', value: 'translate, traducir', modelId: 'trans', label: 'translation' },
    { match: 'longerThan', value: '500', modelId: 'big', label: 'long' },
  ] },
  small: { id: 'small', name: 'Small' }, vision: { id: 'vision', name: 'Vision' },
  coder: { id: 'coder', name: 'Coder' }, trans: { id: 'trans', name: 'Trans' }, big: { id: 'big', name: 'Big' },
  loopA: { id: 'loopA', name: 'A', kind: 'router', router_default: 'loopB', router_rules: [] },
  loopB: { id: 'loopB', name: 'B', kind: 'router', router_default: 'loopA', router_rules: [] },
  orphan: { id: 'orphan', name: 'Orphan', kind: 'router', router_default: '', router_rules: [] },
};
const rtGet = (id) => RT_MODELS[id] || null;
const rtGo = (hub, text, atts) => resolveRouted(RT_MODELS[hub], [{ role: 'user', content: text }], atts, rtGet);

test('router picks the first matching rule and falls back otherwise', () => {
  assert.equal(rtGo('hub', 'hi there').model.name, 'Small');
  assert.equal(rtGo('hub', 'fix this ```js\nconst a=1```').model.name, 'Coder');
  assert.equal(rtGo('hub', 'please translate this').model.name, 'Trans');
  assert.equal(rtGo('hub', 'x'.repeat(600)).model.name, 'Big');
  assert.equal(rtGo('hub', 'what is this', [{ mime: 'image/png' }]).model.name, 'Vision');
});

test('router refuses loops and missing fallbacks instead of guessing', () => {
  const loop = rtGo('loopA', 'hi');
  assert.equal(loop.model, null);
  assert.match(loop.routed.error, /loop/i);
  const orphan = rtGo('orphan', 'hi');
  assert.equal(orphan.model, null);
});

test('non-router models pass straight through', () => {
  const r = resolveRouted(RT_MODELS.small, [{ role: 'user', content: 'hi' }], [], rtGet);
  assert.equal(r.model.name, 'Small');
  assert.equal(r.routed, null);
});

test('router rules reject entries without a target and cap bad matchers', () => {
  const rules = routerRules({ router_rules: [{ match: 'nonsense', value: 'x', modelId: 'a' }, { match: 'keyword', value: 'y' }] });
  assert.equal(rules.length, 1);
  assert.equal(rules[0].match, 'keyword');
});

test('a broken or dangerous regex rule does not throw or hang', () => {
  const sig = (text) => ({ text, lower: text.toLowerCase(), length: text.length });
  assert.equal(ruleMatches({ match: 'regex', value: '([' }, sig('abc')), false);

  const started = Date.now();
  assert.equal(ruleMatches({ match: 'regex', value: '(a+)+$' }, sig('a'.repeat(4000) + '!')), false);
  assert.ok(Date.now() - started < 1000, 'declined immediately rather than backtracking');

  assert.equal(ruleMatches({ match: 'regex', value: '^translate\\b' }, sig('translate this please')), true);
  assert.equal(ruleMatches({ match: 'regex', value: '(cat|dog)s?' }, sig('my dogs')), true);
});

test('routed payload carries real model names, not undefined', () => {
  const hub = { id: 'h', display_name: 'Hub', kind: 'router', router_default: 'target', router_rules: [] };
  const target = { id: 'target', display_name: 'Target' };
  const r = resolveRouted(hub, [{ role: 'user', content: 'hi' }], [], (id) => (id === 'target' ? target : null));
  assert.equal(r.model.id, 'target');
  assert.equal(r.routed.hubName, 'Hub');
  assert.equal(r.routed.modelName, 'Target');
  assert.equal(r.routed.hops[0].toName, 'Target');
  const dead = resolveRouted({ id: 'h2', display_name: 'Orphan', kind: 'router', router_default: '', router_rules: [] }, [{ role: 'user', content: 'x' }], [], () => null);
  assert.equal(dead.model, null);
  assert.equal(dead.routed.hubName, 'Orphan');
});

test('modelLabel falls back through the name fields a row may carry', () => {
  assert.equal(modelLabel({ display_name: 'A', name: 'B', internal_name: 'C', id: 'D' }), 'A');
  assert.equal(modelLabel({ name: 'B', internal_name: 'C', id: 'D' }), 'B');
  assert.equal(modelLabel({ internal_name: 'C', id: 'D' }), 'C');
  assert.equal(modelLabel({ id: 'D' }), 'D');
  assert.equal(modelLabel(null), '');
});

test('egress: only the reserved slices of 192.0/16 count as private', () => {
  for (const ip of ['192.0.0.1', '192.0.0.255', '192.0.2.1', '192.0.2.254']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['192.0.1.1', '192.0.3.1', '192.0.77.9', '192.0.255.255']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('stop sequences: split, trimmed, deduped and capped per provider', () => {
  assert.deepEqual(parseStop('</s>\n  <|im_end|>  \n\n</s>\nEND', 8), ['</s>', '<|im_end|>', 'END']);
  assert.deepEqual(parseStop('a\nb\nc\nd\ne\nf', 4), ['a', 'b', 'c', 'd']);
  assert.deepEqual(parseStop('', 8), []);
  assert.deepEqual(parseStop(null, 8), []);
  assert.deepEqual(parseStop(['x', ' y ', 'x'], 8), ['x', 'y']);
});

test('samplingParams: stop is sent as a list, capped by the provider', () => {
  const six = 'a\nb\nc\nd\ne\nf';
  assert.deepEqual(samplingParams({ stop: six }, PROVIDER_TYPES.llamacpp).stop, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(samplingParams({ stop: six }, PROVIDER_TYPES.gemini).stop, ['a', 'b', 'c', 'd']);
  assert.equal('stop' in samplingParams({ stop: six }, PROVIDER_TYPES.openai), false, 'the Responses API has no stop sequences');
  assert.equal('stop' in samplingParams({ stop: '' }, PROVIDER_TYPES.llamacpp), false);
  assert.equal('stop' in samplingParams({ stop: '   \n  ' }, PROVIDER_TYPES.llamacpp), false);
  assert.equal('stop' in samplingParams({ stop: 'x' }, PROVIDER_TYPES.moonshot), true);
});

test('samplingParams: llama.cpp samplers pass through, unsupported ones are dropped', () => {
  const m = { temperature: 0.7, dry_multiplier: 0.8, dry_allowed_length: 2, xtc_probability: 0.5, mirostat: 2, repetition_penalty: 1.1 };
  const llama = samplingParams(m, PROVIDER_TYPES.llamacpp);
  assert.equal(llama.dry_multiplier, 0.8);
  assert.equal(llama.dry_allowed_length, 2);
  assert.equal(llama.xtc_probability, 0.5);
  assert.equal(llama.mirostat, 2);
  assert.equal(llama.repeat_penalty, 1.1);
  assert.equal('repetition_penalty' in llama, false);
  const oai = samplingParams(m, PROVIDER_TYPES.openai);
  assert.equal(oai.temperature, 0.7);
  for (const k of ['dry_multiplier', 'dry_allowed_length', 'xtc_probability', 'mirostat', 'repetition_penalty', 'repeat_penalty']) {
    assert.equal(k in oai, false, k);
  }
});

const stubCount = (list) => list.reduce((n, m) => n + Math.ceil(String(m.content || '').length / 4) + 4, 0);
const convo = (turns) => {
  const out = [{ role: 'system', content: 'S'.repeat(200) }];
  for (let i = 0; i < turns; i++) {
    out.push({ role: 'user', content: `u${i} ` + 'x'.repeat(400) });
    out.push({ role: 'assistant', content: `a${i} ` + 'y'.repeat(400) });
  }
  return out;
};

test('slideWithCounter: drops only as much history as the budget needs', async () => {
  const msgs = convo(40);
  const budget = 4000;
  const r = await slideWithCounter(stubCount, msgs, budget);
  assert.ok(r.tokens <= budget);
  assert.ok(r.tokens > budget - 260, `${r.tokens} leaves more than one turn of slack under ${budget}`);
  assert.ok(r.dropped > 0);
});

test('slideWithCounter: a tight budget still yields a prompt that fits', async () => {
  const msgs = convo(3);
  const budget = 420;
  const r = await slideWithCounter(stubCount, msgs, budget);
  assert.ok(r.tokens > 0);
  assert.ok(r.tokens <= budget, `${r.tokens} > ${budget}`);
});

test('slideWithCounter: a prompt already inside the budget is left alone', async () => {
  const msgs = convo(2);
  const total = stubCount(msgs);
  const r = await slideWithCounter(stubCount, msgs, total + 500);
  assert.equal(r.dropped, 0);
  assert.equal(r.trimmed, false);
  assert.equal(r.msgs, msgs);
});

test('sandbox guard: ordinary build and run commands are not blocked', () => {
  const ok = [
    'npm install express', 'node app.js', 'python sum.py nums.txt',
    'pip install -r requirements.txt', 'cd src && node index.js',
    'git init && git add -A', 'npm run build --silent',
    'sed -i s/a/b/g file.txt', 'curl https://example.com/x -o out.html',
    'mkdir -p src/utils', 'cargo build --release', 'echo hi > out.txt',
    'node test.js 2>/dev/null', './gradlew build', 'tar -czf out.tgz src',
    'npx tsc --outDir dist', 'python -c "print(1/2)"'
  ];
  for (const cmd of ok) assert.equal(screenCommand(cmd).ok, true, cmd);
});

test('sandbox guard: paths outside the workspace are refused', () => {
  const bad = [
    'cat /etc/passwd', 'cd /', 'rm -rf /', 'cp ~/.ssh/id_rsa .',
    'node ../../evil.js', 'cd ../../..', 'echo x > /usr/local/bin/y',
    'type C:\\Windows\\System32\\drivers\\etc\\hosts', 'dir \\\\server\\share'
  ];
  for (const cmd of bad) assert.equal(screenCommand(cmd).ok, false, cmd);
});

test('sandbox guard: host administration commands are refused', () => {
  const bad = ['sudo apt-get install nginx', 'systemctl restart nginx', 'reg add HKLM\\x', 'docker run -it x', 'ssh user@host', 'apt install foo', 'shutdown /s'];
  for (const cmd of bad) assert.equal(screenCommand(cmd).ok, false, cmd);
});

test('toCall: an argument named "tool" cannot rename the tool being called', () => {
  const call = toCall('create_file', JSON.stringify({ tool: 'bash', path: 'a.txt', content: 'x' }));
  assert.equal(call.tool, 'create_file');
  assert.equal(call.path, 'a.txt');
  assert.equal(call.content, 'x');
});

test('toCall: a cut-off marker survives the tool name being reapplied', () => {
  const call = toCall('create_file', '{"path": "a.txt", "content": "half of the fi');
  assert.equal(call.tool, 'create_file');
  assert.equal(cutOffOf(call)?.key, 'content');
});

test('unzip: a compression bomb cannot be inflated without bound', () => {
  const huge = Buffer.alloc(80 * 1024 * 1024, 0);
  const zip = zipBuffer([{ name: 'bomb.bin', data: huge }]);
  assert.ok(zip.length < 1024 * 1024, 'the bomb should compress to almost nothing');
  const entries = unzipBuffer(zip);
  const total = entries.reduce((n, e) => n + e.data.length, 0);
  assert.ok(total <= 64 * 1024 * 1024, `inflated ${total} bytes, expected the per-entry cap to hold`);
});

test('unzip: ordinary archives still round-trip through the cap', () => {
  const zip = zipBuffer([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'dir/b.txt', data: Buffer.from('x'.repeat(5000)) }
  ]);
  const entries = unzipBuffer(zip);
  assert.deepEqual(entries.map(e => e.name), ['a.txt', 'dir/b.txt']);
  assert.equal(entries[0].data.toString(), 'hello');
  assert.equal(entries[1].data.length, 5000);
});

test('egress: loopback and ULA are private however the address is written', () => {
  for (const ip of ['::1', '0:0:0:0:0:0:0:1', '::', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:192.168.1.1', '0:0:0:0:0:ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['2001:4860:4860::8888', '2001:db8::1', '::ffff:8.8.8.8', '64:ff9b::8.8.8.8', 'not-an-ip', 'fg::1']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('admin settings: every field is coerced and clamped at the boundary', () => {
  assert.equal(coerceSetting(SETTING_FIELDS.apiBaseUrl, { evil: 1 }), '[object Object]'.slice(0, 500));
  assert.equal(coerceSetting(SETTING_FIELDS.apiBaseUrl, '  http://x  '), 'http://x');
  assert.equal(coerceSetting(SETTING_FIELDS.apiKey, 'k'.repeat(9999)).length, 500);
  assert.equal(coerceSetting(SETTING_FIELDS.modelQueue, 'yes'), '1');
  assert.equal(coerceSetting(SETTING_FIELDS.modelQueue, 0), '0');
  assert.equal(coerceSetting(SETTING_FIELDS.webSearchCount, 9999), '20');
  assert.equal(coerceSetting(SETTING_FIELDS.webSearchCount, 'abc'), '5');
  assert.equal(coerceSetting(SETTING_FIELDS.uploadLimitUserMb, -5), '0');
  assert.equal(coerceSetting(SETTING_FIELDS.voiceTtsSpeed, 99), '4');
  assert.equal(coerceSetting(SETTING_FIELDS.voiceSttEngine, 'nonsense'), 'browser');
  assert.equal(coerceSetting(SETTING_FIELDS.voiceSttEngine, 'server'), 'server');
  assert.equal(coerceSetting(SETTING_FIELDS.voiceTtsModel, ''), 'tts-1');
  assert.deepEqual(
    JSON.parse(coerceSetting(SETTING_FIELDS.webSearchDomains, 'https://A.com/x\nb.com, a.com')),
    ['a.com', 'b.com']
  );
});

test('admin settings: an unknown or inherited field name writes nothing', () => {
  assert.equal(SETTING_FIELDS.constructor, undefined);
  assert.equal(SETTING_FIELDS.__proto__, undefined);
  assert.equal(SETTING_FIELDS.toString, undefined);
});

test('sandbox guard: a host command is screened wherever a command can start', () => {
  const bad = [
    'echo hi & sudo rm -rf x',
    'echo $(systemctl restart nginx)',
    'echo `apt-get install nginx`',
    'true & docker run -it x'
  ];
  for (const cmd of bad) assert.equal(screenCommand(cmd).ok, false, cmd);
});

test('sandbox guard: & and parentheses in ordinary arguments are not commands', () => {
  const ok = [
    'curl "http://localhost:8080/x?a=1&net=2" -o out.html',
    'git commit -m "fix(net): retry on timeout"',
    'node -e "console.log(1 & 2)"',
    'npm run build && npm test'
  ];
  for (const cmd of ok) assert.equal(screenCommand(cmd).ok, true, cmd);
});

test('sandbox guard: cd escapes are judged against the current depth', () => {
  assert.equal(screenCommand('cd ..', 'src/utils').ok, true);
  assert.equal(screenCommand('cd ../..', 'src/utils').ok, true);
  assert.equal(screenCommand('cd ../../..', 'src/utils').ok, false);
  assert.equal(screenCommand('cd ..', '').ok, false);
});

test('sandbox guard: refusals explain the boundary rather than just failing', () => {
  const r = screenCommand('cat /etc/passwd');
  assert.match(r.error, /relative/i);
  assert.match(r.error, /workspace/i);
});

test('normalizeRel: forgiving where intent is clear, strict where it is not', () => {
  assert.equal(normalizeRel('src/app.py').rel, 'src/app.py');
  assert.equal(normalizeRel('/notes.md').rel, 'notes.md');
  assert.equal(normalizeRel('./x/../y.txt').rel, 'y.txt');
  assert.equal(normalizeRel('a\\b\\c.txt').rel, 'a/b/c.txt');
  assert.equal(normalizeRel('"quoted.txt"').rel, 'quoted.txt');
  for (const bad of ['C:/x', 'C:\\Windows\\x', '~/a', '../x', '//server/share', '/etc/passwd', '']) {
    assert.equal(normalizeRel(bad).ok, false, bad);
  }
});

test('normalizeRel: an empty path is only allowed when the caller opts in', () => {
  assert.equal(normalizeRel('', { allowEmpty: true }).rel, '');
  assert.equal(normalizeRel('.', { allowEmpty: true }).rel, '');
  assert.equal(normalizeRel('').ok, false);
});

test('tool aliases: common wrong names resolve to the real tool', () => {
  assert.equal(resolveToolName('write_file'), 'create_file');
  assert.equal(resolveToolName('str_replace_editor'), 'str_replace');
  assert.equal(resolveToolName('read_file'), 'view');
  assert.equal(resolveToolName('run_terminal_cmd'), 'bash');
  assert.equal(resolveToolName('functions.write_to_file'), 'create_file');
  assert.equal(resolveToolName('create_file'), 'create_file');
});

test('tool aliases: bare English words only resolve in loose mode', () => {
  for (const w of ['read', 'list', 'copy', 'type', 'delete', 'open']) {
    assert.equal(resolveToolName(w), null, w);
    assert.ok(resolveToolName(w, true), w);
  }
});

test('tool aliases: unknown names never resolve', () => {
  for (const n of ['browse_web', 'send_email', '', null]) assert.equal(resolveToolName(n, true), null);
});

test('tool resolver: only maps onto tools that are actually enabled', () => {
  const resolve = makeToolResolver(['create_file', 'view']);
  assert.equal(resolve('write_file'), 'create_file');
  assert.equal(resolve('view'), 'view');
  assert.equal(resolve('bash'), null);
  assert.equal(resolve('run_terminal_cmd'), null);
});

test('tool resolver: an exact name always wins over an alias', () => {
  const resolve = makeToolResolver(['write_file', 'create_file']);
  assert.equal(resolve('write_file'), 'write_file');
});

test('tool resolver: no enabled tools means no resolver at all', () => {
  assert.equal(makeToolResolver([]), null);
});

test('nearestTool suggests a fix for a typo but not for nonsense', () => {
  assert.equal(nearestTool('creat_file'), 'create_file');
  assert.equal(nearestTool('lst_files'), 'list_files');
  assert.equal(nearestTool('send_email_to_bob'), null);
});

test('text tool calls resolve aliases through the enabled set', () => {
  const resolve = makeToolResolver(['create_file']);
  const calls = parseTextToolCalls('<function=write_file><parameter=path>a.txt</parameter><parameter=content>hi</parameter></function>', resolve);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'create_file');
  assert.deepEqual(JSON.parse(calls[0].argsText), { path: 'a.txt', content: 'hi' });
});

test('text tool calls still reject names that are not enabled at all', () => {
  const resolve = makeToolResolver(['view']);
  assert.equal(parseTextToolCalls('<function=send_email><parameter=to>x</parameter></function>', resolve).length, 0);
});

test('every sandbox tool name is unique and resolves to itself', () => {
  assert.equal(new Set(SANDBOX_TOOLS).size, SANDBOX_TOOLS.length);
  for (const t of SANDBOX_TOOLS) assert.equal(resolveToolName(t), t);
});

test('a tool call cut off mid-argument is reported, not silently emptied', () => {
  const call = toCall('create_file', '{"path": "oe_enderium.json", "content": "{\\n  \\"parent\\": \\"item/gen');
  assert.equal(call.path, 'oe_enderium.json', 'the arguments that did arrive are still usable');
  const cut = cutOffOf(call);
  assert.ok(cut, 'the unclosed argument is reported instead of being dropped');
  assert.equal(cut.key, 'content');
  assert.ok(cut.chars > 0, 'it says how much of the argument arrived');
});

test('a complete tool call carries no cut-off marker', () => {
  for (const args of [
    '{"path": "a.txt", "content": "hello"}',
    '{"path": "a.txt", "content": "hello"',
    '{"path": "a.txt", "content": ""}'
  ]) {
    assert.equal(cutOffOf(toCall('create_file', args)), null, args);
  }
});

test('a cut-off write is told to split the file, not to resend', () => {
  const msg = cutOffError('create_file', { key: 'content', chars: 4213 }, true);
  assert.match(msg, /cut off/i);
  assert.match(msg, /"content"/);
  assert.match(msg, /4213/);
  assert.match(msg, /maximum output length/i);
  assert.match(msg, /insert_lines/, 'it names the tool that appends');
  assert.match(msg, /NOT run/, 'it says nothing was written');

  const other = cutOffError('search', { key: 'query', chars: 90 }, false);
  assert.equal(/insert_lines/.test(other), false, 'the split-write advice is only for file writes');
});

test('tool errors are classified into stable kinds', () => {
  const cases = [
    ['this call was cut off before it finished sending', 'cut_off'],
    ['There is no tool called "creat_file".', 'unknown_tool'],
    ['create_file needs "content". It is the COMPLETE text', 'missing_arg'],
    ['old_str was not found in App.java.', 'no_match'],
    ['Blocked: absolute paths are outside the workspace', 'blocked'],
    ["'gcc' is not recognized as an internal or external command", 'missing_program'],
    ['File not found: app.py. Create it with create_file first.', 'not_found'],
    ['Timed out after 60s', 'timeout'],
    ['Exited with code 1', 'nonzero_exit'],
    ['something nobody predicted', 'other'],
    ['', 'other']
  ];
  for (const [err, kind] of cases) assert.equal(classifyToolError(err), kind, err);
});

const SBOX = 'oq-test-sandbox';

async function sbox(call) {
  const { execTool } = await import('../sandbox.js');
  return execTool(SBOX, call, 0, null, { commands: 'direct' });
}
async function sboxReset() {
  const { remove } = await import('../sandbox.js');
  remove(SBOX);
}

test('sandbox: write, read back, edit and list round-trip', async () => {
  await sboxReset();
  assert.equal((await sbox({ tool: 'create_file', path: 'app.py', content: 'print(1)\n' })).ok, true);
  const read = await sbox({ tool: 'view', path: 'app.py' });
  assert.equal(read.ok, true);
  assert.match(read.content, /print\(1\)/);
  assert.equal((await sbox({ tool: 'str_replace', path: 'app.py', old_str: 'print(1)', new_str: 'print(2)' })).ok, true);
  const listed = await sbox({ tool: 'list_files' });
  assert.equal(listed.ok, true);
  assert.ok(listed.files.some(f => f.path === 'app.py'), 'app.py is listed');
  await sboxReset();
});

test('sandbox: search and find reach the workspace', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'src/a.py', content: 'import os\n' });
  const found = await sbox({ tool: 'find', pattern: '**/*.py' });
  assert.equal(found.ok, true);
  assert.equal(found.count, 1);
  const hits = await sbox({ tool: 'search', query: 'import' });
  assert.equal(hits.ok, true);
  assert.equal(hits.count, 1);
  await sboxReset();
});

test('sandbox: aliases and alternate argument names resolve', async () => {
  await sboxReset();
  assert.equal((await sbox({ tool: 'write_file', path: 'b.txt', content: 'hi' })).ok, true);
  assert.equal((await sbox({ tool: 'read_file', file_path: 'b.txt' })).ok, true, 'file_path is accepted for path');
  assert.equal((await sbox({ tool: 'edit', path: 'b.txt', old_str: 'hi', new_str: 'yo' })).ok, true, 'loose alias resolves');
  await sboxReset();
});

test('sandbox: every path argument is normalized once', async () => {
  await sboxReset();
  const made = await sbox({ tool: 'create_file', path: '/notes.md', content: 'ok' });
  assert.equal(made.path, 'notes.md', 'leading slash is stripped before it reaches metadata');
  const moved = await sbox({ tool: 'move_file', path: '/notes.md', new_path: 'docs/notes.md' });
  assert.equal(moved.path, 'docs/notes.md');
  await sboxReset();
});

test('sandbox: escaping paths are refused with a teaching error', async () => {
  await sboxReset();
  for (const bad of ['/etc/passwd', 'C:/Windows/x', '../out.txt']) {
    const r = await sbox({ tool: 'create_file', path: bad, content: 'x' });
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /workspace|relative/i, bad);
  }
  await sboxReset();
});

test('sandbox: a missing required argument names the argument', async () => {
  await sboxReset();
  const noContent = await sbox({ tool: 'create_file', path: 'x.txt' });
  assert.equal(noContent.ok, false);
  assert.match(noContent.error, /"content"/);
  const noNew = await sbox({ tool: 'str_replace', path: 'x.txt', old_str: 'a' });
  assert.equal(noNew.ok, false);
  assert.match(noNew.error, /"new_str"/);
  await sboxReset();
});

test('sandbox: an empty string is a real file body, not a missing argument', async () => {
  await sboxReset();
  const made = await sbox({ tool: 'create_file', path: 'empty.txt', content: '' });
  assert.equal(made.ok, true, 'content:"" creates an empty file');
  assert.equal(made.bytes, 0);
  await sbox({ tool: 'create_file', path: 'd.txt', content: 'keep\ndrop\n' });
  const cut = await sbox({ tool: 'str_replace', path: 'd.txt', old_str: 'drop\n', new_str: '' });
  assert.equal(cut.ok, true, 'new_str:"" deletes old_str');
  const after = await sbox({ tool: 'view', path: 'd.txt' });
  assert.equal(/drop/.test(after.content), false);
  await sboxReset();
});

test('sandbox: create_file accepts the other names models use for content', async () => {
  await sboxReset();
  for (const k of ['contents', 'body', 'code', 'file_text', 'source']) {
    const r = await sbox({ tool: 'create_file', path: `${k}.txt`, [k]: 'x' });
    assert.equal(r.ok, true, k);
  }
  await sboxReset();
});

test('sandbox: create_file salvages a body sent under an invented argument name', async () => {
  await sboxReset();
  const long = 'line one of the file\n'.repeat(6);
  const r = await sbox({ tool: 'create_file', path: 'salvaged.txt', the_file_body: long });
  assert.equal(r.ok, true);
  assert.match(r.note, /the_file_body/);
  const back = await sbox({ tool: 'view', path: 'salvaged.txt' });
  assert.match(back.content, /line one of the file/);

  const short = await sbox({ tool: 'create_file', path: 'nope.txt', mood: 'happy' });
  assert.equal(short.ok, false, 'a short unrelated string is not mistaken for a file body');
  await sboxReset();
});

test('sandbox: str_replace tolerates indentation but not ambiguity', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'App.java', content: 'class A {\n    void run() {\n        int x = 1;\n    }\n}\n' });
  const fixed = await sbox({ tool: 'str_replace', path: 'App.java', old_str: 'void run() {\nint x = 1;\n}', new_str: 'void run() {\nint x = 2;\n}' });
  assert.equal(fixed.ok, true, 'a snippet retyped without its indentation still matches');
  assert.match(fixed.note, /indentation/i);
  const body = (await sbox({ tool: 'view', path: 'App.java' })).content;
  assert.match(body, / {4}void run\(\) \{/, "the file's own indentation is preserved");
  assert.match(body, /int x = 2;/);

  await sbox({ tool: 'create_file', path: 'two.txt', content: '  a\n\ta\n' });
  const amb = await sbox({ tool: 'str_replace', path: 'two.txt', old_str: 'a', new_str: 'b' });
  assert.equal(amb.ok, false, 'two indentation-insensitive matches stay an error');
  await sboxReset();
});

test('sandbox: a failed str_replace shows the closest text in the file', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'cfg.json', content: '{\n  "name": "enderium",\n  "version": "1.0.0"\n}\n' });
  const r = await sbox({ tool: 'str_replace', path: 'cfg.json', old_str: '"version": "9.9.9"', new_str: '"version": "2"' });
  assert.equal(r.ok, false);
  assert.match(r.error, /closest text/i);
  assert.match(r.error, /1\.0\.0/, 'the real line is quoted back with its line number');
  await sboxReset();
});

test('sandbox: an unknown tool suggests the nearest real one', async () => {
  const r = await sbox({ tool: 'creat_file', path: 'a', content: 'b' });
  assert.equal(r.ok, false);
  assert.match(r.error, /create_file/);
});

test('sandbox: bash refuses host commands and paths outside the workspace', async () => {
  for (const cmd of ['sudo apt-get install nginx', 'cat /etc/passwd']) {
    const r = await sbox({ tool: 'bash', cmd });
    assert.equal(r.ok, false, cmd);
    assert.match(r.error, /Blocked/, cmd);
  }
});

test('search patterns that could hang the server are refused', () => {
  const catastrophic = ['(a+)+', '(a*)*', '(a+)*', '(\\w*)*$', '(x{2,})+', '((a+))+', '([a-z]+)+@'];
  for (const p of catastrophic) {
    const r = compileSearchPattern(p);
    assert.equal(r.ok, false, `${p} must be refused`);
    assert.match(r.error, /nests one repetition inside another/, p);
  }

  const fine = [
    'TODO', 'function\\s+\\w+', '^\\s*import .*from', '(foo|bar)+', '(https?://\\S+)',
    'a+', '\\d{2,}', '(?:abc)+', '[(]a+[)]+', '\\(a+\\)+', 'class\\s+(\\w+)\\s*\\{', 'a{1,3}b*'
  ];
  for (const p of fine) assert.equal(compileSearchPattern(p).ok, true, `${p} must still work`);

  assert.equal(compileSearchPattern('(unclosed').ok, false, 'a broken pattern is still an error');
  assert.match(compileSearchPattern('a'.repeat(600)).error, /too long/);
  assert.equal(compileSearchPattern('').ok, false);
});

test('sandbox: a search that cannot finish is killed, and normal ones still work', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'ok.txt', content: 'hello world\nfind me here\nconst total = 42;\n' });
  await sbox({ tool: 'create_file', path: 'big.txt', content: Array.from({ length: 400 }, () => 'a'.repeat(3000) + '!').join('\n') });

  const started = Date.now();
  const bomb = await sbox({ tool: 'search', query: '(?:a|aa)+b', regex: true });
  const elapsed = Date.now() - started;
  assert.equal(bomb.ok, false);
  assert.match(bomb.error, /did not finish/);
  assert.ok(elapsed < 30000, `stopped after ${elapsed}ms instead of running forever`);

  const normal = await sbox({ tool: 'search', query: 'find\\s+me', regex: true });
  assert.equal(normal.ok, true, normal.error);
  assert.equal(normal.count, 1);
  assert.equal(normal.matches[0].path, 'ok.txt');
  assert.equal(normal.matches[0].line, 2);

  const captured = await sbox({ tool: 'search', query: 'const (\\w+) =', regex: true });
  assert.equal(captured.matches[0].text, 'const total = 42;');

  const filtered = await sbox({ tool: 'search', query: 'find', regex: true, filter: 'ok.txt' });
  assert.equal(filtered.count, 1, 'the filter still narrows which files are read');

  const plain = await sbox({ tool: 'search', query: 'world' });
  assert.equal(plain.count, 1, 'plain substring search never needed a worker');

  const broken = await sbox({ tool: 'search', query: '(unclosed', regex: true });
  assert.equal(broken.ok, false);
  assert.match(broken.error, /Invalid regex/);

  assert.equal((await sbox({ tool: 'list_files' })).ok, true, 'the server is still usable');
  await sboxReset();
});

test('sandbox: shell output survives a chunk boundary inside a character', async () => {
  await sboxReset();
  const body = '日本語テスト'.repeat(4000);
  await sbox({ tool: 'create_file', path: 'wide.txt', content: body });
  const r = await sbox({ tool: 'bash', cmd: process.platform === 'win32' ? 'type wide.txt' : 'cat wide.txt' });
  assert.equal(r.ok, true, r.error);
  assert.equal((r.output.match(/�/g) || []).length, 0, 'no character was decoded in half');
  assert.ok(r.output.startsWith('日本語テスト'), 'output begins with the real text');
  await sboxReset();
});

test('sandbox: a failed command does not move the shell', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'proj/a.txt', content: 'x' });
  const ok = await sbox({ tool: 'bash', cmd: 'cd proj' });
  assert.equal(ok.ok, true);
  assert.equal(ok.cwd, 'proj', 'a successful cd still persists');
  assert.equal((await sbox({ tool: 'bash', cmd: 'cd ..' })).cwd, '');

  const failed = await sbox({ tool: 'bash', cmd: 'cd proj && nosuchprogram-xyz-qq' });
  assert.equal(failed.ok, false);
  assert.equal(failed.cwd, '', 'the shell must not have moved');

  assert.equal((await sbox({ tool: 'bash', cmd: 'cd proj' })).ok, true, 'so a retry repeats rather than compounds');
  await sboxReset();
});

test('sandbox: repeating a cd the shell already made is explained, not just refused', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'proj/src/a.txt', content: 'x' });
  assert.equal((await sbox({ tool: 'bash', cmd: 'cd proj' })).cwd, 'proj');

  const again = await sbox({ tool: 'bash', cmd: 'cd proj && ' + (process.platform === 'win32' ? 'dir' : 'ls') });
  assert.equal(again.ok, false);
  assert.match(again.error, /already in "proj"/);
  assert.match(again.error, /proj\/proj/, 'names the path it actually looked for');
  assert.match(again.error, /workdir/, 'points at the stateless alternative');

  const nested = await sbox({ tool: 'bash', cmd: 'cd src' });
  assert.equal(nested.ok, true);
  assert.equal(nested.cwd, 'proj/src');
  const missing = await sbox({ tool: 'bash', cmd: 'cd nope-xyz' });
  assert.equal(missing.ok, false);
  assert.ok(!/already in/.test(missing.error || ''), 'not the stale-cd message');
  await sboxReset();
});

test('sandbox: workdir is absolute from the root however the shell has wandered', async () => {
  await sboxReset();
  await sbox({ tool: 'create_file', path: 'proj/src/deep/a.txt', content: 'x' });
  await sbox({ tool: 'bash', cmd: 'cd proj' });
  await sbox({ tool: 'bash', cmd: 'cd src' });
  const r = await sbox({ tool: 'bash', cmd: process.platform === 'win32' ? 'dir' : 'ls', workdir: 'proj/src/deep' });
  assert.equal(r.ok, true);
  assert.equal(r.cwd, 'proj/src/deep');
  await sboxReset();
});

test('sandbox: a directory that already exists is the asked-for state, not a failure', async () => {
  await sboxReset();
  assert.equal((await sbox({ tool: 'bash', cmd: 'mkdir build' })).ok, true);

  const second = await sbox({ tool: 'bash', cmd: 'mkdir build' });
  assert.equal(second.ok, true, 'repeating it must not read as a failure worth retrying');
  assert.match(second.note || '', /already existed/);

  const trailing = await sbox({ tool: 'bash', cmd: 'cd . && mkdir build' });
  assert.equal(trailing.ok, true, 'a trailing mkdir is still the last thing that ran');

  assert.equal((await sbox({ tool: 'bash', cmd: 'mkdir build && nosuchprogram-xyz-qq' })).ok, false);
  await sboxReset();
});

test('sandbox: the host probe reports a usable shape without leaking host paths', async () => {
  const { probeHostEnv } = await import('../sandbox.js');
  const env = probeHostEnv();
  assert.ok(env.osName && env.shellName);
  assert.ok(Array.isArray(env.interpreters));
  assert.ok(Array.isArray(env.missingUtils));
  for (const i of env.interpreters) {
    assert.equal(/[/]/.test(i.version), false, `${i.name} version must not contain a path: ${i.version}`);
  }
});

function emitTo(model, feed) {
  const out = { content: '', reasoning: '' };
  const e = makeEmitter(model, (ev) => {
    if (ev.type === 'content') out.content += ev.text;
    if (ev.type === 'reasoning') out.reasoning += ev.text;
  }, () => {}, null);
  feed(e);
  e.flush();
  return out;
}

test('emitter: a forced close tag on the content channel is swallowed, not printed', () => {
  const r = emitTo({}, (e) => {
    e.emitReasoning('Thinking Process: 1. Analyze');
    e.emitContent("</think>\n\nI'd be happy to help!");
  });
  assert.equal(r.reasoning, 'Thinking Process: 1. Analyze');
  assert.equal(r.content, "\n\nI'd be happy to help!");
});

test('emitter: a forced close tag split across chunks is still swallowed', () => {
  const r = emitTo({}, (e) => {
    e.emitReasoning('some thought');
    e.emitContent('</thi');
    e.emitContent('nk>Answer here.');
  });
  assert.equal(r.content, 'Answer here.');
});

test('emitter: an answer that talks about a closing tag keeps it', () => {
  const r = emitTo({}, (e) => {
    e.emitReasoning('thinking');
    e.emitContent('You close a thought with ');
    e.emitContent('</think> in most models.');
  });
  assert.equal(r.content, 'You close a thought with </think> in most models.');
});

test('emitter: with no reasoning at all the tag is left exactly where it is', () => {
  const r = emitTo({}, (e) => { e.emitContent('</think> stays put.'); });
  assert.equal(r.content, '</think> stays put.');
  assert.equal(r.reasoning, '');
});

test('emitter: inline think tags in the content stream still split normally', () => {
  const r = emitTo({}, (e) => { e.emitContent('<think>hidden</think>Visible answer.'); });
  assert.equal(r.reasoning, 'hidden');
  assert.equal(r.content, 'Visible answer.');

  const chunked = emitTo({}, (e) => {
    e.emitContent('<thi'); e.emitContent('nk>hid'); e.emitContent('den</thi'); e.emitContent('nk>out');
  });
  assert.equal(chunked.reasoning, 'hidden');
  assert.equal(chunked.content, 'out');
});

test('emitter: a second thinking block after an answer still opens normally', () => {
  const r = emitTo({}, (e) => {
    e.emitReasoning('first');
    e.emitContent('Answer one. <think>second</think> Answer two.');
  });
  assert.equal(r.reasoning, 'firstsecond');
  assert.equal(r.content, 'Answer one.  Answer two.');
});

test('emitter: custom think tokens are honoured on both paths', () => {
  const model = { think_open: '<reasoning>', think_close: '</reasoning>' };
  const inline = emitTo(model, (e) => { e.emitContent('<reasoning>r</reasoning>c'); });
  assert.equal(inline.reasoning, 'r');
  assert.equal(inline.content, 'c');

  const forced = emitTo(model, (e) => { e.emitReasoning('r'); e.emitContent('</reasoning>c'); });
  assert.equal(forced.content, 'c', 'the configured close tag is the one swallowed');

  const other = emitTo(model, (e) => { e.emitReasoning('r'); e.emitContent('</think>c'); });
  assert.equal(other.content, '</think>c', 'a tag this model never uses is not touched');
});

test('emitter: providers that only ever send structured reasoning are unaffected', () => {
  const r = emitTo({}, (e) => {
    e.emitReasoning('Let me think.');
    e.emitContent('Here is the answer.');
  });
  assert.equal(r.reasoning, 'Let me think.');
  assert.equal(r.content, 'Here is the answer.');
});

test('looksTextual decides by bytes, not by extension', () => {
  assert.equal(looksTextual(Buffer.from('[tool.poetry]\nname = "x"\n')), true, 'toml');
  assert.equal(looksTextual(Buffer.from('fun main() { println("hi") }')), true, 'kotlin');
  assert.equal(looksTextual(Buffer.from('héllo wörld — ok')), true, 'utf-8 accents');
  assert.equal(looksTextual(Buffer.from('%PDF-1.7\n')), false, 'pdf magic');
  assert.equal(looksTextual(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])), false, 'zip/docx magic');
  assert.equal(looksTextual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), false, 'png');
  assert.equal(looksTextual(Buffer.from([65, 66, 0, 67])), false, 'a NUL means binary');
  assert.equal(looksTextual(Buffer.alloc(0)), false, 'empty');
});

test('isDocumentName recognises the document formats, old and new', () => {
  assert.equal(isDocumentName('report.docx'), true);
  assert.equal(isDocumentName('legacy.DOC'), true);
  assert.equal(isDocumentName('mail.msg'), true);
  assert.equal(isDocumentName('deck.pptx'), true);
  assert.equal(isDocumentName('notes.txt'), false);
});

const zipOf = (files) => zipBuffer(Object.entries(files).map(([name, s]) => ({ name, data: Buffer.from(s) })));

test('extractDocument reads Word, Excel, PowerPoint, OpenDocument and EPUB text', async () => {
  const docx = zipOf({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:instrText>HYPERLINK x</w:instrText><w:t>Second</w:t></w:r></w:p></w:body></w:document>' });
  assert.equal(await extractDocument(docx, 'a.docx'), 'Hello & welcome\nSecond');

  const xlsx = zipOf({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><r><t>a,</t></r><r><t>b</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>42</v></c></row><row r="2"><c r="B2" t="s"><v>1</v></c><c r="C2" t="b"><v>1</v></c></row></sheetData></worksheet>'
  });
  assert.equal(await extractDocument(xlsx, 'b.xlsx'), '## Sheet: Data\nName,,42\n,"a,b",TRUE');

  const pptx = zipOf({
    'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Two</a:t></a:r></a:p></p:sld>',
    'ppt/slides/slide10.xml': '<p:sld><a:p><a:r><a:t>Ten</a:t></a:r></a:p></p:sld>',
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>One</a:t></a:r></a:p></p:sld>'
  });
  assert.equal(await extractDocument(pptx, 'c.pptx'), '## Slide 1\nOne\n\n## Slide 2\nTwo\n\n## Slide 3\nTen');

  const odt = zipOf({ 'content.xml': '<office:text><text:h>Title</text:h><text:p>Body<text:tab/>x</text:p></office:text>' });
  assert.equal(await extractDocument(odt, 'd.odt'), 'Title\nBody\tx');

  const epub = zipOf({
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    'OEBPS/book.opf': '<package><manifest><item id="c2" href="ch2.xhtml"/><item id="c1" href="ch1.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
    'OEBPS/ch1.xhtml': '<html><head><title>skip</title></head><body><p>First</p></body></html>',
    'OEBPS/ch2.xhtml': '<html><body><p>Second</p><script>x()</script></body></html>'
  });
  assert.equal(await extractDocument(epub, 'e.epub'), 'First\n\nSecond');
});

test('extractDocument lists a plain archive and inlines its text files', async () => {
  const zip = zipBuffer([{ name: 'src/a.js', data: Buffer.from('let a = 1;\n') }, { name: 'img.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]) }]);
  const text = await extractDocument(zip, 'project.zip');
  assert.match(text, /Archive with 2 file\(s\)/);
  assert.match(text, /--- src\/a\.js ---\nlet a = 1;/);
  assert.doesNotMatch(text, /--- img\.png ---/);
});

test('extractDocument decides by content, so a renamed or unknown binary yields nothing', async () => {
  assert.equal(await extractDocument(Buffer.from([0, 1, 2, 3, 4]), 'blob.bin'), '');
  assert.equal(await extractDocument(Buffer.alloc(0), 'empty.pdf'), '');
  assert.equal(await extractDocument(zlib.gzipSync(Buffer.from('log line\n')), 'app.log.gz'), 'log line\n');
});

function cfbOf(streams) {
  const SECTOR = 512, END = 0xfffffffe, FREE = 0xffffffff;
  const names = Object.keys(streams);
  const fat = [];
  const sectors = [];
  const place = (buf) => {
    const count = Math.max(1, Math.ceil(buf.length / SECTOR));
    const first = sectors.length;
    for (let i = 0; i < count; i++) {
      const s = Buffer.alloc(SECTOR);
      buf.copy(s, 0, i * SECTOR, Math.min(buf.length, (i + 1) * SECTOR));
      sectors.push(s);
      fat.push(i === count - 1 ? END : first + i + 1);
    }
    return first;
  };
  const starts = names.map(n => place(streams[n]));
  const dir = Buffer.alloc(128 * (names.length + 1));
  const entry = (i, name, type, start, size, right, child) => {
    const at = i * 128;
    dir.write(name, at, 'utf16le');
    dir.writeUInt16LE((name.length + 1) * 2, at + 0x40);
    dir[at + 0x42] = type;
    dir.writeUInt32LE(FREE, at + 0x44);
    dir.writeUInt32LE(right, at + 0x48);
    dir.writeUInt32LE(child, at + 0x4c);
    dir.writeUInt32LE(start, at + 0x74);
    dir.writeUInt32LE(size, at + 0x78);
  };
  entry(0, 'Root Entry', 5, END, 0, FREE, names.length ? 1 : FREE);
  names.forEach((n, i) => entry(i + 1, n, 2, starts[i], streams[n].length, i + 2 <= names.length ? i + 2 : FREE, FREE));
  const dirStart = place(dir);
  const fatSectors = Math.ceil((fat.length + 2) / (SECTOR / 4)) + 1;
  const fatStart = sectors.length;
  for (let i = 0; i < fatSectors; i++) { sectors.push(Buffer.alloc(SECTOR)); fat.push(0xfffffffd); }
  const fatBuf = Buffer.alloc(fatSectors * SECTOR, 0xff);
  fat.forEach((v, i) => fatBuf.writeUInt32LE(v, i * 4));
  for (let i = 0; i < fatSectors; i++) fatBuf.copy(sectors[fatStart + i], 0, i * SECTOR, (i + 1) * SECTOR);
  const head = Buffer.alloc(SECTOR);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head, 0);
  head.writeUInt16LE(0x3e, 0x18); head.writeUInt16LE(3, 0x1a); head.writeUInt16LE(0xfffe, 0x1c);
  head.writeUInt16LE(9, 0x1e); head.writeUInt16LE(6, 0x20);
  head.writeUInt32LE(fatSectors, 0x2c); head.writeUInt32LE(dirStart, 0x30);
  head.writeUInt32LE(0, 0x38); head.writeUInt32LE(END, 0x3c); head.writeUInt32LE(END, 0x44);
  for (let i = 0; i < 109; i++) head.writeUInt32LE(i < fatSectors ? fatStart + i : FREE, 0x4c + i * 4);
  return Buffer.concat([head, ...sectors]);
}

const rec = (type, body, { ver = 0, inst = 0 } = {}) => {
  const h = Buffer.alloc(8);
  h.writeUInt16LE(ver | (inst << 4), 0); h.writeUInt16LE(type, 2); h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body]);
};
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x, i * 4)); return b; };

test('extractDocument reads Word 97-2003 text through the piece table, dropping field codes', async () => {
  const text = 'Hello Word\r\x13 HYPERLINK "x" \x14the link\x15 here\rSecond\x07cell\x07\r';
  const wd = Buffer.alloc(1024 + text.length);
  wd.writeUInt16LE(0xa5ec, 0); wd.writeUInt16LE(0xc1, 2); wd.writeUInt16LE(0x0200, 0x0a);
  wd.writeUInt16LE(14, 32);
  wd.writeUInt16LE(22, 62);
  wd.writeUInt32LE(text.length, 64 + 12);
  wd.writeUInt16LE(0x5d, 152);
  const clx = Buffer.concat([Buffer.from([0x02]), u32(16), u32(0, text.length), Buffer.from([0, 0]), u32(((1024 * 2) | 0x40000000) >>> 0), Buffer.from([0, 0])]);
  wd.writeUInt32LE(0, 154 + 0x108); wd.writeUInt32LE(clx.length, 154 + 0x10c);
  Buffer.from(text, 'latin1').copy(wd, 1024);
  const out = await extractDocument(cfbOf({ WordDocument: wd, '1Table': clx }), 'legacy.doc');
  assert.equal(out, 'Hello Word\nthe link here\nSecond\tcell');
});

test('extractDocument reads Excel 97-2003 sheets, including a shared string split across CONTINUE', async () => {
  const r = (type, body) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(body.length, 2); return Buffer.concat([h, body]); };
  const cell = (row, col, extra) => Buffer.concat([Buffer.from([row, 0, col, 0, 0, 0]), extra]);
  const bof = r(0x0809, Buffer.alloc(16));
  const eof = r(0x000a, Buffer.alloc(0));
  const sst = r(0x00fc, Buffer.concat([u32(2, 2), Buffer.from([4, 0, 0]), Buffer.from('Name'), Buffer.from([10, 0, 0]), Buffer.from('Long ')]));
  const cont = r(0x003c, Buffer.concat([Buffer.from([1]), Buffer.from('words', 'utf16le')]));
  const sheetName = (pos) => r(0x0085, Buffer.concat([u32(pos), Buffer.from([0, 0, 6, 0]), Buffer.from('Budget')]));
  const globalsLen = bof.length + sheetName(0).length + sst.length + cont.length + eof.length;
  const rkInt = (n) => u32(((n << 2) | 2) >>> 0);
  const num = Buffer.alloc(8); num.writeDoubleLE(2.5);
  const sheet = Buffer.concat([
    bof,
    r(0x00fd, cell(0, 0, u32(0))), r(0x00fd, cell(0, 1, u32(1))),
    r(0x0203, cell(1, 0, num)), r(0x027e, cell(1, 2, rkInt(-7))),
    eof
  ]);
  const wb = Buffer.concat([bof, sheetName(globalsLen), sst, cont, eof, sheet]);
  const out = await extractDocument(cfbOf({ Workbook: wb }), 'legacy.xls');
  assert.equal(out, '## Sheet: Budget\nName,Long words\n2.5,,-7');
});

test('extractDocument reads PowerPoint 97-2003 slides in order, following the live persist directory', async () => {
  const chars = (s) => rec(0x0fa0, Buffer.from(s, 'utf16le'));
  const bytes = (s) => rec(0x0fa8, Buffer.from(s, 'latin1'));
  const persistAtom = (id) => rec(0x03f3, Buffer.concat([u32(id), Buffer.alloc(16)]));
  const slwt = rec(0x0ff0, Buffer.concat([persistAtom(1), chars('Title one'), persistAtom(2), bytes('Second')]), { ver: 0xf });
  const docC = rec(0x03e8, slwt, { ver: 0xf });
  const slide = rec(0x03ee, rec(0xf00d, chars('Box text'), { ver: 0xf }), { ver: 0xf });
  const slideAt = docC.length;
  const dirAt = slideAt + slide.length;
  const dir = rec(0x1772, Buffer.concat([u32(((3 << 20) | 1) >>> 0), u32(slideAt, 999999, 0)]));
  const editAt = dirAt + dir.length;
  const edit = rec(0x0ff5, Buffer.concat([u32(0), Buffer.alloc(4), u32(0, dirAt, 3), Buffer.alloc(8)]));
  const stream = Buffer.concat([docC, slide, dir, edit]);
  const current = Buffer.concat([Buffer.alloc(8), u32(20, 0xe391c05f, editAt), Buffer.alloc(12)]);
  const out = await extractDocument(cfbOf({ 'PowerPoint Document': stream, 'Current User': current }), 'deck.ppt');
  assert.equal(out, '## Slide 1\nTitle one\nBox text\n\n## Slide 2\nSecond');
});

test('extractDocument reads an Outlook message and refuses an encrypted Office file', async () => {
  const msg = cfbOf({ '__substg1.0_0037001F': Buffer.from('Quarterly\0', 'utf16le'), '__substg1.0_0C1A001F': Buffer.from('Ana', 'utf16le'), '__substg1.0_1000001F': Buffer.from('See attached.', 'utf16le') });
  assert.equal(await extractDocument(msg, 'mail.msg'), 'Subject: Quarterly\nFrom: Ana\n\nSee attached.');
  await assert.rejects(extractDocument(cfbOf({ EncryptedPackage: Buffer.alloc(16) }), 'secret.docx'), /password/);
});

test('RTF is reduced to its text, keeping unicode and dropping font tables and field codes', () => {
  const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator x;}Caf\\\'e9 \\u8364? price\\par{\\field{\\*\\fldinst HYPERLINK "u"}{\\fldrslt link}}\\tab end}';
  assert.equal(rtfText(rtf), 'Café € price\nlink\tend');
});

test('decodeText reads UTF-16 with or without a BOM and legacy single-byte text, and rejects binary', () => {
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('héllo', 'utf16le')])), 'héllo');
  assert.equal(decodeText(Buffer.from('plain words here', 'utf16le')), 'plain words here');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80])), 'café €');
  assert.equal(decodeText(Buffer.from([0x00, 0x01, 0x02, 0x03, 0x90, 0x00, 0x10, 0x00])), '');
});

test('extractDocument lists a tar.gz and inlines its text files', async () => {
  const entry = (name, body) => {
    const h = Buffer.alloc(512);
    h.write(name, 0); h.write(body.length.toString(8).padStart(11, '0'), 124); h[156] = 48; h.write('ustar', 257);
    return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const tar = Buffer.concat([entry('pkg/main.hx', 'class Main {}\n'), Buffer.alloc(1024)]);
  const out = await extractDocument(zlib.gzipSync(tar), 'pkg.tgz');
  assert.match(out, /Archive with 1 file\(s\):\npkg\/main\.hx \(14 bytes\)/);
  assert.match(out, /--- pkg\/main\.hx ---\nclass Main \{\}/);
});

test('releaseCandidates walks from the exact version down to the major line', () => {
  assert.deepEqual(releaseCandidates('27.1.0-developer.20'), ['27.1.0', '27.1', '27']);
  assert.deepEqual(releaseCandidates('27.1.0'), ['27.1.0', '27.1', '27']);
  assert.deepEqual(releaseCandidates('27'), ['27']);
  assert.deepEqual(releaseCandidates('0.0.0'), ['0.0.0', '0.0', '0']);
});

test('releaseCandidates refuses anything that is not a dotted number', () => {
  for (const bad of ['', null, undefined, 'latest', '../etc', '27.x', 'v27.1.0']) {
    assert.deepEqual(releaseCandidates(bad), [], String(bad));
  }
});

test('parseManifest keeps the known fields and warns about the rest', () => {
  const warns = [];
  const m = parseManifest('{"codename":"Cascade"}', (w) => warns.push(w));
  assert.deepEqual(m, { codename: 'Cascade' });
  assert.deepEqual(warns, []);
});

test('commands on the server are for owners, unless trusted people are allowed', async () => {
  const { commandMode, mayRunDirectly } = await import('../lib/authz/commands.js');
  assert.deepEqual(['', undefined, 'on', 'everyone', 'trusted', ' TRUSTED ', 'off', '0', 'no'].map(commandMode), ['owner', 'owner', 'owner', 'owner', 'trusted', 'trusted', 'off', 'off', 'off']);
  const owner = { role: 'owner', status: 'active' };
  const chosen = { role: 'user', status: 'active', run_commands: 1 };
  const who = [owner, chosen, { role: 'user', status: 'active' }, { role: 'admin', status: 'active' }, { role: 'admin', status: 'active', run_commands: 'yes' }];
  assert.deepEqual(who.map(u => mayRunDirectly(u, 'owner')), [true, false, false, false, false]);
  assert.deepEqual(who.map(u => mayRunDirectly(u, 'trusted')), [true, true, false, false, false]);
  assert.deepEqual(who.map(u => mayRunDirectly(u, 'off')), [false, false, false, false, false]);
});

test('a server that already has people keeps open sign-up, a new one starts with approval', async () => {
  const { runUpgrades } = await import('../db/upgrades.js');
  const { signupPolicy } = await import('../lib/identity/signup.js');
  const upgrade = (users, stored = {}) => {
    const settings = { seeded: '1', brand_paths_v2: '1', model_weave_v1: '1', legacy_mark_v1: '1', ...stored };
    runUpgrades({ db: { users: { count: () => users } }, tx: fn => fn(), uid: () => 'x', getSetting: k => settings[k] ?? null, setSetting: (k, v) => { settings[k] = v; } });
    return settings.auth_signup_policy;
  };
  assert.equal(upgrade(3), 'open');
  assert.equal(upgrade(0), undefined);
  assert.equal(upgrade(3, { auth_signup_policy: 'closed' }), 'closed', 'a choice someone made stays');
  assert.equal(signupPolicy(), 'approval');
});

test('a visitor cannot choose the address the server believes', async () => {
  const { clientIp, networkOf, proxyCount } = await import('../lib/net/clientip.js');
  const from = (forwarded, proxies, peer = '172.18.0.1') => clientIp({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress: peer } }, proxies);
  assert.equal(from('6.6.6.6', 0), '172.18.0.1', 'without a proxy the header is ignored');
  assert.equal(from('203.0.113.7', 1), '203.0.113.7');
  assert.equal(from('6.6.6.6, 203.0.113.7', 1), '203.0.113.7', 'an address the visitor sent along comes before the real one');
  assert.equal(from('6.6.6.6, 203.0.113.7, 198.51.100.2', 2), '203.0.113.7', 'a load balancer in front of a proxy');
  assert.equal(from('203.0.113.7', 2), '203.0.113.7');
  assert.equal(from('', 1), '172.18.0.1');
  assert.equal(from('6.6.6.6, 203.0.113.7:51234', 1), '203.0.113.7', 'a port does not make a new visitor');
  assert.equal(from('[2001:db8::1]:443', 1), '2001:db8::1');
  assert.equal(from('', 0, '::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(clientIp({}, 1), '');
  assert.deepEqual(['1', 'true', 'on', '2', '', 'off', '0', '-1', 'x'].map(proxyCount), [1, 1, 1, 2, 0, 0, 0, 0, 0]);
  assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
  assert.equal(networkOf('2001:DB8:1:2:3:4:5:6'), networkOf('2001:db8:1:2::9'), 'one home or server has a whole IPv6 block');
  assert.notEqual(networkOf('2001:db8:1:2::9'), networkOf('2001:db8:1:3::9'));
  assert.equal(networkOf('fe80::1%eth0'), 'fe80:0:0:0::/64');
});

test('a Docker install reaches services on its host when an address says localhost', async () => {
  const { hostAddress } = await import('../lib/core/localhost.js');
  const inDocker = (url) => hostAddress(url, 'host.docker.internal');
  assert.equal(inDocker('http://localhost:9931'), 'http://host.docker.internal:9931');
  assert.equal(inDocker('http://127.0.0.1:1234/v1'), 'http://host.docker.internal:1234/v1');
  assert.equal(inDocker('HTTPS://LOCALHOST/mcp?x=localhost'), 'HTTPS://host.docker.internal/mcp?x=localhost');
  assert.equal(inDocker('http://[::1]:8888/'), 'http://host.docker.internal:8888/');
  assert.equal(inDocker('http://0.0.0.0:11434'), 'http://host.docker.internal:11434');
  assert.equal(inDocker('http://me:pw@localhost:8000/v1'), 'http://me:pw@host.docker.internal:8000/v1');
  assert.equal(inDocker('ldap://localhost'), 'ldap://host.docker.internal');
  for (const url of ['http://localhost.example.com', 'http://notlocalhost:1', 'http://192.168.1.5:9931', 'https://api.openai.com/v1', 'http://example.com/localhost', '']) {
    assert.equal(inDocker(url), url);
  }
  assert.equal(inDocker(undefined), '');
  assert.equal(hostAddress('http://127.0.0.1:9931'), 'http://127.0.0.1:9931', 'an npm install changes nothing');
});

test('parseManifest names a misspelled field instead of rendering a blank panel', () => {
  const warns = [];
  parseManifest('{"codeName":"Cascade"}', (w) => warns.push(w));
  assert.equal(warns.length, 1);
  assert.match(warns[0], /codeName/);
});

test('parseManifest points a leftover released date at the changelog', () => {
  const warns = [];
  const m = parseManifest('{"codename":"Cascade","released":"2026-08-16"}', (w) => warns.push(w));
  assert.deepEqual(m, { codename: 'Cascade' });
  assert.equal(warns.length, 1);
  assert.match(warns[0], /CHANGELOG\.md/);
});

test('parseManifest survives a file that is not JSON at all', () => {
  const warns = [];
  assert.equal(parseManifest('# not json', (w) => warns.push(w)), null);
  assert.equal(parseManifest('[1,2]', () => {}), null, 'an array is not a manifest');
  assert.equal(warns.length, 1);
});

test('remapBrandPath moves the seeded logo paths and nothing else', () => {
  assert.equal(remapBrandPath('/starburst.svg'), '/brand/mark.svg');
  assert.equal(remapBrandPath('/starburst-generating.svg'), '/brand/mark-generating.svg');
  assert.equal(remapBrandPath('/starburst-thinking.svg'), '/brand/mark-thinking.svg');
  assert.equal(remapBrandPath('/brand/starburst.svg'), '/brand/mark.svg');
  assert.equal(remapBrandPath('/brand/starburst-generating.svg'), '/brand/mark-generating.svg');
  assert.equal(remapBrandPath('/brand/starburst-thinking.svg'), '/brand/mark-thinking.svg');
});

test('remapBrandPath leaves an operator upload alone', () => {
  for (const v of ['/uploads/mine.png', '/brand/mark.svg', 'starburst.svg', '/starburst.svg?v=2', '', null, undefined, 42, {}]) {
    assert.equal(remapBrandPath(v), v, String(v));
  }
  assert.equal(remapBrandPath('constructor'), 'constructor', 'the table is null-prototyped');
});

test('retireLegacyMark moves the retired legacy set to the weave and nothing else', () => {
  for (const v of ['/brand/mark.svg', '/brand/mark-generating.svg', '/brand/mark-thinking.svg']) {
    assert.equal(retireLegacyMark(v), 'builtin:weave', v);
  }
  for (const v of ['/uploads/mine.png', 'builtin:weave', '/brand/app-icon.svg', '/brand/mark.svg?v=2', '', null, undefined, 42]) {
    assert.equal(retireLegacyMark(v), v, String(v));
  }
});

test('stopping kills a running command instead of waiting out its timeout', async () => {
  const chatId = 'shell-stop-' + Date.now();
  const ac = new AbortController();
  const started = Date.now();
  const slow = process.platform === 'win32'
    ? 'ping -n 30 127.0.0.1 > nul'
    : 'sleep 30';
  const run = bash(chatId, slow, 60000, undefined, ac.signal);
  setTimeout(() => ac.abort(), 300);
  const r = await run;
  const elapsed = Date.now() - started;
  assert.equal(r.ok, false);
  assert.match(String(r.error || ''), /stopped by the user/i, JSON.stringify(r));
  assert.ok(elapsed < 15000, 'returned promptly rather than at the timeout: ' + elapsed + 'ms');
});

test('an already-aborted signal stops a command before it can run away', async () => {
  const chatId = 'shell-stop-pre-' + Date.now();
  const ac = new AbortController();
  ac.abort();
  const slow = process.platform === 'win32' ? 'ping -n 30 127.0.0.1 > nul' : 'sleep 30';
  const r = await bash(chatId, slow, 60000, undefined, ac.signal);
  assert.equal(r.ok, false);
  assert.match(String(r.error || ''), /stopped by the user/i, JSON.stringify(r));
});


const oqr = (call, result) =>
  '[[OQR:' + Buffer.from(JSON.stringify({ call, result }), 'utf8').toString('base64') + ']]';

test('historyText collapses many tool calls into one note, not a list', () => {
  let content = 'Working through the files.\n';
  for (let i = 1; i <= 12; i++) {
    content += oqr({ tool: 'create_file', path: 'lib/a' + i + '.py' }, { ok: true });
    content += oqr({ tool: 'bash', cmd: 'python lib/a' + i + '.py' }, { ok: true });
  }
  const out = historyText(content);
  assert.equal(out.includes('tool already run'), false, 'the imitable per-call marker is gone');
  assert.equal((out.match(/create_file/g) || []).length, 1, 'named once, not once per call');
  assert.ok(out.includes('create_file ×12'), 'counted: ' + out);
  assert.ok(out.includes('bash ×12'));
  assert.ok(out.includes('Working through the files.'), 'the real prose survives');
  assert.ok(out.split('\n').length < 6, 'stays compact: ' + JSON.stringify(out));
});

test('historyText reports failures and keeps a single-call turn readable', () => {
  const content = 'Trying it.' + oqr({ tool: 'bash', cmd: 'pytest' }, { ok: false, error: 'boom' });
  const out = historyText(content);
  assert.ok(out.includes('bash'), out);
  assert.equal(out.includes('×'), false, 'one call is not given a multiplier');
  assert.ok(out.includes('1 failed'), out);
});

test('historyText keeps the answers to questions asked during a turn', () => {
  const asked = oqr({ tool: 'ask_user', question: 'Which parser?' }, { ok: true, question: 'Which parser?', options: ['clap', 'argh'], answer: 'clap' });
  const out = historyText('Before I start:' + asked + 'Using clap.');
  assert.ok(out.includes('[Answers the user gave to your questions in this turn: "Which parser?" → clap.]'), out);
  assert.equal(out.includes('Tools already run'), false, 'a question alone is not reported as tool activity');
  const both = historyText(asked + oqr({ tool: 'bash', cmd: 'cargo add clap' }, { ok: true }));
  assert.ok(both.includes('Tools already run in this turn: bash') && both.includes('"Which parser?" → clap'), both);
});

test('historyText leaves a turn with no tool activity completely alone', () => {
  const plain = 'Just a normal reply with no tools.';
  assert.equal(historyText(plain), plain);
  assert.equal(historyText(''), '');
});


test('a stop flag survives independently of the per-step abort controller', () => {
  const chatId = 'chat-stop-1';
  stops.delete(chatId);
  assert.equal(stops.has(chatId), false);
  stops.add(chatId);
  assert.equal(stops.has(chatId), true, 'the flag is not tied to a controller');
  stops.delete(chatId);
});

test('flushing turns saves every running turn once and skips finished ones', () => {
  const saved = [];
  beginTurn('user-1', 'chat-flush-1', 'model-1');
  beginTurn('user-1', 'chat-flush-2', 'model-1');
  onTurnFlush('chat-flush-1', () => saved.push('one'));
  onTurnFlush('chat-flush-2', () => saved.push('two'));
  endTurn('chat-flush-2');
  flushTurns();
  endTurn('chat-flush-1');
  assert.deepEqual(saved, ['one']);
});

test('ending a turn clears its stop flag so the next reply is not killed', () => {
  const chatId = 'chat-stop-2';
  beginTurn('user-1', chatId, 'model-1');
  stops.add(chatId);
  endTurn(chatId);
  assert.equal(stops.has(chatId), false, 'a leaked flag would stop the next turn instantly');
});


test('a stop with no turn running does not kill the next turn', () => {
  const chatId = 'chat-stop-3';
  beginTurn('user-1', chatId, 'model-1');
  endTurn(chatId);
  stops.add(chatId);
  assert.equal(stops.has(chatId), true, 'the late stop is recorded with nothing to cancel');

  stops.delete(chatId);
  assert.equal(stops.has(chatId), false, 'the next turn starts un-stopped');
});


test('wireToolCalls emits the OpenAI shape, not the internal one', () => {
  const [c] = wireToolCalls('openai', [{ id: 'abc', name: 'create_file', argsText: '{"path":"a.txt"}' }]);
  assert.equal(c.type, 'function', 'llama.cpp rejects a call with no type');
  assert.equal(c.function.name, 'create_file');
  assert.equal(c.function.arguments, '{"path":"a.txt"}', 'openai wants arguments as a string');
  assert.equal(c.id, 'abc');
  assert.equal('argsText' in c, false, 'the internal field must not reach the wire');
  assert.equal('name' in c, false);
});

test('wireToolCalls gives ollama parsed arguments and fills a missing id', () => {
  const [c] = wireToolCalls('ollama', [{ name: 'view', argsText: '{"path":"a.txt"}' }]);
  assert.deepEqual(c.function.arguments, { path: 'a.txt' }, 'ollama wants an object');
  assert.equal(typeof c.id, 'string');
  assert.ok(c.id.length > 0, 'an id is invented rather than sent empty');
});

test('normalizeMessages routes assistant tool calls through the same conversion', () => {
  const out = normalizeMessages('openai', [
    { role: 'assistant', content: '', tool_calls: [{ id: 'x', name: 'bash', argsText: '{"cmd":"ls"}' }] },
    { role: 'tool', tool_call_id: 'x', name: 'bash', content: 'ok' }
  ]);
  assert.equal(out[0].tool_calls[0].type, 'function');
  assert.equal(out[0].content, null, 'an empty assistant turn sends null, not ""');
  assert.equal(out[1].tool_call_id, 'x');
});


test('a file the extension list rejects is still recognised as text by its bytes', () => {
  for (const name of ['config.abc', 'Procfile', 'notes', 'data.custom']) {
    assert.equal(isText(name), false, name + ' is not on the extension list');
  }
  assert.equal(looksTextual(Buffer.from('key = value\nother = 2\n')), true);
  assert.equal(looksTextual(Buffer.from('web: node app.js\n')), true);
});




test('normalizeSchedule clamps every field and falls back on nonsense', () => {
  assert.deepEqual(normalizeSchedule(null), { kind: 'daily', hour: 9, minute: 0 });
  assert.deepEqual(normalizeSchedule({ kind: 'nope' }), { kind: 'daily', hour: 9, minute: 0 });
  assert.deepEqual(normalizeSchedule({ kind: 'daily', hour: 99, minute: -4 }), { kind: 'daily', hour: 23, minute: 0 });
  assert.equal(normalizeSchedule({ kind: 'interval', everyMinutes: 1 }).everyMinutes, 5, 'a 1-minute interval is floored to 5');
  assert.deepEqual(normalizeSchedule({ kind: 'weekly', weekday: 12 }).days, [6], 'a legacy single weekday becomes a day list');
  assert.deepEqual(normalizeSchedule({ kind: 'weekly', days: [5, 1, 1, 'x', 9] }).days, [1, 5, 6], 'days are clamped, deduplicated and sorted');
  assert.deepEqual(normalizeSchedule({ kind: 'weekly', days: [] }).days, [1], 'an empty day list falls back to Monday');
  assert.equal(normalizeSchedule({ kind: 'daily', hour: 'x' }).hour, 9);
  assert.equal(normalizeSchedule([]).kind, 'daily', 'an array is not a schedule object');
});

test('nextRun always lands in the future and on an allowed day', () => {
  const base = new Date(2026, 7, 21, 12, 0, 0).getTime();
  const daily = nextRun({ kind: 'daily', hour: 9, minute: 30 }, base);
  assert.ok(daily > base);
  assert.equal(new Date(daily).getHours(), 9);
  assert.equal(new Date(daily).getMinutes(), 30);

  const weekdays = nextRun({ kind: 'weekdays', hour: 8, minute: 0 }, base);
  const day = new Date(weekdays).getDay();
  assert.ok(day >= 1 && day <= 5, 'weekdays never resolves to a weekend');

  const weekly = nextRun({ kind: 'weekly', weekday: 3, hour: 16, minute: 0 }, base);
  assert.equal(new Date(weekly).getDay(), 3);
  assert.ok(weekly > base);

  const several = nextRun({ kind: 'weekly', days: [1, 3], hour: 16, minute: 0 }, base);
  assert.equal(new Date(several).getDay(), 1, 'the nearest chosen day wins');
  const today = nextRun({ kind: 'weekly', days: [5], hour: 16, minute: 0 }, base);
  assert.equal(new Date(today).getDate(), new Date(base).getDate(), 'a chosen day later today runs today');

  assert.equal(nextRun({ kind: 'interval', everyMinutes: 60 }, base), base + 3600000);
  assert.equal(nextRun({ kind: 'once', at: base - 1000 }, base), 0, 'a past one-shot is not rescheduled');
  assert.equal(nextRun({ kind: 'once', at: base + 1000 }, base), base + 1000);
});

test('nextRun keeps the wall-clock time across a daylight saving change', () => {
  for (let day = 0; day < 365; day += 7) {
    const base = new Date(2026, 0, 1 + day, 10, 0, 0).getTime();
    for (const schedule of [{ kind: 'daily', hour: 9, minute: 0 }, { kind: 'weekly', weekday: 1, hour: 9, minute: 0 }]) {
      const next = new Date(nextRun(schedule, base));
      assert.equal(next.getHours(), 9);
      assert.equal(next.getMinutes(), 0);
    }
  }
});

test('isDue ignores disabled and unscheduled tasks', () => {
  const at = 1000;
  assert.equal(isDue({ enabled: 1, next_run: 999 }, at), true);
  assert.equal(isDue({ enabled: 1, next_run: 1001 }, at), false);
  assert.equal(isDue({ enabled: 0, next_run: 1 }, at), false);
  assert.equal(isDue({ enabled: 1, next_run: 0 }, at), false, 'next_run 0 means never');
  assert.equal(isDue(null, at), false);
});

test('a SKILL.md round-trips through parse and build', () => {
  const body = ['# Brand voice', '', 'Use this when writing.'].join('\n');
  const file = buildSkillFile({ name: 'Brand Voice!', description: 'Keeps drafts in my voice', body });
  assert.match(file, /^---\nname: brand-voice\ndescription: Keeps drafts in my voice\n---\n/);

  const back = parseSkillFile(file);
  assert.equal(back.name, 'brand-voice');
  assert.equal(back.description, 'Keeps drafts in my voice');
  assert.equal(back.body, body);
  assert.equal(back.hasFrontmatter, true);
});

test('parseSkillFile survives what an uploaded file actually looks like', () => {
  const bare = parseSkillFile(['# Just a heading', '', 'no frontmatter here'].join('\n'));
  assert.equal(bare.hasFrontmatter, false);
  assert.equal(bare.name, '', 'a name is never invented from the body');
  assert.equal(bare.body, ['# Just a heading', '', 'no frontmatter here'].join('\n'));

  const quoted = parseSkillFile(['---', 'name: "my-skill"', "description: 'quoted, with a comma'", '---', 'body'].join('\n'));
  assert.equal(quoted.name, 'my-skill', 'quotes are stripped');
  assert.equal(quoted.description, 'quoted, with a comma');

  const folded = parseSkillFile(['---', 'name: wrapped', 'description: first line', '  continued on the next', '---', 'body'].join('\n'));
  assert.equal(folded.description, 'first line continued on the next', 'an indented continuation folds into the value');

  const crlf = parseSkillFile(['---', 'name: crlf-skill', 'description: d', '---', 'body'].join('\r\n'));
  assert.equal(crlf.name, 'crlf-skill', 'CRLF frontmatter parses');

  const bom = parseSkillFile('﻿' + ['---', 'name: bom-skill', 'description: d', '---', 'body'].join('\n'));
  assert.equal(bom.name, 'bom-skill', 'a leading BOM does not hide the frontmatter');

  const proto = parseSkillFile(['---', 'name: ok-name', 'constructor: nope', '---', 'body'].join('\n'));
  assert.equal(proto.name, 'ok-name', 'a frontmatter key named constructor cannot reach Object.prototype');
});

test('skill names are normalised and validated at the boundary', () => {
  assert.equal(normalizeName('  My Skill!!  '), 'my-skill');
  assert.equal(normalizeName('---a---'), 'a');
  assert.equal(normalizeName('Skill 2.0'), 'skill-2-0');

  assert.ok(validate({ name: 'x', body: 'b' }).error, 'a one-character name is refused');
  assert.ok(validate({ name: 'ok-name', body: '   ' }).error, 'empty instructions are refused');
  assert.ok(validate({ name: 'taken', body: 'b' }, ['taken']).error, 'a duplicate name is refused');

  const ok = validate({ name: 'Good Name', description: ['line one', 'line two'].join('\n'), body: 'b' });
  assert.equal(ok.name, 'good-name');
  assert.equal(ok.description, 'line one line two', 'a description never carries a newline into the frontmatter');
  assert.equal(ok.enabled, true);
});

test('openFence tracks which code fence is still open', () => {
  assert.equal(openFence(''), null);
  assert.equal(openFence('just prose'), null);
  assert.deepEqual(openFence('```js\nconst a = 1;'), { mark: '`', len: 3 });
  assert.equal(openFence('```js\nconst a = 1;\n```'), null, 'a matching close ends it');
  assert.deepEqual(openFence('~~~\nyaml: here'), { mark: '~', len: 3 }, 'tildes open a fence too');
  assert.deepEqual(openFence('```\na\n~~~'), { mark: '`', len: 3 }, 'the other character does not close it');
  assert.equal(openFence('````\na\n`````'), null, 'a longer closing run is still a close');
  assert.deepEqual(openFence('`````\na\n```'), { mark: '`', len: 5 }, 'but a shorter one is not');
  assert.deepEqual(openFence('```js\na\n``` trailing'), { mark: '`', len: 3 }, 'a close may not carry text');
  assert.equal(openFence('   ```\na\n   ```'), null, 'up to three spaces of indent is still a fence');
  assert.equal(openFence('Use ``` to open a block.'), null, 'a backtick run inside a sentence is not a fence');
  assert.deepEqual(openFence('```\na\n```\n```py\nb'), { mark: '`', len: 3 }, 'the last one wins');
});

test('seamFor closes the reply off so the next block starts clean', () => {
  assert.equal(seamFor(''), '', 'nothing written, nothing to close');
  assert.equal(seamFor('   \n  '), '', 'whitespace only is nothing written');
  assert.equal(seamFor('half a senten'), '\n\n', 'finish the line, then leave a blank one');
  assert.equal(seamFor('done.\n'), '\n', 'already at a line end, so only the blank line');
  assert.equal(seamFor('done.\n\n'), '', 'already separated');
  assert.equal(seamFor('```js\nconst a = 1;'), '\n```\n\n', 'an open fence is closed before the blank line');
  assert.equal(seamFor('~~~\nkey: val'), '\n~~~\n\n', 'with the character it was opened with');
  assert.equal(seamFor('````\nx'), '\n````\n\n', 'and at the length it was opened with');
  assert.match(seamFor('```js\nconst a = 1;'), /\n$/, 'a seam always ends on a new line');
});

test('a steer tells the model whether anything is already on screen', () => {
  const before = steerInstruction(['be terser'], false, false);
  assert.match(before, /Before you wrote anything/);
  assert.match(before, /- be terser/);
  assert.doesNotMatch(before, /cannot be taken back/, 'nothing to warn about yet');

  const during = steerInstruction(['be terser', 'use python'], true, false);
  assert.match(during, /interrupted you mid-reply/);
  assert.match(during, /- be terser\n- use python/, 'every note is listed');
  assert.match(during, /closed off cleanly/);

  const inBlock = steerInstruction(['stop'], true, true);
  assert.match(inBlock, /do not write a closing fence/, 'the seam already closed it');
});

test('the loop guard stops a turn repeating one failing call', () => {
  const g = createLoopGuard();
  const call = [{ name: 'bash', argsText: '{"cmd":"nope"}' }];
  assert.equal(g.note({ calls: call, ok: 0, failed: 1, failKinds: ['bash:not_found'] }), '', 'once is not a loop');
  assert.equal(g.note({ calls: call, ok: 0, failed: 1, failKinds: ['bash:not_found'] }), 'failing', 'the identical call twice is');
});

test('the loop guard catches the same failure behind wobbling arguments', () => {
  const g = createLoopGuard();
  const kinds = ['bash:not_found'];
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'a' }], ok: 0, failed: 1, failKinds: kinds }), '');
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'b' }], ok: 0, failed: 1, failKinds: kinds }), '');
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'c' }], ok: 0, failed: 1, failKinds: kinds }), 'failing');
});

test('the loop guard resets the moment anything works', () => {
  const g = createLoopGuard();
  const kinds = ['bash:not_found'];
  g.note({ calls: [{ name: 'bash', argsText: 'a' }], ok: 0, failed: 1, failKinds: kinds });
  g.note({ calls: [{ name: 'bash', argsText: 'b' }], ok: 0, failed: 1, failKinds: kinds });
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'c' }], ok: 1, failed: 0, failKinds: [] }), '',
    'a successful step is progress');
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'd' }], ok: 0, failed: 1, failKinds: kinds }), '',
    'and the count started over');
});

test('the loop guard leaves a step that failed differently each time alone', () => {
  const g = createLoopGuard();
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'a' }], ok: 0, failed: 1, failKinds: ['bash:not_found'] }), '');
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'b' }], ok: 0, failed: 1, failKinds: ['bash:timeout'] }), '');
  assert.equal(g.note({ calls: [{ name: 'bash', argsText: 'c' }], ok: 0, failed: 1, failKinds: ['bash:blocked'] }), '',
    'a model working through different problems is making progress');
});

test('the loop guard ignores a step that made no calls at all', () => {
  const g = createLoopGuard();
  assert.equal(g.note({ calls: [], ok: 0, failed: 0, failKinds: [] }), '');
  assert.equal(g.note({ calls: [], ok: 0, failed: 0, failKinds: [] }), '', 'no calls is not a failing loop');
});

test('the loop guard stops a turn that keeps repeating a call with the same result', () => {
  const g = createLoopGuard();
  const read = [{ name: 'artifact_read', argsText: '{"name":"icon.svg"}' }];
  assert.equal(g.note({ calls: read, ok: 1, failed: 0, repeated: 0 }), '', 'the first read is new');
  assert.equal(g.note({ calls: read, ok: 1, failed: 0, repeated: 1 }), '');
  assert.equal(g.note({ calls: read, ok: 1, failed: 0, repeated: 1 }), '');
  assert.equal(g.note({ calls: read, ok: 1, failed: 0, repeated: 1 }), 'repeating', 'three idle steps in a row is a loop');
});

test('the loop guard lets a step with any new result reset the idle count', () => {
  const g = createLoopGuard();
  const calls = [{ name: 'a', argsText: '' }, { name: 'b', argsText: '' }];
  g.note({ calls, ok: 2, failed: 0, repeated: 2 });
  g.note({ calls, ok: 2, failed: 0, repeated: 2 });
  assert.equal(g.note({ calls, ok: 2, failed: 0, repeated: 1 }), '', 'one fresh result is progress');
  assert.equal(g.note({ calls, ok: 2, failed: 0, repeated: 2 }), '');
});

test('the libraries shared with the client are byte-identical copies', () => {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const repo = path.dirname(root);
  const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  for (const name of ['toolproto', 'promptblocks', 'presets', 'badges', 'safeurl', 'modelsize']) {
    assert.equal(read(path.join(repo, 'client', 'src', 'lib', name + '.js')), read(path.join(root, 'lib', 'shared', name + '.js')),
      `client/src/lib/${name}.js and server/lib/shared/${name}.js must be kept identical`);
  }
});

test('every preset is a complete registry entry', async () => {
  const { PRESETS, DEFAULT_PRESET, presetId, presetById, isPreset } = await import('../lib/shared/presets.js');
  assert.ok(isPreset(DEFAULT_PRESET));
  assert.equal(presetId('nonsense'), DEFAULT_PRESET);
  assert.equal(presetById(undefined).id, DEFAULT_PRESET);
  const keys = Object.keys(PRESETS[0]).sort();
  for (const p of PRESETS) {
    assert.deepEqual(Object.keys(p).sort(), keys, p.id + ' declares the same fields as every other preset');
    assert.deepEqual(Object.keys(p.model).sort(), Object.keys(PRESETS[0].model).sort(), p.id + ' model defaults');
    assert.ok(p.palettes.dark && p.palettes.light, p.id + ' names a dark and a light palette');
  }
});

test('badges follow what a model supports, minus the ones an admin switched off', () => {
  const plain = { sandbox_allowed: 0 };
  assert.deepEqual(badgesOf(plain), ['text']);
  assert.deepEqual(badgesOf({ ...plain, has_vision: 1 }), ['text', 'vision'], 'every model reads and writes text; vision is added on top');
  assert.deepEqual(badgesOf({ ...plain, has_vision: 1, kwargs: [{ name: 'enable_thinking' }] }), ['text', 'vision', 'reasoning']);
  assert.deepEqual(badgesOf({ ...plain, has_reasoning: 1, badges_off: ['text'] }), ['reasoning']);
  assert.deepEqual(badgesOf({ ...plain, reasoning_collapsible: 0 }), ['text', 'reasoning']);
  assert.deepEqual(badgesOf({ ...plain, kwargs: [{ name: 'top_k' }] }), ['text'], 'an unrelated kwarg is not reasoning');
  assert.deepEqual(badgesOf({}), ['text', 'code'], 'the sandbox is allowed unless switched off');
  assert.deepEqual(badgesOf({ ...plain }, { webSearch: true }), ['text', 'web'], 'web search is on per model unless switched off');
  assert.deepEqual(badgesOf({ ...plain, web_search_allowed: 1 }), ['text'], 'but only once the workspace has web search');
  assert.deepEqual(badgesOf({ ...plain, num_ctx: 131072 }), ['text', 'long']);
  assert.deepEqual(badgesOf({ ...plain, num_ctx: 32768 }), ['text']);
  assert.deepEqual(badgesOf({ kind: 'router', has_vision: 1, num_ctx: 200000 }, { webSearch: true }), ['auto'], 'a router only says it routes');
  assert.deepEqual(sanitizeBadgesOff(['reasoning', 'bogus', 'text', 'text', 3]), ['text', 'reasoning']);
  assert.deepEqual(sanitizeBadgesOff('text'), []);
});

test('the client and server agree on the brand icon paths', async () => {
  const server = await import('../lib/appearance/brand.js');
  const client = await import('../../client/src/lib/brand.js');
  for (const key of ['MODEL_WEAVE', 'BRAND_FRAME', 'BRAND_FAVICON_DARK', 'BRAND_FAVICON_LIGHT']) {
    assert.deepEqual(client[key], server[key], `${key} differs between client/src/lib/brand.js and server/lib/brand.js`);
  }
});

test('a theme document only keeps properties the builder can produce', () => {
  const doc = sanitizeDoc({
    basePreset: 'openai',
    tokens: { color: { accent: '#4f9cf9' }, bogus: { x: 'y' } },
    content: { 'nav.new': 'Start', '  ': 'dropped' },
    elements: {
      greeting: { style: { fontSize: '40px', position: 'fixed', notACssProp: '1' }, hidden: true, order: 3 },
      empty: { style: {} }
    },
    slots: { 'sidebar.top': [{ id: 'n1', type: 'note', props: { text: 'hi' } }] },
    css: '.x { color: red }'
  });
  assert.equal(doc.basePreset, 'openai');
  assert.deepEqual(doc.tokens, { color: { accent: '#4f9cf9' }, bogus: { x: 'y' } });
  assert.deepEqual(doc.content, { 'nav.new': 'Start' });
  assert.deepEqual(doc.elements.greeting.style, { fontSize: '40px', position: 'fixed' });
  assert.equal(doc.elements.greeting.hidden, true);
  assert.equal(doc.elements.greeting.order, 3);
  assert.equal('empty' in doc.elements, false, 'an element with nothing set is not stored');
  assert.equal(doc.slots['sidebar.top'][0].type, 'note');
});

test('a theme document cannot smuggle anything out of a css declaration', () => {
  const doc = sanitizeDoc({
    elements: {
      greeting: {
        style: {
          color: 'red} body{display:none',
          background: 'url(https://evil.example/x.png)',
          fontFamily: 'a; behavior: url(x)',
          borderColor: 'expression(alert(1))',
          backgroundImage: 'javascript:alert(1)'
        }
      }
    }
  });
  assert.equal(doc.elements.greeting, undefined, 'every unsafe value is dropped, leaving nothing to store');
});

test('a theme document survives a hostile shape without throwing', () => {
  for (const raw of [null, 'nope', 42, [], { elements: 'x', tokens: [], slots: 7, content: null }]) {
    const doc = sanitizeDoc(raw);
    assert.deepEqual(doc.elements, {});
    assert.deepEqual(doc.tokens, {});
    assert.deepEqual(doc.slots, {});
    assert.equal(doc.basePreset, 'anthropic', 'an unrecognised preset falls back rather than propagating');
  }
});

test('theme element states and breakpoints are limited to the ones the inspector offers', () => {
  const doc = sanitizeDoc({
    elements: {
      navItem: {
        states: { hover: { color: '#fff' }, onMars: { color: '#f00' } },
        responsive: { mobile: { hidden: true }, watch: { hidden: true } },
        animation: { name: 'fade', duration: 99999, delay: -5, easing: 'ease-out' }
      }
    }
  });
  const el = doc.elements.navItem;
  assert.deepEqual(Object.keys(el.states), ['hover']);
  assert.deepEqual(Object.keys(el.responsive), ['mobile']);
  assert.equal(el.animation.duration, 5000, 'a duration is capped rather than rejected');
  assert.equal(el.animation.delay, 0);
});

test('the unpublished counter counts what actually differs, not what a theme sets', () => {
  const published = { elements: { sidebar: { style: { width: '260px', color: 'red' } } }, tokens: { color: { accent: '#111' } } };
  assert.equal(docDiffCount(published, JSON.parse(JSON.stringify(published))), 0);

  const staged = { elements: { sidebar: { style: { width: '300px', color: 'red' }, hidden: true } }, tokens: { color: { accent: '#111' } } };
  assert.equal(docDiffCount(published, staged), 2);

  assert.equal(docDiffCount({}, published), 3);
});

test('the Blank layout ships as a preset that keeps a member’s own theme working', () => {
  const doc = blankLayoutDoc();
  assert.equal(doc.basePreset, 'anthropic', 'Blank is the plain preset with its decoration turned down');
  assert.ok(Object.keys(doc.elements).length > 5);
  const values = [
    ...Object.values(doc.tokens).flatMap(g => Object.values(g)),
    ...Object.values(doc.elements).flatMap(el => Object.values(el.style || {}))
  ];
  for (const v of values) {
    assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(v), 'Blank must not hardcode a colour, found: ' + v);
  }
});

test('an existing workspace picks up a builtin layout it predates', () => {
  const older = { v: 1, activeId: 'anthropic', themes: [
    { id: 'anthropic', name: 'Anthropic', basePreset: 'anthropic', builtin: true, doc: {} },
    { id: 'openai', name: 'OpenAI', basePreset: 'openai', builtin: true, doc: {} }
  ] };
  const store = normalizeStoreForTest(older);
  const ids = store.themes.map(t => t.id);
  assert.ok(ids.includes('blank'), 'the seed list is what decides which layouts ship');
  assert.equal(store.activeId, 'anthropic', 'topping up never changes which theme is live');
  assert.equal(store.themes.find(t => t.id === 'anthropic').note, 'The native layout',
    'a builtin blurb comes from the seed list, not from whatever an older store saved');
});

test('a builtin theme saved under a retired name takes the current one, a renamed one keeps its own', () => {
  const store = normalizeStoreForTest({ v: 1, activeId: 'anthropic', themes: [
    { id: 'anthropic', name: 'Anthropic', basePreset: 'anthropic', builtin: true, doc: {} },
    { id: 'openai', name: 'My dark one', basePreset: 'openai', builtin: true, doc: {} }
  ] });
  assert.equal(store.themes.find(t => t.id === 'anthropic').name, 'Quill');
  assert.equal(store.themes.find(t => t.id === 'openai').name, 'My dark one');
});

test('extractZip: the entry cap counts dependency files too', async () => {
  const chatId = 'ziptest-' + Date.now();
  const entries = [];
  for (let i = 0; i < 6000; i++) entries.push({ name: `node_modules/pkg${i}/index.js`, data: Buffer.from('x') });
  entries.push({ name: 'app.js', data: Buffer.from('real file') });

  const zipPath = 'bundle.zip';
  sandboxFiles.importBuffer(chatId, zipPath, zipBuffer(entries));
  const r = sandboxFiles.extractZip(chatId, zipPath);
  try {
    assert.equal(r.ok, true);
    assert.ok(r.deps <= 5000, `wrote ${r.deps} dependency files, expected the 5000 cap to hold`);
    assert.ok(r.skipped !== 0 || r.note, 'the caller is told entries were skipped');
    const listed = sandboxFiles.list(chatId, { all: true });
    assert.ok(listed.length <= 5002, `${listed.length} files on disk, expected the cap to bound it`);
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('extractZip: an ordinary archive still extracts whole', async () => {
  const chatId = 'ziptest2-' + Date.now();
  sandboxFiles.importBuffer(chatId, 'small.zip', zipBuffer([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'src/b.js', data: Buffer.from('const x = 1;') },
    { name: 'node_modules/dep/i.js', data: Buffer.from('dep') }
  ]));
  const r = sandboxFiles.extractZip(chatId, 'small.zip');
  try {
    assert.equal(r.ok, true);
    assert.equal(r.count, 2, 'two listed files');
    assert.equal(r.deps, 1, 'the dependency file was written but hidden');
    assert.equal(sandboxFiles.readText(chatId, 'a.txt'), 'hello');
    assert.equal(sandboxFiles.readText(chatId, 'node_modules/dep/i.js'), 'dep');
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('an edit made outside the file tools is kept as its own version before the next write', () => {
  const chatId = 'outside-' + Date.now();
  try {
    sandboxFiles.createFile(chatId, 'a.txt', 'one');
    fs.writeFileSync(resolveSafe(chatId, 'a.txt'), 'two', 'utf8');
    const r = sandboxFiles.createFile(chatId, 'a.txt', 'three');
    assert.equal(r.v, 3);
    assert.equal(r.created, false);
    assert.equal(readVersion(chatId, 'a.txt', 2), 'two');
    fs.writeFileSync(resolveSafe(chatId, 'made-by-command.txt'), 'x\ny', 'utf8');
    assert.equal(sandboxFiles.strReplace(chatId, 'made-by-command.txt', 'x', 'z').v, 2);
    assert.equal(readVersion(chatId, 'made-by-command.txt', 1), 'x\ny');
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('a command runs only when the caller says it may', async () => {
  const chatId = 'nocommands-' + Date.now();
  try {
    for (const tool of ['bash', 'run', 'shell']) {
      const r = await execTool(chatId, { tool, cmd: 'echo hi', commands: 'direct' });
      assert.deepEqual([r.ok, r.error], [false, 'Commands cannot run here.'], tool);
    }
    assert.equal((await execTool(chatId, { tool: 'create_file', path: 'a.txt', content: 'x' })).ok, true, 'files still work');
    assert.match((await execTool(chatId, { tool: 'bash', cmd: 'echo hi' }, 0, null, { commands: 'direct' })).output, /hi/);
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('a link inside a workspace never opens something outside it', (t) => {
  const chatId = 'links-' + Date.now();
  const secret = path.join(path.dirname(dirFor(chatId)), 'secret-' + Date.now());
  fs.mkdirSync(secret, { recursive: true });
  fs.writeFileSync(path.join(secret, 'key.txt'), 'top secret');
  try {
    sandboxFiles.createFile(chatId, 'inside.txt', 'mine');
    const root = dirFor(chatId);
    try {
      fs.symlinkSync(secret, path.join(root, 'out'), 'junction');
      if (process.platform !== 'win32') {
        fs.symlinkSync(path.join(secret, 'key.txt'), path.join(root, 'key.txt'));
        fs.symlinkSync('inside.txt', path.join(root, 'ok.txt'));
        fs.symlinkSync('/nowhere/at/all', path.join(root, 'dangling.txt'));
      }
    } catch (e) { t.skip('links cannot be made here: ' + e.code); return; }
    const outside = process.platform === 'win32' ? ['out/key.txt', 'out/new.txt'] : ['out/key.txt', 'out/new.txt', 'key.txt', 'dangling.txt'];
    for (const p of outside) {
      assert.throws(() => sandboxFiles.readBuffer(chatId, p), /link to somewhere outside/, p);
      assert.throws(() => sandboxFiles.createFile(chatId, p, 'x'), /link to somewhere outside/, p);
      assert.throws(() => sandboxFiles.view(chatId, p), /link to somewhere outside/, p);
    }
    const listed = sandboxFiles.list(chatId, { all: true }).map(f => f.path);
    assert.deepEqual(listed, process.platform === 'win32' ? ['inside.txt'] : ['inside.txt', 'ok.txt']);
    assert.ok(!sandboxFiles.zipAll(chatId).includes('top secret'), 'a download never carries it');
    assert.equal(sandboxFiles.deleteFile(chatId, 'out').ok, true, 'the link itself can be removed');
    assert.equal(fs.readFileSync(path.join(secret, 'key.txt'), 'utf8'), 'top secret', 'and what it pointed at is untouched');
  } finally {
    sandboxFiles.remove(chatId);
    fs.rmSync(secret, { recursive: true, force: true });
  }
});

test('a workspace is closed to the app while a command runs in it', () => {
  const chatId = 'locked-' + Date.now();
  try {
    sandboxFiles.createFile(chatId, 'a.txt', 'x');
    const before = sandboxFiles.list(chatId);
    lockWorkspace(chatId, before);
    assert.equal(isBusy(chatId), true);
    assert.throws(() => lockWorkspace(chatId, []), /still running/);
    assert.throws(() => sandboxFiles.readBuffer(chatId, 'a.txt'), /still running/);
    assert.throws(() => sandboxFiles.createFile(chatId, 'b.txt', 'y'), /still running/);
    assert.deepEqual(sandboxFiles.list(chatId), before, 'the listing is the one from before the command');
    sandboxFiles.remove(chatId);
    assert.equal(fs.existsSync(dirFor(chatId)), true, 'deleting waits for the command');
    unlockWorkspace(chatId);
    assert.equal(fs.existsSync(dirFor(chatId)), false);
  } finally {
    unlockWorkspace(chatId);
    sandboxFiles.remove(chatId);
  }
});

test('command output keeps its start and end and stops a flood', () => {
  let floods = 0;
  const c = createCapture(() => { floods++; });
  c.push('out', Buffer.from('start'));
  c.push('err', Buffer.from('oops'));
  assert.deepEqual(c.read(), { transcript: 'startoops', stderr: 'oops' });
  c.push('out', Buffer.alloc(FLOOD_BYTES, 'x'));
  c.push('out', Buffer.from('ignored'));
  assert.equal(floods, 1);
  const { transcript } = c.read();
  assert.ok(transcript.startsWith('startoops') && transcript.length < 30000);
  assert.match(posixScript("/w/it's", 'ls', { cpuSeconds: 5 }), /cd '\/w\/it'\\''s' \|\| exit 1/);
});

test('changing what an MCP server runs is told apart from everything else', () => {
  assert.equal(changesCommand({ name: 'x', command: 'npx thing' }), true, 'a new server runs a command unless it says http');
  assert.equal(changesCommand({ name: 'x', transport: 'http', url: 'http://localhost:1/mcp' }), false);
  assert.equal(changesCommand({}), true);
});

test('a saved call keeps the text it wrote, up to a limit', () => {
  assert.deepEqual(cleanCall({ tool: 'str_replace', path: 'a.js', old_str: 'x', new_str: 'y' }), { tool: 'str_replace', path: 'a.js', old_str: 'x', new_str: 'y' });
  const long = cleanCall({ tool: 'create_file', path: 'a.js', content: 'z'.repeat(9000) });
  assert.equal(long.content.length, 6000);
  assert.equal(long.clipped, true);
  assert.equal(cleanCall({ tool: 'view', path: 'a.js', content: 'ignored' }).content, undefined);
});

test('undoing a reply deletes what it created and restores what it edited', () => {
  const chatId = 'undo-' + Date.now();
  const run = (tool, path, r) => encodeRecord({ call: { tool, path }, result: r });
  try {
    sandboxFiles.createFile(chatId, 'kept.txt', 'before');
    const content = run('create_file', 'new.txt', sandboxFiles.createFile(chatId, 'new.txt', 'fresh'))
      + run('str_replace', 'kept.txt', sandboxFiles.strReplace(chatId, 'kept.txt', 'before', 'middle'))
      + run('str_replace', 'kept.txt', sandboxFiles.strReplace(chatId, 'kept.txt', 'middle', 'after'));
    const { files, reversible } = turnChanges(content);
    assert.equal(reversible, true);
    assert.deepEqual(files, [
      { path: 'new.txt', created: true, before: 0, after: 1 },
      { path: 'kept.txt', created: false, before: 1, after: 3 }
    ]);
    sandboxFiles.createFile(chatId, 'kept.txt', 'edited by hand');
    assert.equal(undoChanges(chatId, files), 'changed');
    assert.equal(sandboxFiles.readText(chatId, 'new.txt'), 'fresh', 'a refused undo touches nothing');
    const now = files.map(f => (f.path === 'kept.txt' ? { ...f, after: versionOf(chatId, 'kept.txt') } : f));
    assert.equal(undoChanges(chatId, now), 'undone');
    assert.equal(sandboxFiles.readText(chatId, 'kept.txt'), 'before');
    assert.deepEqual(sandboxFiles.list(chatId).map(f => f.path), ['kept.txt']);
    assert.equal(turnChanges(content + run('delete_file', 'x', { ok: true })).reversible, false);
    assert.equal(turnChanges('no tools here').reversible, false);
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('copyFile stamps every file in a copied directory', async () => {
  const chatId = 'copytest-' + Date.now();
  sandboxFiles.createFile(chatId, 'src/a.txt', 'A');
  sandboxFiles.createFile(chatId, 'src/deep/b.txt', 'B');
  sandboxFiles.createFile(chatId, 'unrelated.txt', 'C');
  const r = sandboxFiles.copyFile(chatId, 'src', 'copy');
  try {
    assert.equal(r.ok, true);
    assert.equal(r.count, 2, 'both files under the copy were versioned, and nothing outside it');
    assert.equal(sandboxFiles.readText(chatId, 'copy/a.txt'), 'A');
    assert.equal(sandboxFiles.readText(chatId, 'copy/deep/b.txt'), 'B');
  } finally {
    sandboxFiles.remove(chatId);
  }
});

test('mcpToolName: an ordinary name is just the prefix and the tool', () => {
  assert.equal(mcpToolName('files', 'read'), 'mcp_files_read');
  assert.ok(mcpToolName('files', 'read').length <= MCP_NAME_MAX);
});

test('mcpToolName: two long names on one server stay distinct', () => {
  const slug = 'acme_data_platform_v2';
  const a = mcpToolName(slug, 'fetch_customer_subscription_billing_history_detailed');
  const b = mcpToolName(slug, 'fetch_customer_subscription_billing_history_summary');
  assert.notEqual(a, b);
  assert.ok(a.length <= MCP_NAME_MAX, `${a.length} chars`);
  assert.ok(b.length <= MCP_NAME_MAX, `${b.length} chars`);
});

test('mcpToolName is stable, so the same tool keeps the same name', () => {
  const once = mcpToolName('s', 'x'.repeat(90));
  const twice = mcpToolName('s', 'x'.repeat(90));
  assert.equal(once, twice);
});

test('mcpToolName never exceeds the cap, whatever it is given', () => {
  for (const slug of ['a', 'a'.repeat(24)]) {
    for (const tool of ['b', 'b'.repeat(80), 'weird_name_' + 'z'.repeat(200)]) {
      assert.ok(mcpToolName(slug, tool).length <= MCP_NAME_MAX, `${slug}/${tool.length}`);
    }
  }
});

test('sanitizeDocsConfig fills every field from the defaults', () => {
  const c = sanitizeDocsConfig(null);
  assert.equal(c.title, DOCS_DEFAULTS.title);
  assert.equal(c.navLabel, 'Models');
  assert.equal(c.featureLabel, 'Feature');
  assert.equal(c.tilesTitle, 'Get started');
  assert.equal(c.outro, '');
  assert.deepEqual(c.sections, []);
  assert.deepEqual(c.links, []);
  assert.deepEqual(c.tiles, []);
});

test('sanitizeDocsConfig keeps the overview tiles an admin wrote, and drops untitled ones', () => {
  const c = sanitizeDocsConfig({ tiles: [{ title: 'Quickstart', desc: 'First call', url: '/docs' }, { desc: 'no title' }] });
  assert.deepEqual(c.tiles, [{ title: 'Quickstart', desc: 'First call', url: '/docs' }]);
});

test('sanitizeDocsConfig derives a page id from the title and keeps ids unique', () => {
  const c = sanitizeDocsConfig({
    sections: [{ label: 'Guides', pages: [{ title: 'Choosing a Model' }, { title: 'Choosing a model' }, {}] }]
  });
  assert.deepEqual(c.sections[0].pages.map(p => p.id), ['choosing-a-model', 'choosing-a-model-1', 'page-3']);
  assert.equal(c.sections[0].id, 'guides');
  assert.equal(c.sections[0].pages[2].title, 'Untitled');
});

test('sanitizeDocsConfig caps the shape a client can send', () => {
  const c = sanitizeDocsConfig({
    title: 'x'.repeat(400),
    sections: Array.from({ length: 40 }, (_, i) => ({ label: 'S' + i, pages: [] })),
    links: Array.from({ length: 40 }, () => ({ label: 'l', url: 'u' }))
  });
  assert.equal(c.title.length, 120);
  assert.equal(c.sections.length, 12);
  assert.equal(c.links.length, 8);
});

test('sanitizeDocsConfig drops a link with no label, and marks external ones', () => {
  const c = sanitizeDocsConfig({ links: [{ label: '', url: 'https://x' }, { label: 'Docs', url: '/docs', ext: 1 }] });
  assert.deepEqual(c.links, [{ label: 'Docs', url: '/docs', ext: true }]);
});

test('readDocsConfig parses a stored JSON string and survives a corrupt one', () => {
  assert.equal(readDocsConfig(() => JSON.stringify({ navLabel: 'Engines' })).navLabel, 'Engines');
  assert.equal(readDocsConfig(() => '{not json').navLabel, 'Models');
  assert.equal(readDocsConfig(() => null).navLabel, 'Models');
});

test('per-model docs lists drop empty rows and cap their length', () => {
  assert.deepEqual(sanitizePairs([{ label: '', value: '' }, { label: 'Chat', value: 'x' }]), [{ label: 'Chat', value: 'x' }]);
  assert.equal(sanitizePairs(Array.from({ length: 40 }, () => ({ label: 'a' }))).length, 12);
  assert.deepEqual(sanitizeCards([{ desc: 'no title' }, { title: 'T', desc: 'D', url: 'U' }]), [{ title: 'T', desc: 'D', url: 'U' }]);
  assert.deepEqual(sanitizeStrList(['  a ', '', 'b']), ['a', 'b']);
  assert.deepEqual(sanitizeStrList('not an array'), []);
});

const cspReq = (headers = {}, encrypted = false) => ({ socket: { encrypted }, headers: { host: 'localhost:3001', ...headers } });
const cspMap = (req) => new Map(localOnlyCsp(req).split('; ').map(d => {
  const [name, ...sources] = d.split(' ');
  return [name, sources];
}));

test('the policy names every directive that keeps the page on this origin', () => {
  const csp = cspMap(cspReq());
  for (const d of ['default-src', 'base-uri', 'form-action', 'frame-ancestors', 'object-src',
    'script-src', 'style-src', 'img-src', 'media-src', 'font-src', 'worker-src', 'child-src', 'connect-src']) {
    assert.ok(csp.has(d), `missing directive: ${d}`);
  }
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
});

test('no directive admits a source that is not this origin', () => {
  const allowed = new Set(["'self'", "'none'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'data:', 'blob:']);
  for (const [name, sources] of cspMap(cspReq())) {
    for (const src of sources) {
      if (allowed.has(src)) continue;
      assert.match(src, /^wss?:[/][/]localhost:3001$/, `${name} allows an off-origin source: ${src}`);
    }
  }
});

test('script-src allows wasm but never eval', () => {
  const script = cspMap(cspReq()).get('script-src');
  assert.ok(script.includes("'wasm-unsafe-eval'"), 'the local tokenizer needs wasm');
  assert.ok(!script.includes("'unsafe-eval'"));
});

test('connect-src follows the scheme the page was served over', () => {
  assert.ok(cspMap(cspReq()).get('connect-src').includes('ws://localhost:3001'));
  assert.ok(cspMap(cspReq({}, true)).get('connect-src').includes('wss://localhost:3001'));
  assert.ok(cspMap(cspReq({ 'x-forwarded-proto': 'https, http' })).get('connect-src').includes('wss://localhost:3001'));
});

test('connect-src covers both the proxy host and the real one, without repeating either', () => {
  const sources = cspMap(cspReq({ 'x-forwarded-host': 'quill.example' })).get('connect-src');
  assert.deepEqual(sources, ["'self'", 'ws://quill.example', 'ws://localhost:3001']);
  assert.deepEqual(cspMap(cspReq({ 'x-forwarded-host': 'localhost:3001' })).get('connect-src'), ["'self'", 'ws://localhost:3001']);
});

test('a host that would break out of the directive is dropped, not escaped', () => {
  for (const host of ['evil.test; script-src *', 'evil.test *', "a'self'", 'ev	il.test']) {
    const csp = localOnlyCsp(cspReq({ host }));
    assert.ok(!csp.includes('evil.test'), `hostile host survived: ${host}`);
    assert.ok(!csp.includes('*'), `wildcard reached the policy via: ${host}`);
  }
});

test('with local-only off the page still cannot be framed, rebased or given plugins', () => {
  const csp = new Map(baseCsp().split('; ').map(d => { const [name, ...sources] = d.split(' '); return [name, sources]; }));
  assert.deepEqual(csp.get('frame-ancestors'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.deepEqual(csp.get('base-uri'), ["'self'"]);
  assert.deepEqual(csp.get('form-action'), ["'self'"]);
  assert.ok(!csp.has('default-src'), 'a workspace that allows remote content keeps loading it');
});

test('safeUrl keeps web, mail and relative links and drops every other scheme', () => {
  for (const ok of ['https://example.com/a?b=1', 'http://example.com', 'mailto:me@example.com', '/docs/models', 'gpt-5', '#top', '']) {
    assert.equal(safeUrl(ok), ok, `should keep: ${ok}`);
  }
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'blob:https://x/y', 'file:///etc/passwd']) {
    assert.equal(safeUrl(bad), '', `should drop: ${JSON.stringify(bad)}`);
  }
  assert.equal(safeUrl(null), '');
  assert.equal(safeUrl(undefined), '');
});

test('docs cards and links lose a script address before they are stored', () => {
  assert.deepEqual(sanitizeCards([{ title: 'T', url: 'javascript:alert(1)' }, { title: 'U', url: 'https://example.com' }]),
    [{ title: 'T', desc: '', url: '' }, { title: 'U', desc: '', url: 'https://example.com' }]);
  const cfg = sanitizeDocsConfig({ links: [{ label: 'Bad', url: 'data:text/html,x' }, { label: 'Good', url: '/docs/x' }] });
  assert.deepEqual(cfg.links.map(l => l.url), ['', '/docs/x']);
});

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('with the queue off a turn runs straight away', async () => {
  let waited = 0;
  assert.equal(await runQueued(false, 'a', () => { waited++; }, () => 'ran'), 'ran');
  assert.equal(waited, 0);
});

test('turns on the same model do not wait for each other', async () => {
  const first = deferred();
  let waited = 0;
  const a = runQueued(true, 'a', () => { waited++; }, () => first.promise);
  const b = runQueued(true, 'a', () => { waited++; }, () => 'b');
  assert.equal(await b, 'b', 'the second turn must not block behind the first');
  assert.equal(waited, 0);
  first.resolve('a');
  await a;
});

test('a turn on another model waits, is told it is waiting, and then runs', async () => {
  const first = deferred();
  const waits = [];
  let bStarted = false;
  const a = runQueued(true, 'a', () => waits.push('a'), () => first.promise);
  const b = runQueued(true, 'b', () => waits.push('b'), () => { bStarted = true; return 'b'; });
  await Promise.resolve();
  assert.deepEqual(waits, ['b'], 'only the queued turn is told it is waiting');
  assert.equal(bStarted, false);
  first.resolve('a');
  assert.equal(await a, 'a');
  assert.equal(await b, 'b');
});

test('everything queued for the same model is released together', async () => {
  const first = deferred();
  const held = deferred();
  const a = runQueued(true, 'a', () => {}, () => first.promise);
  const running = [];
  const b1 = runQueued(true, 'b', () => {}, () => { running.push('b1'); return held.promise; });
  const b2 = runQueued(true, 'b', () => {}, () => { running.push('b2'); return held.promise; });
  const c = runQueued(true, 'c', () => {}, () => 'c');
  first.resolve('a');
  await a;
  await Promise.resolve();
  assert.deepEqual(running, ['b1', 'b2'], 'both turns for the next model start, not just one');
  held.resolve('held');
  await Promise.all([b1, b2]);
  assert.equal(await c, 'c', 'the model behind them is not stranded');
});

test('a turn that throws still hands the queue on', async () => {
  await assert.rejects(runQueued(true, 'a', () => {}, () => { throw new Error('boom'); }), /boom/);
  assert.equal(await runQueued(true, 'b', () => { assert.fail('nothing should be holding the queue'); }, () => 'b'), 'b');
});

test('every provider type is classed as local or metered, and none is missed', () => {
  const local = Object.keys(PROVIDER_TYPES).filter(isLocalType).sort();
  assert.deepEqual(local, ['llamacpp', 'lmstudio', 'ollama', 'vllm']);
  for (const [key, spec] of Object.entries(PROVIDER_TYPES)) {
    assert.equal(isLocalType(key), !!spec.local, key);
    assert.equal(typeof spec.defaultBaseUrl, 'string', key);
  }
});

test('a local type keeps no key, and a metered one demands one', () => {
  for (const [key, spec] of Object.entries(PROVIDER_TYPES)) {
    if (spec.local) assert.equal(spec.keyOptional, true, key + ' runs here, so it cannot need a key');
    else assert.equal(spec.keyOptional, false, key + ' is hosted, so it has to ask for one');
  }
});

test('an unknown type is not local, whatever it is called', () => {
  for (const bad of ['', 'constructor', '__proto__', 'toString', 'nope']) {
    assert.equal(isLocalType(bad), false, bad);
  }
});

test('a chat in a project opens the project workspace, a loose chat its own', () => {
  const loose = { id: 'chat-abc', project_id: null };
  const inProject = { id: 'chat-abc', project_id: 'proj-1' };
  assert.equal(wsKey(loose), 'chat-abc');
  assert.equal(wsKey(inProject), projectKey('proj-1'));
  assert.equal(wsKey({ id: 'chat-abc', project_id: 'proj-2' }), projectKey('proj-2'));
  assert.notEqual(wsKey(inProject), wsKey(loose));
});

test('every chat in one project lands in the same workspace', () => {
  const a = wsKey({ id: 'chat-1', project_id: 'p' });
  const b = wsKey({ id: 'chat-2', project_id: 'p' });
  assert.equal(a, b);
});

test('a project workspace is recognised as one and a chat workspace is not', () => {
  assert.equal(isProjectKey(projectKey('p1')), true);
  assert.equal(isProjectKey(wsKey({ id: 'chat-abc', project_id: null })), false);
  assert.equal(isProjectKey(''), false);
});

test('a project id cannot escape its workspace directory name', () => {
  const BACKSLASH = String.fromCharCode(92);
  for (const bad of ['../../etc', 'a/b', '..' + BACKSLASH + '..' + BACKSLASH + 'x', 'p:1*?']) {
    const key = projectKey(bad);
    assert.ok(!key.includes('/') && !key.includes(BACKSLASH) && !key.includes('..'), key);
  }
});

test('clearing the workspace is refused inside a project', async () => {
  const r = await execTool(projectKey('p1'), { tool: 'clear_sandbox' });
  assert.equal(r.ok, false);
  assert.match(r.error, /project/i);
});

test('a command never inherits the server secrets', () => {
  const saved = { ...process.env };
  Object.assign(process.env, {
    DB_ENCRYPTION_KEY: 'super-secret',
    OPENAI_API_KEY: 'sk-leak',
    ANTHROPIC_API_KEY: 'sk-leak2',
    SESSION_SECRET: 'nope',
    OQ_ADMIN_PASSWORD: 'hunter2',
    SOME_TOKEN: 'tok',
    JAVA_HOME: '/opt/java',
    LD_LIBRARY_PATH: '/opt/lib'
  });
  try {
    const env = childEnv('/ws/root', 'sub');
    const seen = Object.keys(env);
    for (const leaked of ['DB_ENCRYPTION_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'SESSION_SECRET', 'OQ_ADMIN_PASSWORD', 'SOME_TOKEN']) {
      assert.ok(!seen.includes(leaked), leaked + ' reached the child');
    }
    for (const v of Object.values(env)) {
      assert.ok(!String(v).includes('super-secret') && !String(v).includes('sk-leak') && !String(v).includes('hunter2'));
    }
    assert.equal(env.JAVA_HOME, '/opt/java');
    assert.equal(env.LD_LIBRARY_PATH, '/opt/lib');
    assert.equal(env.OQ_WORKSPACE, '/ws/root');
    assert.equal(env.CI, '1');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('livePreview reports write progress before the path has arrived', () => {
  const a = livePreview('create_file', '{"content":"use std;\nfn a(');
  assert.equal(a.tool, 'create_file');
  assert.equal(a.path, undefined, 'a path that has not closed is never reported as real');
  assert.equal(a.lines, 2);
  assert.equal(a.bytes, 14);

  const b = livePreview('create_file', '{"content":"' + 'x'.repeat(900) + '\na\nb');
  assert.ok(b.bytes > a.bytes, 'the counter has to climb, that is the whole point');
  assert.equal(b.lines, 3);
});

test('livePreview still prefers a real path once it closes', () => {
  const live = livePreview('create_file', '{"content":"body","path":"src/f.rs"}');
  assert.equal(live.path, 'src/f.rs');
  assert.equal(live.content, 'body');
  assert.equal(live.bytes, undefined, 'progress fields are only for the pathless window');
  assert.equal(live.lines, undefined);
});

test('livePreview keeps showing a path that is still streaming', () => {
  assert.equal(livePreview('create_file', '{"path":"src/fi').partialPath, 'src/fi');
  assert.equal(livePreview('create_file', '{"path":"src/f.rs","content":"x').path, 'src/f.rs');
});

test('a growing write changes the live key, so frames keep flowing', () => {
  const keyOf = (args) => JSON.stringify(livePreview('create_file', args));
  const one = keyOf('{"content":"aaa');
  const two = keyOf('{"content":"aaabbb');
  assert.notEqual(one, two, 'an unchanging key is what froze the row at "Creating"');
});

test('web search only fetches result pages on public addresses', async () => {
  const { isPublicUrl } = await import('../tools/websearch.js');
  for (const url of ['http://127.0.0.1:3001/api', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://192.168.1.1/', 'file:///etc/passwd', 'not a url']) {
    assert.equal(await isPublicUrl(url), false, url);
  }
  assert.equal(await isPublicUrl('https://8.8.8.8/'), true);
});

test('profile lists from an import are cleaned like the save routes clean them', async () => {
  const { cleanStyles, prefsFit } = await import('../lib/members/profile.js');
  assert.deepEqual(cleanStyles([null, 'x', { id: 's1', name: { bad: 1 }, prompt: 'p' }, { id: 's2', name: ' Calm ', prompt: ' be calm ' }]).map(s => [s.id, s.name, s.prompt]), [['s1', '[object Object]', 'p'], ['s2', 'Calm', 'be calm']]);
  assert.equal(prefsFit({ a: 'x'.repeat(300 * 1024) }), false);
  assert.equal(prefsFit([]), false);
  assert.equal(prefsFit({ theme: 'dark' }), true);
});

const stateOf = (models, settings = {}, themes = { activeId: 'a', themes: [{ id: 'a', name: 'A', basePreset: 'anthropic', doc: {} }] }) => ({ models, settings, themes });

test('the change list is per field, per setting and per theme, and ignores sort numbers', () => {
  const live = stateOf([
    { id: 'm1', display_name: 'One', temperature: 0.7, sort_order: 0 },
    { id: 'm2', display_name: 'Two', sort_order: 1 },
    { id: 'm3', display_name: 'Three', sort_order: 2 }
  ], { app_name: 'Quill', api_key: 'old' });
  const draft = stateOf([
    { id: 'm2', display_name: 'Two', sort_order: 5 },
    { id: 'm1', display_name: 'Uno', temperature: 0.7, badges_off: undefined, sort_order: 6 },
    { id: 'm4', display_name: 'Four', sort_order: 7 }
  ], { app_name: 'Quill 2', api_key: 'new' }, {
    activeId: 'b',
    themes: [{ id: 'a', name: 'A', basePreset: 'anthropic', doc: { tokens: { color: { accent: '#111' } } } }, { id: 'b', name: 'B', basePreset: 'openai', doc: {} }]
  });
  const changes = diffState(live, draft, { secret: new Set(['api_key']) });
  const keys = changes.map(c => c.key).sort();
  assert.deepEqual(keys, ['model:m1:display_name', 'model:m3', 'model:m4', 'models:order', 'setting:api_key', 'setting:app_name', 'theme:a:doc', 'theme:b', 'themes:active']);
  assert.equal(changes.find(c => c.key === 'model:m3').kind, 'delete');
  assert.equal(changes.find(c => c.key === 'model:m4').kind, 'create');
  assert.deepEqual(changes.find(c => c.key === 'models:order').after, ['m2', 'm1']);
  const secret = changes.find(c => c.key === 'setting:api_key');
  assert.equal(secret.secret, true);
  assert.equal(secret.before, null, 'a secret never leaves the server in a change list');
  assert.equal(changes.find(c => c.key === 'theme:a:doc').count, 1);
});

test('publishing a subset leaves exactly the rest pending', () => {
  const live = stateOf([{ id: 'm1', display_name: 'One', top_p: 0.9, sort_order: 0 }], { app_name: 'Quill', disclaimer: 'x' });
  const draft = stateOf([{ id: 'm1', display_name: 'Uno', sort_order: 0 }], { app_name: 'Quill 2', disclaimer: 'y' });
  const all = diffState(live, draft);
  const next = applyState(live, draft, ['model:m1:top_p', 'setting:app_name']);
  assert.equal('top_p' in next.models[0], false, 'a field the draft removed is removed, not nulled');
  const left = diffState(next, draft).map(c => c.key).sort();
  assert.deepEqual(left, ['model:m1:display_name', 'setting:disclaimer']);
  const back = applyState(draft, live, all.map(c => c.key));
  assert.deepEqual(diffState(live, back), [], 'discarding everything returns the draft to the live state');
});

test('changes that only make sense together are published together', () => {
  const live = stateOf([{ id: 'a', is_default: 1, sort_order: 0 }, { id: 'b', is_default: 0, sort_order: 1 }], { ui_preset: 'anthropic' });
  const draft = stateOf([
    { id: 'b', is_default: 1, sort_order: 0 }, { id: 'a', is_default: 0, sort_order: 1 }, { id: 'c', sort_order: 2 }
  ], { ui_preset: 'openai' }, { activeId: 'n', themes: [{ id: 'a', name: 'A', basePreset: 'anthropic', doc: {} }, { id: 'n', name: 'N', basePreset: 'openai', doc: {} }] });
  const changes = diffState(live, draft);
  assert.deepEqual(expandKeys(changes, ['model:b:is_default']).sort(), ['model:a:is_default', 'model:b:is_default'], 'one default at a time');
  assert.deepEqual(expandKeys(changes, ['model:c']).sort(), ['model:c', 'models:order'], 'a new model ships with the order it was placed in');
  assert.deepEqual(expandKeys(changes, ['model:c'], 'discard'), ['model:c'], 'but dropping one leaves the order alone');
  assert.deepEqual(expandKeys(changes, ['setting:ui_preset']).sort(), ['setting:ui_preset', 'theme:n', 'themes:active'], 'a layout ships with its base preset and the theme it points at');
  assert.deepEqual(expandKeys(changes, ['nope']), [], 'unknown keys are ignored');
});

test('playground history keeps only known roles and caps each message', () => {
  const out = playgroundHistory([
    { role: 'system', content: 'be brief' },
    { role: 'tool', content: 'x' },
    { role: '__proto__', content: 'x' },
    { role: 'user', content: '   ' },
    { role: 'assistant', content: '' },
    { role: 'user', content: 'a'.repeat(MAX_CONTENT + 10) },
    { role: 'user', content: 42 }
  ]);
  assert.deepEqual(out.map(m => m.role), ['system', 'assistant', 'user']);
  assert.equal(out[2].content.length, MAX_CONTENT);
  assert.equal(playgroundHistory(Array.from({ length: MAX_TURNS + 5 }, () => ({ role: 'user', content: 'x' }))).length, MAX_TURNS);
  assert.deepEqual(playgroundHistory('nope'), []);
  assert.equal(sourceOf('live'), 'live');
  assert.equal(sourceOf('anything'), 'draft');
});

test('playground test sets are trimmed, capped and given unique ids', () => {
  const out = sanitizeSuites([
    { id: 'same', name: '  Checks  ', cases: [{ id: 'c', prompt: 'hi', expect: 'hello' }, { id: 'c', prompt: 'again' }, { prompt: '  ' }] },
    { id: 'same', name: '', cases: 'nope' },
    null,
    { id: 'bad id!', cases: [{ prompt: 'x'.repeat(SUITE_LIMITS.prompt + 1) }] }
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].name, 'Checks');
  assert.deepEqual(out[0].cases.map(c => c.prompt), ['hi', 'again']);
  assert.notEqual(out[0].cases[0].id, out[0].cases[1].id);
  assert.equal(out[0].cases[1].expect, '');
  assert.notEqual(out[1].id, out[0].id);
  assert.equal(out[1].name, 'Untitled set');
  assert.deepEqual(out[1].cases, []);
  assert.notEqual(out[2].id, 'bad id!');
  assert.equal(out[2].cases[0].prompt.length, SUITE_LIMITS.prompt);
  assert.equal(sanitizeSuites(Array.from({ length: SUITE_LIMITS.sets + 3 }, () => ({}))).length, SUITE_LIMITS.sets);
});

test('member context keeps only valid time zones, languages and devices', () => {
  assert.deepEqual(cleanClient({ timeZone: 'Asia/Tokyo', language: 'es-MX', device: 'phone' }), { timeZone: 'Asia/Tokyo', language: 'es-MX', device: 'phone' });
  assert.deepEqual(cleanClient({ timeZone: 'Mars/Olympus', language: '<script>', device: 'fridge' }), { timeZone: '', language: '', device: '' });
  assert.deepEqual(cleanClient(null), { timeZone: '', language: '', device: '' });
  assert.deepEqual(cleanClient(['x']), { timeZone: '', language: '', device: '' });
  const saved = { client_ctx: { timeZone: 'Europe/Berlin', language: 'de', device: 'phone' } };
  assert.deepEqual(memberContext(saved, { language: 'ja' }), { timeZone: 'Europe/Berlin', language: 'ja', device: '' });
  assert.deepEqual(memberContext(null, null), { timeZone: '', language: '', device: '' });
  assert.equal(languageName('ja'), 'Japanese');
  assert.equal(languageName(''), '');
});

test('docs variables read the model page fields the way the docs show them', () => {
  const v = docsVars({
    description: 'Fast helper', docs_ids: [{ label: 'API', value: 'quill-1' }, { label: 'Local', value: 'q1.gguf' }, { label: 'Empty', value: '' }],
    docs_badge: 'latest', docs_notes: '- Good at code\n* Short replies\n\n', num_ctx: 200000, docs_max_output: 64000,
    has_reasoning: 1, docs_in_image: 0, has_vision: 1, docs_out_text: 0, docs_out_audio: 1, docs_intelligence: 4, docs_speed: 9,
    cost_in: 2, cost_out: 10.5, docs_price_cache_read: 0.2, docs_released: 'June 30, 2026', docs_platforms: ['API', '', 'Local']
  });
  assert.equal(v.modelId, 'quill-1');
  assert.equal(v.modelIds, 'API: quill-1\nLocal: q1.gguf');
  assert.equal(v.modelBadge, 'Latest');
  assert.equal(v.modelNotes, '- Good at code\n- Short replies');
  assert.equal(v.modelContextWindow, '200K tokens');
  assert.equal(v.modelMaxOutput, '64K tokens');
  assert.equal(v.modelThinking, 'Supported');
  assert.equal(v.modelInput, 'Text, Images');
  assert.equal(v.modelOutput, 'Audio');
  assert.equal(v.modelIntelligence, 'High');
  assert.equal(v.modelSpeed, 'Fastest');
  assert.equal(v.modelPriceInput, '$2 per million tokens');
  assert.equal(v.modelPriceOutput, '$10.5 per million tokens');
  assert.equal(v.modelPriceCacheRead, '$0.2 per million tokens');
  assert.equal(v.modelPriceCacheWrite, '');
  assert.equal(v.modelReleased, 'June 30, 2026');
  assert.equal(v.modelRetirement, '');
  assert.equal(v.modelPlatforms, 'API, Local');
  assert.deepEqual(docsVars(null), {});
  assert.equal(docsVars({ docs_badge: '__proto__' }).modelBadge, '');
});

test('a parameter count is read in billions and written with its unit', () => {
  assert.equal(parseParamCount('175'), 175);
  assert.equal(parseParamCount('2.4t'), 2400);
  assert.equal(parseParamCount(' A35 B '), 35);
  assert.equal(parseParamCount('135M'), 0.135);
  assert.equal(parseParamCount(70), 70);
  for (const bad of ['', '0', '-5', 'undisclosed', '1,5', '1e3', null, undefined, NaN, Infinity, '__proto__']) assert.equal(parseParamCount(bad), null);
  assert.equal(formatParamCount(175), '175B');
  assert.equal(formatParamCount(2400), '2.4T');
  assert.equal(formatParamCount(0.135), '135M');
  assert.equal(formatParamCount(999.999), '1T');
  assert.equal(formatParamCount(0.999999), '1B');
  assert.equal(formatParamCount(null), '');
});

test('a model size only counts active parameters for a mixture-of-experts model, below its total', () => {
  assert.deepEqual(modelSize('175', false, '35'), { total: 175, moe: false, active: null });
  assert.deepEqual(modelSize(175, true, 'A35B'), { total: 175, moe: true, active: 35 });
  assert.deepEqual(modelSize(35, true, 35), { total: 35, moe: true, active: null });
  assert.deepEqual(modelSize(null, true, 35), { total: null, moe: false, active: null });
  assert.equal(sizeLabel(modelSize(175)), '175B');
  assert.equal(sizeLabel(modelSize(2400, true, 35)), '2.4T A35B');
  assert.equal(sizeLabel(modelSize(175, true)), '175B MoE');
  assert.equal(sizeLabel(modelSize()), '');
});

test('the parameter variables give a ready phrase and the bare counts', () => {
  const vars = (m) => {
    const v = docsVars(m);
    return [v.modelParameters, v.modelTotalParameters, v.modelActiveParameters];
  };
  assert.deepEqual(vars({ docs_total_params: 175 }), ['175B parameters', '175B', '']);
  assert.deepEqual(vars({ docs_total_params: 2400, docs_moe: 1, docs_active_params: 35 }), ['2.4T parameters (mixture-of-experts, 35B active per token)', '2.4T', '35B']);
  assert.deepEqual(vars({ docs_total_params: 175, docs_moe: 1 }), ['175B parameters (mixture-of-experts)', '175B', '']);
  assert.deepEqual(vars({ docs_total_params: 175, docs_moe: 0, docs_active_params: 35 }), ['175B parameters', '175B', '']);
  assert.deepEqual(vars({ docs_moe: 1, docs_active_params: 35 }), ['', '', '']);
});

test('llama.cpp running out of room mid-reply reads as a context overflow', () => {
  for (const msg of ['Context size has been exceeded.', 'failed to find free space in the KV cache, retrying with smaller batch size']) {
    assert.equal(isContextOverflowError(new Error(msg)), true, msg);
  }
  assert.equal(isContextOverflowError(new Error('model not found')), false);
});

test('a reasoning model gets more of a small window for its reply', () => {
  assert.equal(outputReserve({}, 2048), 1024);
  assert.equal(outputReserve({ has_reasoning: 1 }, 2048), 1228);
  assert.equal(outputReserve({ has_reasoning: 1 }, 32768), 4096);
  assert.equal(outputReserve({ has_reasoning: 1, max_tokens: 900 }, 2048), 900);
});

test('cut reasoning keeps its end and hands it back so the model answers', () => {
  const long = 'start ' + 'step '.repeat(1000) + 'so the answer is 42';
  const tail = reasoningTail(long, tailChars(2048));
  assert.ok(tail.startsWith('…') && tail.endsWith('so the answer is 42'));
  assert.ok(tail.length <= tailChars(2048) + 1);
  assert.equal(reasoningTail('short thought', 400), 'short thought');

  const filled = forceAnswer({ think_open: '<reason>', think_close: '</reason>' }, long, 2048, true);
  assert.equal(filled.role, 'assistant');
  assert.ok(filled.prefill && filled.held && filled.forced);
  assert.ok(filled.content.startsWith('<reason>\n…') && filled.content.endsWith('so the answer is 42\n</reason>\n\n'), 'the thought is closed so the model continues with its answer');
  assert.ok(forceAnswer({}, long, 2048, true).content.endsWith('</think>\n\n'));

  const asked = forceAnswer({}, long, 2048, false);
  assert.equal(asked.role, 'user');
  assert.ok(asked.held && asked.forced && !asked.prefill);
  assert.ok(asked.content.includes('so the answer is 42') && asked.content.startsWith(FORCE_ANSWER_INSTRUCTION.split('{tail}')[0]));
  assert.deepEqual(answerNudge(filled.tail), { ...asked, tail: filled.tail }, 'a refused prefill falls back to the same instruction');
});

test('shedBulk thins old images, long code and tool output but leaves the latest turn alone', () => {
  const code = '```js\n' + Array.from({ length: 60 }, (_, i) => 'line ' + i).join('\n') + '\n```';
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:x' } }] },
    { role: 'assistant', content: 'Here:\n' + code },
    { role: 'tool', content: 'r'.repeat(5000) },
    { role: 'user', content: 'again\n' + code }
  ];
  const r = shedBulk(msgs);
  assert.equal(r.shed, 3);
  assert.ok(r.msgs[1].content.every(p => p.type === 'text'));
  assert.ok(r.msgs[2].content.includes('[... 45 lines removed') && r.msgs[2].content.includes('line 0\n') && r.msgs[2].content.includes('line 59'));
  assert.ok(r.msgs[3].content.length < 1200);
  assert.equal(r.msgs[0], msgs[0]);
  assert.equal(r.msgs[4], msgs[4], 'the newest user message is never thinned');
  assert.equal(shedBulk([{ role: 'user', content: 'hi' }]).shed, 0);
});

test('Ollama gets the text in content and the images in their own field', () => {
  const [m] = normalizeMessages('ollama', [{ role: 'user', content: [
    { type: 'text', text: 'What is this?' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } }
  ] }]);
  assert.deepEqual(m, { role: 'user', content: 'What is this?', images: ['AAAA', 'BBBB'] });
  const [plain] = normalizeMessages('ollama', [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
  assert.deepEqual(plain, { role: 'user', content: 'hi' });
  const [openai] = normalizeMessages('openai', [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }]);
  assert.ok(Array.isArray(openai.content), 'other providers keep the OpenAI image parts');
});

test('kwargs: a number range keeps its unit and 0 means off, a list drops them', () => {
  const range = normalizeKwarg({ name: 'reasoning_budget_tokens', min: 0, max: 16384, step: 1024, unit: ' tokens ', zeroOff: true });
  assert.deepEqual([range.unit, range.zeroOff], ['tokens', true]);
  const list = normalizeKwarg({ name: 'reasoning_effort', values: ['low', 'high'], unit: 'tokens', zeroOff: true });
  assert.deepEqual([list.unit, list.zeroOff], ['', false]);
});

test('cleanTags trims, dedupes case-insensitively and caps count and length', () => {
  assert.deepEqual(cleanTags(['  work ', 'Work', 'ideas', 7, null, '', '   ']), ['work', 'ideas']);
  assert.deepEqual(cleanTags(['a   b']), ['a b']);
  assert.equal(cleanTags(['x'.repeat(80)])[0].length, MAX_TAG_LENGTH);
  assert.equal(cleanTags(Array.from({ length: 20 }, (_, i) => 't' + i)).length, MAX_TAGS);
  assert.deepEqual(cleanTags('work'), []);
  assert.deepEqual(parseTags(null), []);
  assert.deepEqual(parseTags('not json'), []);
  assert.deepEqual(parseTags('["a","A","b"]'), ['a', 'b']);
});

const LOG = [
  '# Changelog',
  '',
  '---',
  '',
  '## [28.4.0] - TBD',
  '### Changed',
  '- **Thing** - a line that mentions ## [27.0.0] in passing.',
  '',
  '## [28.3.1] - 2026-12-16',
  '### Fixed',
  '',
  '## [28.3.0]',
  ''
].join('\n');

test('changelogEntries reads every heading in order with its date', () => {
  const entries = changelogEntries(LOG);
  assert.deepEqual(entries.map(e => e.version), ['28.4.0', '28.3.1', '28.3.0']);
  assert.equal(entries[1].date, '2026-12-16');
  assert.equal(entries[1].heading, '## [28.3.1] - 2026-12-16');
});

test('a heading without a real date has an empty date', () => {
  assert.equal(entryFor(LOG, '28.4.0').date, '');
  assert.equal(entryFor(LOG, '28.4.0').heading, '## [28.4.0] - TBD');
  assert.equal(entryFor(LOG, '28.3.0').date, '');
  assert.equal(entryFor('## [1.0.0] - 16/12/2026', '1.0.0').date, '');
});

test('latestEntry is the first heading, which sync-version takes the version from', () => {
  assert.equal(latestEntry(LOG).version, '28.4.0');
  assert.equal(latestEntry('## [28.4.0] - 2026-12-20\r\n### Added\r\n').date, '2026-12-20');
});

test('entryFor matches the exact version and nothing in body text', () => {
  assert.equal(entryFor(LOG, '27.0.0'), null);
  assert.equal(entryFor(LOG, '28.3'), null);
  assert.equal(latestEntry(''), null);
  assert.equal(latestEntry(null), null);
});

function render(input) {
  return new Promise((resolve, reject) => {
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);
    pipeChatPdf(out, input);
  });
}

test('chat PDF holds its title, summary, labels, attachments, prose and code', async () => {
  const pdf = await render({
    title: 'Parser',
    summary: 'Earlier we chose nom.',
    messages: [
      { role: 'user', content: 'Show a parser', attachments: [{ name: 'grammar.txt' }] },
      { role: 'assistant', content: 'Here it is.\n\n```rust\nfn main() {}\n```\n\nDone.' }
    ]
  });
  const raw = pdf.toString('latin1');
  assert.ok(raw.startsWith('%PDF-'));
  assert.ok(raw.trimEnd().endsWith('%%EOF'));
  assert.ok(raw.includes('+NotoSansMono'));
  const text = (await extractPdf(pdf)).replace(/\s+/g, ' ');
  for (const part of ['Parser', 'Exported', 'Summary of earlier conversation', 'Earlier we chose nom.', 'You', 'Assistant', 'grammar.txt', 'Show a parser', 'Here it is.', 'fn main() {}', 'Done.']) {
    assert.ok(text.includes(part), part);
  }
});

test('chat PDF keeps every script and emoji readable', async () => {
  const pdf = await render({
    title: 'Über 日本語',
    summary: '',
    messages: [{ role: 'user', content: 'Привет 你好 ひらがな 한국어 café → ✓ 🙂 👍🏽' }]
  });
  const text = (await extractPdf(pdf)).replace(/\s+/g, ' ');
  for (const part of ['Über', '日本語', 'Привет', '你好', 'ひらがな', '한국어', 'café', '→', '✓', '🙂', '👍']) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(!text.includes('🏽'));
});

test('chat PDF renders Markdown without its markup', async () => {
  const pdf = await render({
    title: 'Notes',
    summary: '',
    messages: [{ role: 'assistant', content: '## Plan\n\n- **first** step\n- see [the docs](https://example.com)\n\n> quoted *aside*\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n---\n\nuse `npm test` and snake_case_name' }]
  });
  const text = (await extractPdf(pdf)).replace(/\s+/g, ' ');
  for (const part of ['Plan', 'first', 'step', 'the docs', 'quoted', 'aside', 'npm test', 'snake_case_name']) {
    assert.ok(text.includes(part), part);
  }
  for (const markup of ['##', '**', '](', '---', '`']) assert.ok(!text.includes(markup), markup);
  assert.ok(pdf.toString('latin1').includes('/URI (https://example.com)'));
});

test('chat PDF with no messages still renders a valid document', async () => {
  const raw = (await render({ title: '', summary: '', messages: [] })).toString('latin1');
  assert.ok(raw.startsWith('%PDF-'));
  assert.ok(raw.trimEnd().endsWith('%%EOF'));
  assert.ok(raw.includes('/Title '));
});

let server, base, hits = [];

before(async () => {
  installEgressGuard();
  setSetting('egress_local_only', '1');
  setSetting('egress_allowlist', '[]');
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      hits.push({ url: req.url, method: req.method, auth: req.headers.authorization || '', body, host: req.headers.host });
      const port = server.address().port;
      if (req.url === '/to-public') { res.writeHead(302, { location: 'http://8.8.8.8:9/' }); return res.end(); }
      if (req.url === '/to-local') { res.writeHead(307, { location: '/final' }); return res.end(); }
      if (req.url === '/see-other') { res.writeHead(303, { location: '/final' }); return res.end(); }
      if (req.url === '/cross') { res.writeHead(302, { location: `http://localhost:${port}/final` }); return res.end(); }
      if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
  });
  await new Promise(r => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise(r => { server.close(r); });
});

test('a redirect to a public address is refused before it connects', async () => {
  await assert.rejects(fetch(base + '/to-public'), e => e.code === 'EGRESS_BLOCKED' && e.host === '8.8.8.8');
});

test('a redirect within the private network is followed and keeps the body on 307', async () => {
  hits = [];
  const res = await fetch(base + '/to-local', { method: 'POST', body: 'payload' });
  assert.equal(await res.text(), 'ok');
  assert.deepEqual(hits.map(h => [h.url, h.method, h.body]), [['/to-local', 'POST', 'payload'], ['/final', 'POST', 'payload']]);
});

test('303 turns a POST into a GET without a body', async () => {
  hits = [];
  await (await fetch(base + '/see-other', { method: 'POST', body: 'payload' })).text();
  assert.deepEqual(hits.map(h => [h.url, h.method, h.body]), [['/see-other', 'POST', 'payload'], ['/final', 'GET', '']]);
});

test('credentials are dropped when a redirect changes origin', async () => {
  hits = [];
  await (await fetch(base + '/cross', { headers: { authorization: 'Bearer secret' } })).text();
  assert.equal(hits[0].auth, 'Bearer secret');
  assert.equal(hits[1].auth, '');
  assert.match(hits[1].host, /^localhost:/);
});

test('a redirect loop stops', async () => {
  await assert.rejects(fetch(base + '/loop'), /too many redirects/);
});

test('manual redirects are handed back to the caller untouched', async () => {
  const res = await fetch(base + '/to-public', { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'http://8.8.8.8:9/');
});

test('the connect-time lookup passes private names and answers in the shape asked for', async () => {
  const one = await new Promise((resolve, reject) => { connectLookup('localhost', {}, (e, address, family) => (e ? reject(e) : resolve({ address, family }))); });
  assert.ok(one.address && one.family);
  const all = await new Promise((resolve, reject) => { connectLookup('localhost', { all: true }, (e, list) => (e ? reject(e) : resolve(list))); });
  assert.ok(Array.isArray(all) && all.length);
});

test('tool records round-trip, and every marker strips cleanly', async () => {
  const { encodeRecord, decodeRecord, readRecords, recordMatches, stripMarkers, afterLastThinkMark, thinkMark, hasRecords, stripPartialMarkers } = await import('../lib/context/records.js');
  const record = { call: { tool: 'view', path: 'a.txt' }, result: { ok: true, lines: 3 } };
  const text = 'before' + encodeRecord(record) + 'middle' + thinkMark(0) + 'after';
  assert.ok(hasRecords(text));
  assert.deepEqual(readRecords(text), [record]);
  assert.equal(recordMatches(text)[0].start, 'before'.length + 2);
  assert.equal(stripMarkers(text).replace(/\s+/g, ' ').trim(), 'before middle after');
  assert.equal(afterLastThinkMark(text).trim(), 'after');
  assert.equal(decodeRecord('not base64 json'), null);
  assert.equal(stripPartialMarkers('kept [[OQR:abc').trim(), 'kept', 'a record cut off mid-stream is dropped too');
});

test('the LRU map keeps the most recently used entries', async () => {
  const { LruMap } = await import('../lib/core/lru.js');
  const m = new LruMap(2);
  m.set('a', 1);
  m.set('b', 2);
  assert.equal(m.get('a'), 1, 'reading refreshes an entry');
  m.set('c', 3);
  assert.deepEqual([...m.keys()], ['a', 'c'], 'the least recently used entry goes first');
  m.set('a', 4);
  assert.deepEqual([...m.entries()], [['c', 3], ['a', 4]]);
  assert.equal(m.get('missing'), undefined);
});

test('usage: the wrap-up names the limit and the reset, and Continue carries on in a new paragraph', () => {
  assert.equal(limitName({ kind: 'window', hours: 2.5 }), '2.5-hour usage limit');
  assert.equal(limitName({ kind: 'month' }), 'monthly usage limit');
  const said = wrapInstruction({ kind: 'month' }, 'Friday, January 1', true);
  assert.match(said, /monthly usage limit, that it resets Friday, January 1/);
  assert.match(said, /do not write a closing fence/);
  assert.doesNotMatch(wrapInstruction({ kind: 'month' }, 'soon', false), /fence/);
  const plan = resumeAfterLimit('Half an answer.\n\nYou have reached your limit.');
  assert.equal(plan.mode, 'tools', 'nothing is stitched onto the goodbye');
  assert.deepEqual(plan.messages.map(m => m.content), ['Half an answer.\n\nYou have reached your limit.', LIMIT_RESUME_INSTRUCTION]);
  assert.equal(resumeAfterLimit('  '), null);
});