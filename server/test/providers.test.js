import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockAnthropic, mockOpenAi, mockResponses, anthropicTurn } from './mockapis.js';
import { cloudPreset, presetPatch, catalogCtx, rememberListing, listingFor, forgetListings } from '../lib/catalog/cloudmodels.js';
import { sanitizeKwargs, kwargPayload, resolveKwargValues, replayFieldFor } from '../lib/catalog/kwargs.js';
import * as clientKwargs from '../../client/src/lib/kwargs.js';

const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB_DIR = path.join(SERVER_ROOT, 'data', 'databases', 'oqprovtest');

process.env.OPEN_QUILL_DB = 'oqprovtest';
fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
const { setSetting, closeDb } = await import('../db.js');
const { bindSecret } = await import('../lib/core/secretorigin.js');
const { PROVIDER_TYPES } = await import('../lib/catalog/providers.js');
const { streamCompletion, oneShotFull, generateTitle, listAnthropicModels, anthropicModelInfo } = await import('../llm/index.js');
const { toAnthropic, buildParams, legacyThinking, toolUseId } = await import('../llm/anthropic.js');
const { resetMemo, upstreamMessage, fixOpenAiBody, memoFor } = await import('../llm/compat.js');
const { usageCost } = await import('../lib/members/budget.js');
const { cacheRates, matchPreset } = await import('../lib/catalog/pricing.js');
const { parseOverflow, isContextOverflowError } = await import('../lib/catalog/llamacpp.js');

const mocks = [];
after(async () => {
  for (const m of mocks) await m.close();
  closeDb();
  fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

async function anthropic(opts) {
  const m = await mockAnthropic(opts);
  mocks.push(m);
  return m;
}

async function openai(opts) {
  const m = await mockOpenAi(opts);
  mocks.push(m);
  return m;
}

async function responses(opts) {
  const m = await mockResponses(opts);
  mocks.push(m);
  return m;
}

function useProvider(type, base_url, api_key) {
  resetMemo();
  bindSecret(api_key, base_url);
  setSetting('providers', [{ id: 'p-' + type, name: type, type, base_url, api_key }]);
  return 'p-' + type;
}

async function run(model, messages, { tools = [], signal } = {}) {
  const events = [];
  await streamCompletion({ model, messages, tools, signal, onEvent: (e) => events.push(e) });
  const of = (type) => events.filter(e => e.type === type);
  return {
    events,
    text: of('content').map(e => e.text).join(''),
    reasoning: of('reasoning').map(e => e.text).join(''),
    calls: of('tool_calls')[0] || null,
    finish: of('finish').map(e => e.reason).pop() || '',
    usage: of('usage').pop()?.usage || null,
    deltas: of('tool_call_delta')
  };
}

const CALC_TOOL = { type: 'function', function: { name: 'calculator', description: 'Evaluate maths', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } } };

test('an OpenAI-style history becomes a valid Anthropic conversation', () => {
  const { system, messages } = toAnthropic([
    { role: 'system', content: 'Be brief.' },
    { role: 'system', content: 'Use metric.' },
    { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'image_url', image_url: { url: 'data:image/svg+xml;base64,AAAA' } }, { type: 'image_url', image_url: { url: 'https://x.test/a.png' } }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call.1', name: 'calculator', argsText: '{"expression":"2+2"}' }, { id: 'call_2', name: 'calculator', argsText: 'not json' }] },
    { role: 'tool', tool_call_id: 'call.1', content: '4' },
    { role: 'user', content: '   ' },
    { role: 'system', content: 'Mid-conversation note.' },
    { role: 'tool', tool_call_id: 'stray', content: 'orphan' },
    { role: 'assistant', content: 'Done.' }
  ]);
  assert.equal(system, 'Be brief.\n\nUse metric.');
  assert.deepEqual(messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  const [first, call, results] = messages;
  assert.deepEqual(first.content.map(b => b.type), ['text', 'image', 'text', 'image']);
  assert.equal(first.content[1].source.media_type, 'image/png');
  assert.match(first.content[2].text, /unsupported format/);
  assert.equal(first.content[3].source.type, 'url');
  assert.deepEqual(call.content.map(b => b.id), ['call_1', 'call_2'], 'ids are made API-safe');
  assert.deepEqual(call.content[0].input, { expression: '2+2' });
  assert.deepEqual(call.content[1].input, {}, 'unparseable arguments become an empty object rather than a 400');
  assert.deepEqual(results.content.slice(0, 2).map(b => [b.type, b.tool_use_id]), [['tool_result', 'call_1'], ['tool_result', 'call_2']]);
  assert.equal(results.content[1].is_error, true, 'a call with no result gets an error result so the API accepts the turn');
  assert.ok(results.content.some(b => b.type === 'text' && /system_note/.test(b.text)));
  assert.ok(results.content.some(b => b.type === 'text' && /Tool result: orphan/.test(b.text)), 'a result with no call becomes text');
  assert.equal(messages[4].content[0].text, 'Continue.', 'a conversation never ends on an assistant prefill');
  assert.equal(toolUseId('a b'), 'a_b');
});

test('request parameters follow what each Claude generation accepts', () => {
  const spec = PROVIDER_TYPES.anthropic;
  const base = { internal_name: 'claude-opus-5-5', temperature: 1.6, stop: 'END\nSTOP', has_reasoning: 1 };
  const p = buildParams(base, spec, { messages: [{ role: 'user', content: 'hi' }], tools: [CALC_TOOL] });
  assert.equal(p.max_tokens, 32000);
  assert.equal(p.temperature, 1, 'temperature is clamped to the Anthropic range');
  assert.deepEqual(p.stop_sequences, ['END', 'STOP']);
  assert.deepEqual(p.thinking, { type: 'adaptive', display: 'summarized' });
  assert.equal(p.tools[0].input_schema.type, 'object');
  assert.equal(p.tools[0].eager_input_streaming, true);
  const legacy = buildParams({ ...base, internal_name: 'claude-haiku-4-5', max_tokens: 2000 }, spec, { messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(legacy.thinking.type, 'enabled');
  assert.ok(legacy.thinking.budget_tokens >= 1024 && legacy.thinking.budget_tokens < legacy.max_tokens);
  assert.equal(legacy.temperature, undefined, 'budgeted thinking cannot carry a custom temperature');
  const effort = buildParams({ ...base, resolved_kwargs: { chat_template_kwargs: { reasoning_effort: 'xhigh' }, metadata: { user_id: 'u' } } }, spec, { messages: [{ role: 'user', content: 'hi' }] });
  assert.deepEqual(effort.output_config, { effort: 'xhigh' });
  assert.deepEqual(effort.metadata, { user_id: 'u' });
  const plain = buildParams({ internal_name: 'claude-sonnet-5-5' }, spec, { messages: [{ role: 'user', content: 'hi' }], oneShot: true });
  assert.equal(plain.thinking, undefined);
  assert.equal(plain.max_tokens, 4096);
  for (const id of ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-20250514', 'claude-opus-4-1', 'claude-3-7-sonnet-latest', 'anthropic.claude-sonnet-4-5', 'anthropic.claude-haiku-4-5-20251001-v1:0', 'claude-opus-4-5@20251101']) assert.equal(legacyThinking(id), true, id);
  for (const id of ['claude-opus-4-6', 'claude-opus-4-8', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-opus-5-5']) assert.equal(legacyThinking(id), false, id);
});

test('Anthropic streams text, summarized thinking, tool calls and usage', async () => {
  const mock = await anthropic({
    respond: () => ({ thinking: 'Need to add.', text: 'Let me compute.', tools: [{ id: 'toolu_01', name: 'calculator', input: { expression: '17*23' } }], usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 } })
  });
  const model = { provider_id: useProvider('anthropic', mock.url + '/v1', 'sk-ant-test'), internal_name: 'claude-opus-5-5', has_reasoning: 1 };
  const r = await run(model, [{ role: 'system', content: 'Sys' }, { role: 'user', content: 'What is 17*23?' }], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[0].rejected, undefined, mock.requests[0].rejected);
  assert.equal(mock.requests[0].headers['anthropic-version'], '2026-10-21');
  assert.deepEqual(mock.requests[0].body.system, [{ type: 'text', text: 'Sys', cache_control: { type: 'ephemeral' } }]);
  assert.equal(r.reasoning, 'Need to add.');
  assert.equal(r.text, 'Let me compute.');
  assert.equal(r.finish, 'tool_calls');
  assert.deepEqual(r.calls.calls.map(c => [c.id, c.name, JSON.parse(c.argsText).expression]), [['toolu_01', 'calculator', '17*23']]);
  assert.equal(r.calls.blocks.length, 1);
  assert.match(r.calls.blocks[0].signature, /^sig_/);
  assert.ok(r.deltas.length > 2, 'tool arguments stream as they are written');
  assert.equal(r.usage.prompt, 100, 'cached input tokens count toward the prompt');
  assert.equal(r.usage.cacheRead, 90);
  assert.equal(r.usage.completion, 21);
});

test('a tool round trip replays the signed thinking block and the result', async () => {
  const mock = await anthropic({
    respond: (body, i) => (i === 0
      ? { thinking: 'Use the tool.', tools: [{ id: 'toolu_a', name: 'calculator', input: { expression: '2+2' } }] }
      : { thinking: 'It said 4.', text: 'The answer is 4.' })
  });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5', has_reasoning: 1 };
  const convo = [{ role: 'system', content: 'Sys' }, { role: 'user', content: '2+2?' }];
  const first = await run(model, convo, { tools: [CALC_TOOL] });
  const second = await run(model, [
    ...convo,
    { role: 'assistant', content: '', tool_calls: first.calls.calls, blocks: first.calls.blocks },
    { role: 'tool', tool_call_id: first.calls.calls[0].id, name: 'calculator', content: '4' }
  ], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[1].rejected, undefined, mock.requests[1].rejected);
  const sent = mock.requests[1].body.messages;
  assert.deepEqual(sent[1].content.map(b => b.type), ['thinking', 'tool_use']);
  assert.deepEqual(sent[2].content[0], { type: 'tool_result', tool_use_id: 'toolu_a', content: '4' });
  assert.equal(second.text, 'The answer is 4.');
  assert.equal(second.finish, 'stop');
});

test('a thinking block invalidated by a changed system prompt is stripped and the turn retried', async () => {
  const mock = await anthropic({
    respond: (body, i) => (i === 0 ? { thinking: 'Plan.', tools: [{ id: 'toolu_b', name: 'calculator', input: {} }] } : { text: 'Recovered.' })
  });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5', has_reasoning: 1 };
  const first = await run(model, [{ role: 'system', content: 'Todo: none' }, { role: 'user', content: 'go' }], { tools: [CALC_TOOL] });
  const second = await run(model, [
    { role: 'system', content: 'Todo: step one done' },
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: first.calls.calls, blocks: first.calls.blocks },
    { role: 'tool', tool_call_id: 'toolu_b', content: 'ok' }
  ], { tools: [CALC_TOOL] });
  assert.match(mock.requests[1].rejected, /bound to a different conversation/);
  assert.equal(mock.requests[2].rejected, undefined);
  assert.deepEqual(mock.requests[2].body.messages[1].content.map(b => b.type), ['tool_use']);
  assert.equal(second.text, 'Recovered.');
});

test('a parameter a model refuses is dropped, retried and remembered', async () => {
  const mock = await anthropic({ respond: () => ({ text: 'ok' }) });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5', temperature: 0.4, top_p: 0.9 };
  const r = await run(model, [{ role: 'user', content: 'hi' }]);
  assert.equal(r.text, 'ok');
  assert.equal(mock.requests.length, 3, 'temperature, then top_p, were each refused once');
  await run(model, [{ role: 'user', content: 'again' }]);
  assert.equal(mock.requests.length, 4, 'the next request goes straight through');
  assert.equal('temperature' in mock.requests[3].body, false);
});

test('legacy budgeted thinking works through a tool loop', async () => {
  const mock = await anthropic({
    respond: (body, i) => (i === 0 ? { thinking: 'Think.', tools: [{ id: 'toolu_c', name: 'calculator', input: { expression: '1' } }] } : { text: 'Fine.' })
  });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-haiku-4-5', has_reasoning: 1, temperature: 0.5, max_tokens: 4000 };
  const first = await run(model, [{ role: 'user', content: 'go' }], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[0].rejected, undefined, mock.requests[0].rejected);
  const lost = await run(model, [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: first.calls.calls },
    { role: 'tool', tool_call_id: 'toolu_c', content: '1' }
  ], { tools: [CALC_TOOL] });
  assert.match(mock.requests[1].rejected, /must start with a thinking block/);
  assert.equal(mock.requests[2].body.thinking, undefined, 'thinking is turned off rather than failing the turn');
  assert.equal(lost.text, 'Fine.');
});

test('an output cap above the model limit is lowered to the limit', async () => {
  let cap = true;
  const mock = await anthropic({
    respond: (body) => {
      if (cap && body.max_tokens > 8192) { cap = false; return { status: 400, type: 'invalid_request_error', message: `max_tokens: ${body.max_tokens} > 8192, which is the maximum allowed number of output tokens for claude-3-5-haiku` }; }
      return { text: 'short' };
    }
  });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-3-5-haiku' };
  assert.equal((await run(model, [{ role: 'user', content: 'hi' }])).text, 'short');
  assert.equal(mock.requests[1].body.max_tokens, 8192);
});

test('Anthropic failures read as what to fix', async () => {
  const mock = await anthropic({ key: 'right', respond: (body) => (body.model === 'nope' ? { status: 404, type: 'not_found_error', message: 'model: nope' } : { status: 400, type: 'invalid_request_error', message: 'prompt is too long: 250000 tokens > 200000 maximum' }) });
  const bad = { provider_id: useProvider('anthropic', mock.url, 'wrong'), internal_name: 'claude-opus-5-5' };
  await assert.rejects(run(bad, [{ role: 'user', content: 'x' }]), /Upstream error 401: Anthropic rejected the API key/);
  const missing = { provider_id: useProvider('anthropic', mock.url, 'right'), internal_name: 'nope' };
  await assert.rejects(run(missing, [{ role: 'user', content: 'x' }]), /no model named "nope"/);
  const long = { provider_id: useProvider('anthropic', mock.url, 'right'), internal_name: 'claude-opus-5-5' };
  const err = await run(long, [{ role: 'user', content: 'x' }]).catch(e => e);
  assert.equal(isContextOverflowError(err), true, 'the context window code recognises the overflow');
  assert.deepEqual(parseOverflow(err), { prompt: 250000, ctx: 200000 });
  const down = { provider_id: useProvider('anthropic', 'http://127.0.0.1:1', 'right'), internal_name: 'claude-opus-5-5' };
  await assert.rejects(run(down, [{ role: 'user', content: 'x' }]), /Could not reach the model provider at http:\/\/127\.0\.0\.1:1/);
});

test('a rate limit is retried before it reaches the member', async () => {
  let n = 0;
  const mock = await anthropic({ respond: () => (n++ === 0 ? { status: 429, type: 'rate_limit_error', message: 'slow down', headers: { 'retry-after-ms': '10' } } : { text: 'through' }) });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5' };
  assert.equal((await run(model, [{ role: 'user', content: 'x' }])).text, 'through');
});

test('stopping an Anthropic reply aborts the stream cleanly', async () => {
  const mock = await anthropic({ respond: () => ({ text: 'a'.repeat(400), chunk: 4, delayMs: 15 }) });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5' };
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 120);
  const err = await run(model, [{ role: 'user', content: 'x' }], { signal: ctl.signal }).catch(e => e);
  assert.equal(err?.name, 'AbortError');
});

test('a refusal says so instead of showing an empty reply', async () => {
  const mock = await anthropic({ respond: () => ({ stop: 'refusal' }) });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-5-5' };
  const r = await run(model, [{ role: 'user', content: 'x' }]);
  assert.equal(r.finish, 'refusal');
  assert.match(r.text, /declined/);
});

test('one-shot calls, model listing and context detection work against Anthropic', async () => {
  const models = Array.from({ length: 5 }, (_, i) => ({ id: 'claude-mock-' + i, max_input_tokens: 1000000, max_tokens: 128000 }));
  const mock = await anthropic({ models, respond: () => anthropicTurn({ text: 'A short title' }) });
  const provider_id = useProvider('anthropic', mock.url, 'sk-ant-test');
  const r = await oneShotFull({ provider_id, internal_name: 'claude-opus-5-5', has_reasoning: 1 }, [{ role: 'user', content: 'Title this' }]);
  assert.equal(r.text, 'A short title');
  assert.equal(mock.requests.at(-1).body.stream, undefined);
  assert.equal(mock.requests.at(-1).body.thinking, undefined, 'one-shot helpers do not pay for thinking');
  const list = await listAnthropicModels({ base: mock.url, key: 'sk-ant-test' });
  assert.equal(list.length, 5, 'every page of the model list is read');
  assert.deepEqual(await anthropicModelInfo({ base: mock.url, key: 'sk-ant-test' }, 'claude-mock-2'), { context: 1000000, maxOutput: 128000 });
});

const stepMessage = (r) => ({
  role: 'assistant', content: r.text,
  tool_calls: r.calls.calls.map(c => ({ id: c.id, name: c.name, argsText: c.argsText, ...(c.extra ? { extra: c.extra } : {}) })),
  ...(r.calls.blocks?.length ? { blocks: r.calls.blocks } : {}),
  ...(r.reasoning ? { reasoning: r.reasoning } : {})
});

test('OpenAI streams reasoning summaries, text, parallel tool calls and cached usage on the Responses API', async () => {
  const mock = await responses({
    efforts: { 'gpt-5.5': ['none', 'low', 'medium', 'high', 'xhigh'] },
    respond: (body) => (body.input.some(it => it.type === 'function_call_output')
      ? { text: 'Both done.', usage: { input_tokens: 900, output_tokens: 20 }, cached: 600 }
      : { reasoning: 'Two sums, one call each.', summaryParts: 2, text: 'Checking.', tools: [{ id: 'call_x', name: 'calculator', input: { expression: '1+1' } }, { id: 'call_y', name: 'calculator', input: { expression: '2+2' } }] })
  });
  const model = { provider_id: useProvider('openai', mock.url, 'sk-test'), internal_name: 'gpt-5.5', max_tokens: 500, resolved_kwargs: { reasoning_effort: 'high' } };
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } };
  const r = await run(model, [{ role: 'system', content: 'Sys' }, { role: 'user', content: [{ type: 'text', text: 'go' }, image] }], { tools: [CALC_TOOL] });
  const body = mock.requests[0].body;
  assert.equal(mock.requests[0].rejected, undefined, mock.requests[0].rejected);
  assert.equal(body.max_output_tokens, 500);
  assert.deepEqual(body.reasoning, { effort: 'high', summary: 'auto' });
  assert.equal(body.store, false);
  assert.deepEqual(body.input[1].content, [{ type: 'input_text', text: 'go' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }]);
  assert.deepEqual(body.tools[0], { type: 'function', name: 'calculator', description: 'Evaluate maths', parameters: CALC_TOOL.function.parameters, strict: false });
  assert.equal(r.reasoning, 'Two sums, on\n\ne call each.', 'summary parts are kept apart');
  assert.equal(r.text, 'Checking.');
  assert.equal(r.finish, 'tool_calls');
  assert.deepEqual(r.calls.calls.map(c => [c.id, JSON.parse(c.argsText).expression]), [['call_x', '1+1'], ['call_y', '2+2']]);
  assert.deepEqual(r.calls.blocks.map(b => b.type), ['reasoning', 'function_call', 'function_call']);
  const next = await run(model, [
    { role: 'user', content: 'go' },
    stepMessage(r),
    { role: 'tool', tool_call_id: 'call_x', content: '2' },
    { role: 'tool', tool_call_id: 'call_y', content: '4' }
  ], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[1].rejected, undefined, mock.requests[1].rejected);
  assert.deepEqual(mock.requests[1].body.input.map(it => it.type || it.role), ['user', 'assistant', 'reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output']);
  assert.equal(next.text, 'Both done.');
  assert.deepEqual(next.usage, { prompt: 900, completion: 20, total: 920, cacheRead: 600, cacheWrite: 0 });
});

test('a Responses history with a lost call or result is repaired instead of refused', async () => {
  const { toResponsesInput } = await import('../llm/responses.js');
  const items = toResponsesInput([
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_a', name: 'calculator', argsText: '{}' }] },
    { role: 'tool', tool_call_id: 'call_gone', content: 'orphan' },
    { role: 'user', content: '' }
  ]);
  assert.deepEqual(items.map(it => it.type || it.role), ['user', 'function_call', 'function_call_output', 'user']);
  assert.equal(items[2].call_id, 'call_a');
  assert.equal(items[3].content, 'Tool result: orphan');
});

test('Responses refusals are recovered: an effort the model rejects, an unverified summary, stale reasoning', async () => {
  const mock = await responses({
    efforts: { 'gpt-6-astra': ['low', 'medium', 'high', 'xhigh', 'max'] },
    rejects: { 'gpt-6-sol': { 'reasoning.summary': 'Your organization must be verified to generate reasoning summaries.' } },
    respond: () => ({ text: 'fine' })
  });
  const provider_id = useProvider('openai', mock.url, 'sk-test');
  const astra = await run({ provider_id, internal_name: 'gpt-6-astra', resolved_kwargs: { reasoning_effort: 'none' } }, [{ role: 'user', content: 'x' }]);
  assert.equal(astra.text, 'fine');
  assert.equal(mock.requests.at(-1).body.reasoning, undefined, 'an effort the model refuses is dropped so the turn still answers');
  const sol = { provider_id, internal_name: 'gpt-6-sol', resolved_kwargs: { reasoning_effort: 'high' } };
  assert.equal((await run(sol, [{ role: 'user', content: 'x' }])).text, 'fine');
  assert.deepEqual(mock.requests.at(-1).body.reasoning, { effort: 'high' }, 'the effort survives, only the summary goes');
  const before = mock.requests.length;
  await run(sol, [{ role: 'user', content: 'x' }]);
  assert.equal(mock.requests.length, before + 1, 'and that is remembered');
  const stale = await run({ provider_id, internal_name: 'gpt-5.5' }, [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_s', name: 'calculator', argsText: '{}' }], blocks: [{ type: 'reasoning', id: 'rs_unknown', summary: [], encrypted_content: 'enc_old' }, { type: 'function_call', call_id: 'call_s' }] },
    { role: 'tool', tool_call_id: 'call_s', content: '1' }
  ], { tools: [CALC_TOOL] });
  assert.equal(stale.text, 'fine', 'reasoning the provider can no longer verify is left out');
});

test('a Responses reply that runs out of room is truncated, and a failed one fails the step', async () => {
  const mock = await responses({ respond: (body) => (body.model === 'cut' ? { text: 'half', incomplete: 'max_output_tokens' } : { text: 'x', streamError: 'The server had an error while processing your request.' }) });
  const provider_id = useProvider('openai', mock.url, 'sk-test');
  const cut = await run({ provider_id, internal_name: 'cut' }, [{ role: 'user', content: 'x' }]);
  assert.equal(cut.finish, 'length');
  await assert.rejects(run({ provider_id, internal_name: 'boom' }, [{ role: 'user', content: 'x' }]), /had an error while processing/);
});

test('OpenAI-compatible chat streams text, parallel tool calls and usage', async () => {
  const mock = await openai({
    respond: () => ({ text: 'Checking.', tools: [{ id: 'call_x', name: 'calculator', input: { expression: '1+1' } }, { id: 'call_y', name: 'calculator', input: { expression: '2+2' } }] })
  });
  const model = { provider_id: useProvider('xai', mock.url, 'sk-test'), internal_name: 'grok-4.7', max_tokens: 500 };
  const r = await run(model, [{ role: 'system', content: 'Sys' }, { role: 'user', content: 'go' }], { tools: [CALC_TOOL] });
  const body = mock.requests[0].body;
  assert.equal(mock.requests[0].rejected, undefined, mock.requests[0].rejected);
  assert.equal(body.max_tokens, 500);
  assert.equal(body.stream_options.include_usage, true);
  assert.equal(r.text, 'Checking.');
  assert.deepEqual(r.calls.calls.map(c => [c.id, JSON.parse(c.argsText).expression]), [['call_x', '1+1'], ['call_y', '2+2']]);
  assert.deepEqual(r.usage, { prompt: 30, completion: 12, total: 42, cacheRead: 0, cacheWrite: 0 });
  const next = await run(model, [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: 'Checking.', tool_calls: r.calls.calls },
    { role: 'tool', tool_call_id: 'call_x', content: '2' },
    { role: 'tool', tool_call_id: 'call_y', content: '4' }
  ], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[1].rejected, undefined, mock.requests[1].rejected);
  assert.equal(next.finish, 'tool_calls');
});

test('OpenAI-compatible reasoning models get the parameters they accept', async () => {
  const rejects = {
    'o-mock': {
      max_tokens: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
      temperature: "Unsupported value: 'temperature' does not support 0.7 with this model. Only the default (1) value is supported."
    },
    'compat-mock': { max_completion_tokens: "Unrecognized request argument supplied: max_completion_tokens" }
  };
  const mock = await openai({ rejects, respond: () => ({ text: 'fine' }) });
  const provider_id = useProvider('xai', mock.url, 'sk-test');
  const r = await run({ provider_id, internal_name: 'o-mock', temperature: 0.7, max_tokens: 300 }, [{ role: 'user', content: 'x' }]);
  assert.equal(r.text, 'fine');
  assert.equal(mock.requests.at(-1).body.temperature, undefined);
  const compat = await run({ provider_id, internal_name: 'compat-mock', max_tokens: 300 }, [{ role: 'user', content: 'x' }]);
  assert.equal(compat.text, 'fine');
  assert.equal(mock.requests.at(-1).body.max_tokens, 300, 'a compatible server that only knows max_tokens gets it back');
});

test('OpenAI failures read as what to fix', async () => {
  const mock = await responses({ key: 'right', respond: () => ({ status: 429, message: 'You exceeded your current quota, please check your plan and billing details.' }) });
  await assert.rejects(run({ provider_id: useProvider('openai', mock.url, 'wrong'), internal_name: 'gpt-mock' }, [{ role: 'user', content: 'x' }]), /Upstream error 401: The provider rejected the API key\. Check the key on this connection\. Incorrect API key/);
  await assert.rejects(run({ provider_id: useProvider('openai', mock.url, 'right'), internal_name: 'gpt-mock' }, [{ role: 'user', content: 'x' }]), /Upstream error 429: .*exceeded your current quota/);
  assert.equal(upstreamMessage(500, 'plain text failure'), 'Upstream error 500: The provider had an internal error. plain text failure');
  assert.equal(fixOpenAiBody(400, '{"error":{"message":"bad","param":"messages"}}', { messages: [] }, memoFor('x', 'y')), null, 'a required field is never dropped');
});

test('OpenAI one-shot calls recover the same way', async () => {
  const mock = await responses({ rejects: { 'o-mock': { reasoning: "Unsupported parameter: 'reasoning.effort' is not supported with this model." } }, respond: () => ({ text: 'Title' }) });
  const provider_id = useProvider('openai', mock.url, 'sk-test');
  const r = await oneShotFull({ provider_id, internal_name: 'o-mock', kwargs: [{ id: 'e', name: 'reasoning_effort', target: 'body', values: ['low', 'high'] }] }, [{ role: 'user', content: 'x' }]);
  assert.equal(r.text, 'Title');
  assert.equal(mock.requests[0].body.reasoning.effort, 'low', 'a one-shot call asks for the lightest effort');
  assert.equal(mock.requests[0].body.stream, false);
  assert.deepEqual(r.usage, { prompt: 30, completion: 12, total: 42, cacheRead: 0, cacheWrite: 0 });
});

test('Mistral thinking chunks stream as reasoning, and a one-shot reply keeps only the answer', async () => {
  const mock = await openai({ dialect: 'mistral', respond: () => ({ reasoning: 'Weigh it up.', text: 'Answer.' }) });
  const model = { provider_id: useProvider('mistral', mock.url, 'sk-test'), internal_name: 'mistral-medium-3-5', resolved_kwargs: { reasoning_effort: 'high' } };
  const r = await run(model, [{ role: 'user', content: 'x' }]);
  assert.equal(r.reasoning, 'Weigh it up.');
  assert.equal(r.text, 'Answer.');
  assert.equal(mock.requests[0].body.reasoning_effort, 'high');
  assert.equal((await oneShotFull(model, [{ role: 'user', content: 'x' }])).text, 'Answer.');
});

test('OpenRouter gets its reasoning details back across a tool step', async () => {
  const mock = await openai({
    dialect: 'openrouter', details: true,
    respond: (body) => (body.messages.some(m => m.role === 'tool') ? { text: 'Done.' } : { reasoning: 'Call the tool.', tools: [{ id: 'call_o', name: 'calculator', input: { expression: '3*3' } }] })
  });
  const model = { provider_id: useProvider('openrouter', mock.url, 'sk-test'), internal_name: 'anthropic/claude-opus-5-5', resolved_kwargs: { reasoning: { effort: 'high' } } };
  const r = await run(model, [{ role: 'user', content: 'go' }], { tools: [CALC_TOOL] });
  assert.equal(r.reasoning, 'Call the tool.', 'shown once, not once per field');
  assert.deepEqual(mock.requests[0].body.reasoning, { effort: 'high' });
  assert.equal(r.calls.blocks.length, 1);
  const next = await run(model, [{ role: 'user', content: 'go' }, stepMessage(r), { role: 'tool', tool_call_id: 'call_o', content: '9' }], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[1].rejected, undefined, mock.requests[1].rejected);
  assert.equal(next.text, 'Done.');
});

test('Gemini thought signatures ride on the tool calls they came with', async () => {
  const mock = await openai({ signatures: true, respond: (body) => (body.messages.some(m => m.role === 'tool') ? { text: 'Done.' } : { tools: [{ id: 'call_g', name: 'calculator', input: {} }] }) });
  const model = { provider_id: useProvider('gemini', mock.url, 'sk-test'), internal_name: 'gemini-3.1-pro-preview' };
  const r = await run(model, [{ role: 'user', content: 'go' }], { tools: [CALC_TOOL] });
  assert.match(r.calls.calls[0].extra.google.thought_signature, /^sig_/);
  await run(model, [{ role: 'user', content: 'go' }, stepMessage(r), { role: 'tool', tool_call_id: 'call_g', content: '1' }], { tools: [CALC_TOOL] });
  assert.equal(mock.requests[1].rejected, undefined, mock.requests[1].rejected);
  const stripped = { ...stepMessage(r), tool_calls: r.calls.calls.map(c => ({ id: c.id, name: c.name, argsText: c.argsText })) };
  await assert.rejects(run(model, [{ role: 'user', content: 'go' }, stripped, { role: 'tool', tool_call_id: 'call_g', content: '1' }], { tools: [CALC_TOOL] }), /thought_signature/, 'the mock really enforces it');
});

const BIG_SYSTEM = 'You are a careful assistant. '.repeat(400);

test('Claude reuses the cached prompt across tool steps and turns', async () => {
  const mock = await anthropic({
    respond: (body) => {
      const done = body.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result'));
      return done ? { text: 'Done.' } : { tools: [{ id: 'toolu_k', name: 'calculator', input: { expression: '1+1' } }] };
    }
  });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-4-8' };
  const turn = [{ role: 'system', content: BIG_SYSTEM }, { role: 'user', content: 'Add one and one.' }];
  const step1 = await run(model, turn, { tools: [CALC_TOOL] });
  const body = mock.requests[0].body;
  assert.deepEqual(body.cache_control, { type: 'ephemeral' }, 'the conversation carries the moving breakpoint');
  assert.deepEqual(body.tools.at(-1).cache_control, { type: 'ephemeral' });
  assert.equal(body.system[0].cache_control.type, 'ephemeral');
  assert.equal(step1.usage.cacheRead, 0);
  assert.ok(step1.usage.cacheWrite > 2000, 'the first request writes the prefix');

  const step2 = await run(model, [...turn, { role: 'assistant', content: '', tool_calls: step1.calls.calls }, { role: 'tool', tool_call_id: 'toolu_k', content: '2' }], { tools: [CALC_TOOL] });
  assert.ok(step2.usage.cacheRead >= step1.usage.cacheWrite, 'the next tool step reads everything the first one wrote');

  const next = await run(model, [...turn, { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'And two and two?' }], { tools: [CALC_TOOL] });
  assert.ok(next.usage.cacheRead > 2000, 'the next turn reads the tools and system prompt back');

  const priced = { internal_name: 'claude-opus-4-8', cost_in: 5, cost_out: 25 };
  assert.ok(usageCost(priced, step2.usage) < usageCost(priced, { ...step2.usage, cacheRead: 0, cacheWrite: 0 }) / 2, 'a cached step costs well under half');
});

test('a proxy that refuses cache markers still gets the request, without them', async () => {
  const mock = await anthropic({ rejectCache: true, respond: () => ({ text: 'plain' }) });
  const model = { provider_id: useProvider('anthropic', mock.url, 'sk-ant-test'), internal_name: 'claude-opus-4-8' };
  assert.equal((await run(model, [{ role: 'system', content: 'Sys' }, { role: 'user', content: 'hi' }], { tools: [CALC_TOOL] })).text, 'plain');
  assert.equal((await run(model, [{ role: 'user', content: 'again' }])).text, 'plain');
  assert.equal(mock.requests.length, 3, 'refused once, then remembered');
  assert.equal(mock.requests[2].body.cache_control, undefined);
});

test('OpenAI cached tokens are counted and priced', async () => {
  const mock = await responses({ respond: () => ({ text: 'ok', usage: { input_tokens: 1000, output_tokens: 10 }, cached: 800 }) });
  const r = await run({ provider_id: useProvider('openai', mock.url, 'sk-test'), internal_name: 'gpt-5.4' }, [{ role: 'user', content: 'x' }]);
  assert.equal(r.usage.cacheRead, 800);
  const cost = usageCost({ internal_name: 'gpt-5.4', cost_in: 2.5, cost_out: 15 }, r.usage);
  assert.equal(Number(cost.toFixed(6)), Number(((200 + 800 * 0.1) / 1e6 * 2.5 + 10 / 1e6 * 15).toFixed(6)));
});

test('Claude prices and cache rates match the published ones', () => {
  const price = (id) => { const p = matchPreset(id); return p && [p.in, p.out]; };
  assert.deepEqual(price('claude-haiku-4-5'), [1, 5]);
  assert.deepEqual(price('claude-opus-4-6'), [5, 25]);
  assert.deepEqual(price('claude-opus-4-1'), [15, 75]);
  assert.deepEqual(price('claude-sonnet-4-6'), [3, 15]);
  assert.deepEqual(price('claude-sonnet-5-5'), [2, 10]);
  assert.deepEqual(price('claude-opus-5-5'), [4, 20]);
  assert.deepEqual(cacheRates('claude-opus-5-5'), { read: 0.05, write: 1.25 });
  assert.deepEqual(cacheRates('claude-fable-5-1'), { read: 0.025, write: 1.25 });
  assert.deepEqual(cacheRates('claude-sonnet-5-5'), { read: 0.1, write: 1.25 });
  assert.deepEqual(cacheRates('local-model'), { read: 1, write: 1 });
});
test('a continued reply is sent as an open assistant turn in each provider dialect', async () => {
  const { canPrefill, refusePrefill } = await import('../llm/index.js');
  const mock = await openai({ key: 'k', respond: () => ({ text: 'ld' }) });
  const turns = [{ role: 'user', content: 'say hello world' }, { role: 'assistant', content: 'hello wor', prefill: true, held: true }];
  for (const type of ['llamacpp', 'vllm', 'mistral', 'moonshot', 'openrouter']) {
    const model = { provider_id: useProvider(type, mock.url, 'k'), internal_name: 'm-' + type };
    assert.equal(canPrefill(model), true, type);
    const r = await run(model, turns);
    assert.equal(r.text, 'ld');
    const body = mock.requests.at(-1).body;
    const last = body.messages.at(-1);
    assert.deepEqual([last.role, last.content], ['assistant', 'hello wor'], type);
    assert.equal(last.held, undefined, 'internal flags never reach the wire');
    assert.equal(last.prefix, type === 'mistral' ? true : undefined, type);
    assert.equal(last.partial, type === 'moonshot' ? true : undefined, type);
    assert.equal(body.continue_final_message, type === 'vllm' ? true : undefined, type);
    assert.equal(body.add_generation_prompt, type === 'vllm' ? false : undefined, type);
  }
  const plain = { provider_id: useProvider('openai', mock.url, 'k'), internal_name: 'gpt-mock' };
  assert.equal(canPrefill(plain), false, 'OpenAI has no prefill, so continuing falls back to an instruction');
  const local = { provider_id: useProvider('llamacpp', mock.url, 'k'), internal_name: 'thinker' };
  refusePrefill(local);
  assert.equal(canPrefill(local), false, 'a refusal is remembered per connection and model');
  const claude = { provider_id: useProvider('anthropic', mock.url, 'k'), internal_name: 'claude-x' };
  assert.equal(canPrefill(claude), true);
  assert.equal(canPrefill({ ...claude, has_reasoning: true }), false, 'Claude cannot prefill with thinking on');
});

test('an Anthropic prefill stays the last turn, without trailing whitespace', () => {
  const { messages } = toAnthropic([
    { role: 'user', content: 'Write a loop' },
    { role: 'assistant', content: 'for (let i = 0; i < n; i++) {\n  ', prefill: true }
  ]);
  assert.deepEqual(messages.map(m => m.role), ['user', 'assistant']);
  assert.equal(messages[1].content[0].text, 'for (let i = 0; i < n; i++) {');
  const closed = toAnthropic([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello. ' }]).messages;
  assert.equal(closed.at(-1).role, 'user', 'an ordinary trailing reply still gets a user turn after it');
});

test('a llama.cpp error inside the stream fails the step instead of ending it quietly', async () => {
  const mock = await openai({ key: 'k', respond: () => ({ reasoning: 'Let me think about this for a while.', streamError: 'Context size has been exceeded.' }) });
  const model = { provider_id: useProvider('llamacpp', mock.url, 'k'), internal_name: 'thinker' };
  const events = [];
  await assert.rejects(
    streamCompletion({ model, messages: [{ role: 'user', content: 'hi' }], onEvent: (e) => events.push(e) }),
    (err) => isContextOverflowError(err) && /Context size has been exceeded/.test(err.message)
  );
  assert.equal(events.filter(e => e.type === 'reasoning').map(e => e.text).join(''), 'Let me think about this for a while.', 'what arrived before the error is still delivered');
  assert.equal(events.some(e => e.type === 'finish'), false);
});

test('a model that thinks until its limit still gives the chat a title', async () => {
  const thought = (body) => /<\/think>/.test(body.messages.at(-1).content);
  const mock = await openai({ key: 'k', respond: (body) => ({ text: thought(body) ? '{"title": "Expense tracker"}' : '' }) });
  const model = { id: 'titler', provider_id: useProvider('llamacpp', mock.url, 'k'), internal_name: 'titler' };
  assert.equal(await generateTitle(model, 'Build an expense tracker', 'Done.'), 'Expense tracker');
  assert.ok(mock.requests.every(r => r.body.max_tokens > 0), 'a local model cannot think about a title without end');
  const other = { id: 'other', provider_id: useProvider('gemini', mock.url, 'k'), internal_name: 'other' };
  await generateTitle(other, 'Build an expense tracker', 'Done.');
  assert.equal(mock.requests.at(-1).body.max_tokens, undefined, 'a connection that cannot skip the thinking is not cut short');
});

test('requests to one llama.cpp model wait their turn unless parallel requests are allowed', async () => {
  const arrivals = [];
  const mock = await openai({ key: 'k', respond: () => { arrivals.push(Date.now()); return { text: 'one two three four five six', delayMs: 15 }; } });
  const model = { provider_id: useProvider('llamacpp', mock.url, 'k'), internal_name: 'slots' };
  const msgs = [{ role: 'user', content: 'hi' }];

  const both = await Promise.all([run(model, msgs), oneShotFull(model, msgs)]);
  assert.equal(both[0].text, 'one two three four five six');
  assert.ok(arrivals[1] - arrivals[0] >= 80, 'the one-shot waited for the streamed reply to finish');

  arrivals.length = 0;
  await Promise.all([run({ ...model, parallel_requests: 1 }, msgs), run({ ...model, parallel_requests: 1 }, msgs)]);
  assert.ok(arrivals[1] - arrivals[0] < 60, 'with parallel requests allowed both run at once');

  arrivals.length = 0;
  const ctl = new AbortController();
  const busy = run(model, msgs);
  const waiting = run(model, msgs, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  await busy;
  assert.equal(arrivals.length, 1, 'a request cancelled while it waits never reaches the backend');

  arrivals.length = 0;
  const other = { provider_id: useProvider('vllm', mock.url, 'k'), internal_name: 'slots' };
  await Promise.all([run(other, msgs), run(other, msgs)]);
  assert.ok(arrivals[1] - arrivals[0] < 60, 'only llama.cpp shares one window between its slots');
});

test('overflow errors from cloud providers give their exact sizes', () => {
  const cases = [
    ["This model's maximum context length is 8192 tokens. However, your messages resulted in 9001 tokens.", { prompt: 9001, ctx: 8192 }],
    ["This endpoint's maximum context length is 131072 tokens. However, you requested about 140000 tokens", { prompt: 140000, ctx: 131072 }],
    ['Prompt contains 40000 tokens and 0 draft tokens, too large for model with 32768 maximum context length', { prompt: 40000, ctx: 32768 }],
    ['The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).', { prompt: 1200000, ctx: 1048576 }]
  ];
  for (const [msg, want] of cases) {
    assert.equal(isContextOverflowError(new Error(msg)), true, msg);
    assert.deepEqual(parseOverflow(new Error(msg)), want, msg);
  }
});

test('a rolling summary folds the oldest turns with the chatting model, and recall finds them word for word', async () => {
  const { foldStep } = await import('../lib/context/convo.js');
  const { runRecall } = await import('../lib/context/recall.js');
  const { db } = await import('../db.js');
  let asked = null;
  const mock = await openai({ key: 'k', respond: (body) => { asked = body; return { text: '## Goals\nPlan a trip to Lisbon.' }; } });
  const model = { id: 'm-fold', provider_id: useProvider('xai', mock.url, 'k'), internal_name: 'gpt-mock', recent_window: 2, num_ctx: 8192 };
  const chatId = 'fold-chat';
  db.chats.insert({ id: chatId, user_id: null, title: 'Trip', created_at: 1, updated_at: 1 });
  let parent = null;
  for (let i = 0; i < 6; i++) {
    const id = 'fold-m' + i;
    db.messages.insert({ id, chat_id: chatId, role: i % 2 ? 'assistant' : 'user', content: (i % 2 ? 'Answer about Lisbon ' : 'Question about Lisbon ') + i, parent_id: parent, created_at: 1000 + i });
    parent = id;
  }
  db.chats.update(chatId, { active_leaf: parent });

  assert.equal(await foldStep(null, { id: chatId }, model), true);
  const chat = db.chats.byId(chatId);
  assert.equal(chat.summary, '## Goals\nPlan a trip to Lisbon.');
  assert.equal(chat.summary_upto, 1003, 'everything but the two most recent messages is folded');
  const sent = asked.messages.at(-1).content;
  assert.ok(sent.includes('Question about Lisbon 0') && sent.includes('Answer about Lisbon 3') && !sent.includes('Lisbon 4'));
  assert.equal(asked.max_tokens, 2048, 'the summary is capped to a share of the window');
  assert.equal(await foldStep(null, { id: chatId }, model), false, 'nothing is left to fold outside the recent window');

  const found = runRecall(chatId, { query: 'question lisbon' });
  assert.equal(found.ok, true);
  assert.equal(found.count, 4, 'only folded messages are searched, not the two kept verbatim');
  assert.deepEqual(found.matches.slice(0, 2).map(m => m.text), ['Question about Lisbon 0', 'Question about Lisbon 2'], 'messages matching more words come first');
  assert.equal(runRecall(chatId, { query: '' }).ok, false);
});

test('a folded image is described in full once, kept beside the summary, and recall can show it again', async () => {
  const { foldStep, summaryText } = await import('../lib/context/convo.js');
  const { runRecall } = await import('../lib/context/recall.js');
  const { UPLOADS } = await import('../lib/files/uploads.js');
  const { db } = await import('../db.js');
  fs.mkdirSync(UPLOADS, { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(UPLOADS, 'fold-chart.png'), png);
  const asked = [];
  const mock = await openai({ key: 'k', respond: (body) => {
    asked.push(body);
    const sawImage = body.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
    return { text: sawImage ? 'A bar chart titled "Q3 sales" with four bars: 10, 20, 30, 40.' : '## Goals\nReview the sales chart.' };
  } });
  const model = { id: 'm-vision', provider_id: useProvider('xai', mock.url, 'k'), internal_name: 'gpt-vision', has_vision: 1, recent_window: 2, num_ctx: 8192 };
  const chatId = 'fold-image-chat';
  db.chats.insert({ id: chatId, user_id: null, title: 'Sales', created_at: 1, updated_at: 1 });
  const rows = [
    { role: 'user', content: 'Here is the chart', attachments: [{ name: 'chart.png', type: 'image/png', url: '/uploads/fold-chart.png' }] },
    { role: 'assistant', content: 'Sales grow every month.' },
    { role: 'user', content: 'Thanks' },
    { role: 'assistant', content: 'Any time.' }
  ];
  let parent = null;
  rows.forEach((r, i) => {
    const id = 'fold-img-m' + i;
    db.messages.insert({ id, chat_id: chatId, parent_id: parent, created_at: 2000 + i, ...r });
    parent = id;
  });
  db.chats.update(chatId, { active_leaf: parent });

  assert.equal(await foldStep(null, { id: chatId }, model), true);
  const chat = db.chats.byId(chatId);
  assert.deepEqual(chat.summary_images, [{ url: '/uploads/fold-chart.png', name: 'chart.png', detail: 'A bar chart titled "Q3 sales" with four bars: 10, 20, 30, 40.' }]);
  assert.equal(db.messages.byId('fold-img-m0').attachments[0].image_detail, chat.summary_images[0].detail, 'the description is saved once on the attachment');
  assert.equal(asked.filter(b => b.messages.some(m => Array.isArray(m.content))).length, 1, 'the image is described in one request');
  const text = summaryText(chat, true);
  assert.ok(text.startsWith('## Goals') && text.includes('## Images from earlier in the conversation') && text.includes('"chart.png": A bar chart titled "Q3 sales"') && text.includes('call recall'));

  const seen = runRecall(chatId, { query: 'chart' }, { vision: true });
  assert.equal(seen.images.length, 1);
  assert.equal(seen.images[0].mime, 'image/png');
  assert.equal(seen.images[0].data, png.toString('base64'), 'recall returns the original image at full quality');
  assert.equal(runRecall(chatId, { query: 'q3 sales' }, { vision: false }).images.length, 0, 'a model without vision only gets the text');
  assert.ok(runRecall(chatId, { query: 'q3 sales' }, { vision: false }).matches[0].text.includes('[Image "chart.png": A bar chart'), 'the description itself is searchable and ranks first');
});

const { isLocalType } = await import('../lib/catalog/providers.js');
const { buildResponsesBody } = await import('../llm/responses.js');

const efforts = (type, id) => cloudPreset(type, id)?.kwargs.find(k => k.id === 'effort');
const payload = (preset, picked = {}) => {
  const defs = sanitizeKwargs(preset.kwargs);
  return kwargPayload(defs, resolveKwargValues(defs, picked, false));
};

test('every cloud connection type has a catalog, and local ones are left to the admin', () => {
  for (const [type, spec] of Object.entries(PROVIDER_TYPES)) {
    if (spec.local) continue;
    const sample = {
      openai: 'gpt-5.5', anthropic: 'claude-opus-5-5', gemini: 'gemini-3.1-pro-preview', moonshot: 'kimi-k2.6', mistral: 'mistral-medium-3-5',
      meta: 'Llama-4-Maverick-17B-128E-Instruct-FP8', xai: 'grok-4.7', deepseek: 'deepseek-v4-pro'
    }[type];
    if (type === 'openrouter') continue;
    assert.ok(sample, 'a sample model for ' + type);
    assert.ok(cloudPreset(type, sample), type + ' recognises ' + sample);
  }
  assert.equal(isLocalType('llamacpp'), true);
  assert.equal(cloudPreset('llamacpp', 'qwen3'), null);
  assert.equal(cloudPreset('openai', ''), null);
  assert.equal(cloudPreset('openai', 'my-fine-tune'), null, 'an unknown id gets nothing rather than a guess');
});

test('OpenAI models offer the effort levels each generation accepts', () => {
  assert.deepEqual(efforts('openai', 'gpt-6-astra').values, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(efforts('openai', 'gpt-6.1-sol').values, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(efforts('openai', 'gpt-6-luna').values, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(efforts('openai', 'gpt-5.5').values, ['none', 'low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(efforts('openai', 'gpt-5.4-mini').values, ['none', 'low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(efforts('openai', 'gpt-5.1').values, ['none', 'low', 'medium', 'high']);
  assert.deepEqual(efforts('openai', 'gpt-5-mini').values, ['minimal', 'low', 'medium', 'high']);
  assert.deepEqual(efforts('openai', 'o3').values, ['low', 'medium', 'high']);
  assert.equal(cloudPreset('openai', 'gpt-5-chat-latest').kwargs.length, 0);
  assert.equal(cloudPreset('openai', 'gpt-4o').vision, true);
  assert.equal(efforts('openai', 'gpt-6-astra').control, 'auto');
  assert.equal(efforts('openai', 'gpt-6-luna').control, 'select', 'six levels read better as a list');
  assert.equal(catalogCtx('openai', 'gpt-6-astra'), 1050000);
});

test('Claude models get adaptive thinking and their effort range, under the effort name the API reads', () => {
  const opus = cloudPreset('anthropic', 'claude-opus-5-5');
  assert.equal(opus.reasoning, true);
  assert.equal(efforts('anthropic', 'claude-opus-5-5').default, 'medium', 'Opus 5.5 defaults to medium');
  assert.equal(efforts('anthropic', 'claude-sonnet-5-5').default, 'high');
  assert.deepEqual(efforts('anthropic', 'claude-sonnet-4-6').values, ['low', 'medium', 'high', 'max']);
  assert.deepEqual(efforts('anthropic', 'claude-opus-4-5').values, ['low', 'medium', 'high']);
  assert.equal(efforts('anthropic', 'claude-haiku-4-5'), undefined, 'budget-thinking models get no effort control');
  assert.equal(cloudPreset('anthropic', 'claude-haiku-4-5').reasoning, true);
  assert.deepEqual(efforts('anthropic', 'anthropic.claude-fable-5-1').values, ['low', 'medium', 'high', 'xhigh', 'max'], 'a platform prefix is ignored');
  const model = { internal_name: 'claude-opus-5-5', has_reasoning: 1, kwargs: presetPatch(opus).kwargs };
  const params = buildParams(model, PROVIDER_TYPES.anthropic, { messages: [{ role: 'user', content: 'hi' }], kwargs: payload(opus, { effort: 'xhigh' }) });
  assert.deepEqual(params.output_config, { effort: 'xhigh' });
  assert.equal(params.thinking.type, 'adaptive');
  assert.equal('effort' in params, false);
});

test('Gemini, Mistral, xAI and Meta models get their own levels', () => {
  assert.deepEqual(efforts('gemini', 'models/gemini-3-pro-preview').values, ['low', 'high']);
  assert.deepEqual(efforts('gemini', 'gemini-3.5-flash-lite').values, ['minimal', 'low', 'medium', 'high']);
  assert.equal(efforts('gemini', 'gemini-3.5-flash-lite').default, 'minimal');
  assert.deepEqual(efforts('gemini', 'gemini-2.5-flash').values, ['none', 'low', 'medium', 'high']);
  assert.deepEqual(efforts('gemini', 'gemini-4-argon').values, ['low', 'medium', 'high']);
  assert.equal(cloudPreset('gemini', 'gemini-embedding-001').kwargs.length, 0);
  assert.deepEqual(efforts('mistral', 'mistral-small-latest').values, ['none', 'high']);
  assert.deepEqual(efforts('mistral', 'zai-glm-5-3').values, ['low', 'high', 'max']);
  assert.equal(cloudPreset('mistral', 'magistral-medium-latest').kwargs.length, 0);
  assert.deepEqual(efforts('xai', 'grok-4.7').values, ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(efforts('xai', 'grok-4.3').values, ['none', 'low', 'medium', 'high']);
  assert.equal(cloudPreset('meta', 'Llama-4-Scout-17B-16E-Instruct-FP8').vision, true);
});

test('Kimi and DeepSeek get a thinking switch that sends their nested field', () => {
  const kimi = cloudPreset('moonshot', 'kimi-k2.6');
  assert.deepEqual(payload(kimi), { thinking: { type: 'enabled' } });
  assert.deepEqual(payload(kimi, { thinking: 'false' }), { thinking: { type: 'disabled' } });
  assert.equal(cloudPreset('moonshot', 'kimi-k3.1-pro').kwargs.length, 0, 'always-thinking models get no switch');
  const deep = cloudPreset('deepseek', 'deepseek-v4-pro');
  assert.deepEqual(payload(deep), { thinking: { type: 'enabled' }, reasoning_effort: 'high' });
  assert.deepEqual(payload(deep, { thinking: 'false', effort: 'max' }), { thinking: { type: 'disabled' } }, 'effort stays out while thinking is off');
  assert.equal(PROVIDER_TYPES.deepseek.replay, 'reasoning_content');
  assert.equal(PROVIDER_TYPES.moonshot.replay, 'reasoning_content');
});

test('OpenRouter capabilities come from its own model listing', () => {
  forgetListings();
  assert.equal(cloudPreset('openrouter', 'openai/gpt-6-astra'), null, 'nothing is guessed before a listing');
  rememberListing('p-or', [
    { id: 'openai/gpt-6-astra', context_length: 1050000, architecture: { input_modalities: ['text', 'image'] }, reasoning: { supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low'], default_effort: 'medium', mandatory: true } },
    { id: 'qwen/qwen3-max', context_length: 262144, architecture: { input_modalities: ['text'] }, reasoning: { default_enabled: false } },
    { id: 'meta-llama/llama-4-scout', context_length: 327680, architecture: { input_modalities: ['text', 'image'] } }
  ]);
  const listing = listingFor('p-or');
  const astra = cloudPreset('openrouter', 'openai/gpt-6-astra', listing);
  assert.deepEqual(astra.kwargs[0].values, ['low', 'medium', 'high', 'xhigh', 'max'], 'highest-first is turned into a slider order');
  assert.equal(astra.kwargs[0].name, 'reasoning.effort');
  assert.deepEqual(payload(astra, { effort: 'xhigh' }), { reasoning: { effort: 'xhigh' } });
  assert.equal(astra.ctx, 1050000);
  assert.equal(astra.vision, true);
  const qwen = cloudPreset('openrouter', 'qwen/qwen3-max', listing);
  assert.deepEqual(payload(qwen), { reasoning: { enabled: false } });
  assert.deepEqual(payload(qwen, { thinking: 'true' }), { reasoning: { enabled: true } });
  assert.equal(cloudPreset('openrouter', 'meta-llama/llama-4-scout', listing).kwargs.length, 0);
  assert.equal(catalogCtx('openrouter', 'meta-llama/llama-4-scout', listing), 327680);
});

test('every catalog control survives sanitising, and the client builds the same request as the server', () => {
  const ids = {
    openai: ['gpt-6-astra', 'gpt-6-luna', 'gpt-5.5', 'gpt-5.1', 'gpt-5', 'o4-mini'],
    anthropic: ['claude-opus-5-5', 'claude-sonnet-4-6', 'claude-opus-4-5'],
    gemini: ['gemini-3-pro-preview', 'gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'],
    moonshot: ['kimi-k2.6'], mistral: ['mistral-medium-3-5', 'zai-glm-5-3'], xai: ['grok-4.7', 'grok-4.3', 'grok-3-mini'], deepseek: ['deepseek-v4-flash']
  };
  for (const [type, list] of Object.entries(ids)) {
    for (const id of list) {
      const preset = cloudPreset(type, id);
      const defs = sanitizeKwargs(preset.kwargs);
      assert.equal(defs.length, preset.kwargs.length, `${type}/${id}`);
      for (const d of defs) {
        const raw = preset.kwargs.find(k => k.id === d.id);
        assert.equal(d.id, raw.id, 'ids are stable so member choices keep their key');
        if (raw.values.length) assert.ok(d.values.includes(d.default), `${type}/${id} ${d.id} default ${d.default} is one of its values`);
      }
      for (const picked of [{}, { thinking: 'false' }]) {
        const values = resolveKwargValues(defs, picked, false);
        assert.deepEqual(clientKwargs.kwargPayload(defs, clientKwargs.resolveKwargValues(defs, picked, false)), kwargPayload(defs, values), `${type}/${id}`);
        assert.equal(clientKwargs.replayFieldFor(defs, values), replayFieldFor(defs, values));
      }
    }
  }
});

test('a dotted control name builds a nested field and can never reach the prototype', () => {
  const defs = sanitizeKwargs([
    { id: 'a', name: 'reasoning.effort', target: 'body', values: ['low', 'high'], default: 'high' },
    { id: 'b', name: '__proto__.polluted', target: 'body', values: ['x'], default: 'x' },
    { id: 'c', name: 'constructor.prototype.bad', target: 'extra_body', values: ['x'], default: 'x' },
    { id: 'd', name: 'model.override', target: 'body', values: ['x'], default: 'x' }
  ]);
  for (const lib of [{ kwargPayload, resolveKwargValues }, clientKwargs]) {
    const out = lib.kwargPayload(defs, lib.resolveKwargValues(defs, {}, false));
    assert.deepEqual(out, { reasoning: { effort: 'high' } });
    assert.equal({}.polluted, undefined);
    assert.equal({}.bad, undefined);
  }
});

test('the Responses request maps effort, verbosity and extra body fields onto their own objects', () => {
  const body = buildResponsesBody({ internal_name: 'gpt-5.5' }, PROVIDER_TYPES.openai, {
    messages: [{ role: 'user', content: 'x' }],
    kwargs: { reasoning_effort: 'low', verbosity: 'high', chat_template_kwargs: { enable_thinking: true }, extra_body: { service_tier: 'flex' } }
  });
  assert.deepEqual(body.reasoning, { effort: 'low', summary: 'auto' });
  assert.deepEqual(body.text, { verbosity: 'high' });
  assert.equal(body.service_tier, 'flex');
  assert.equal('chat_template_kwargs' in body, false);
  const none = buildResponsesBody({ internal_name: 'gpt-5.5' }, PROVIDER_TYPES.openai, { messages: [{ role: 'user', content: 'x' }], kwargs: { reasoning_effort: 'none' } });
  assert.deepEqual(none.reasoning, { effort: 'none' }, 'no summary is asked for when there is no reasoning');
  assert.equal(none.include, undefined);
});

test('a one-shot call that cannot reach its provider says why instead of throwing', async () => {
  const model = { provider_id: useProvider('openai', 'http://127.0.0.1:9/v1', 'sk-test'), internal_name: 'gpt-test' };
  const r = await oneShotFull(model, [{ role: 'user', content: 'hi' }]);
  assert.equal(r.text, '');
  assert.equal(r.usage, null);
  assert.ok(r.error, 'the failure reason is reported');
});