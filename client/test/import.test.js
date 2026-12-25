import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipBuffer } from '../../server/sandbox/zip.js';
import { fromChatGpt } from '../src/lib/transfer/chatgpt.js';
import { fromClaude } from '../src/lib/transfer/claude.js';
import { importFiles, readBundle } from '../src/lib/transfer/importer.js';
import { readZip } from '../src/lib/transfer/zip.js';
import { fence } from '../src/lib/transfer/text.js';

const T = 1700000000;

function chatGpt(nodes, extra = {}) {
  const mapping = {};
  for (const [id, parent, message] of nodes) {
    mapping[id] = { id, parent, children: [], message: message || null };
    if (mapping[parent]) mapping[parent].children.push(id);
  }
  return { conversation_id: 'conv-1', title: 'A chat', create_time: T, update_time: T + 500, current_node: nodes.at(-1)[0], mapping, ...extra };
}

const said = (role, text, at, extra = {}) => ({
  author: { role }, create_time: T + at, content: { content_type: 'text', parts: [text] }, recipient: 'all', metadata: {}, ...extra
});

const pathOf = (chat) => {
  const byId = new Map(chat.messages.map(m => [m.id, m]));
  const out = [];
  for (let m = byId.get(chat.active_leaf); m; m = byId.get(m.parent_id)) out.unshift(m.content);
  return out;
};

test('a ChatGPT turn of several nodes becomes one reply with its thinking and code', () => {
  const chat = fromChatGpt(chatGpt([
    ['root', null],
    ['sys', 'root', said('system', 'hidden rules', 0)],
    ['ctx', 'sys', said('user', 'my profile', 0, { content: { content_type: 'user_editable_context', user_profile: 'x' } })],
    ['q', 'ctx', said('user', 'Plot it', 1)],
    ['th', 'q', said('assistant', '', 2, { content: { content_type: 'thoughts', thoughts: [{ summary: 'Plan', content: 'Use a chart.' }] } })],
    ['code', 'th', said('assistant', '', 3, { recipient: 'python', content: { content_type: 'code', text: 'print(1)' } })],
    ['out', 'code', said('tool', 'stdout noise', 4)],
    ['web', 'out', said('assistant', 'search("x")', 5, { recipient: 'web.run' })],
    ['a', 'web', said('assistant', 'Done.', 6, { metadata: { model_slug: 'gpt-5' } })]
  ]));
  assert.equal(chat.key, 'chatgpt:conv-1');
  assert.equal(chat.messages.length, 2);
  const [question, reply] = chat.messages;
  assert.equal(question.content, 'Plot it');
  assert.equal(question.created_at, (T + 1) * 1000);
  assert.equal(reply.content, '```python\nprint(1)\n```\n\nDone.');
  assert.equal(reply.reasoning, '**Plan**\n\nUse a chart.');
  assert.equal(reply.model_name, 'gpt-5');
  assert.equal(chat.active_leaf, reply.id);
});

test('edited questions and regenerated replies stay as branches', () => {
  const chat = fromChatGpt(chatGpt([
    ['q1', null, said('user', 'first', 1)],
    ['a1', 'q1', said('assistant', 'one', 2)],
    ['a2', 'q1', said('assistant', 'two', 3)],
    ['q2', 'a1', said('user', 'follow', 4)],
    ['q3', 'a1', said('user', 'follow, edited', 5)],
    ['a3', 'q3', said('assistant', 'three', 6)]
  ], { current_node: 'a3' }));
  assert.equal(chat.messages.length, 6, 'a reply with two follow-ups is stored once');
  assert.deepEqual(pathOf(chat), ['first', 'one', 'follow, edited', 'three']);
  const parents = new Set();
  for (const m of chat.messages) {
    assert.ok(m.parent_id === null || parents.has(m.parent_id), 'a parent always comes before its children');
    parents.add(m.id);
  }
});

test('a current node that is not a leaf leads to the end of its branch', () => {
  const chat = fromChatGpt(chatGpt([
    ['q', null, said('user', 'hi', 1)],
    ['a', 'q', said('assistant', 'hello', 2)]
  ], { current_node: 'q' }));
  assert.deepEqual(pathOf(chat), ['hi', 'hello']);
});

test('ChatGPT citation markers become links or disappear', () => {
  const cite = '\ue200cite\ue202turn0search1\ue201';
  const text = `Water boils ${cite}. See \ue200entity\ue202["city","Paris","France"]\ue201 and \ue200url\ue202Docs\ue202https://example.com/a\ue201.【12†source】`;
  const chat = fromChatGpt(chatGpt([
    ['a', null, said('assistant', text, 1, { metadata: { content_references: [{ matched_text: cite, alt: '([Source](https://example.com))' }, { matched_text: 'Water', alt: 'never' }] } })]
  ]));
  assert.equal(chat.messages[0].content, 'Water boils ([Source](https://example.com)). See Paris and [Docs](https://example.com/a).');
});

test('an empty ChatGPT conversation is left out', () => {
  assert.equal(fromChatGpt(chatGpt([['root', null]])), null);
});

const claudeMessage = (uuid, sender, extra) => ({ uuid, sender, created_at: '2025-03-01T10:00:00Z', content: [], attachments: [], files: [], ...extra });

test('a Claude conversation keeps thinking, artifacts and pasted files', () => {
  const chat = fromClaude({
    uuid: 'c1', name: 'Notes', updated_at: '2025-03-02T10:00:00Z',
    chat_messages: [
      claudeMessage('m1', 'human', { content: [{ type: 'text', text: 'Read this' }], attachments: [{ file_name: 'report.pdf', extracted_content: 'Body' }, { file_name: '', extracted_content: 'Pasted' }], files: [{ file_name: 'photo.png' }, { file_name: 'report.pdf' }] }),
      claudeMessage('m2', 'assistant', { content: [
        { type: 'thinking', thinking: 'Hmm.' },
        { type: 'text', text: 'Here:' },
        { type: 'tool_use', name: 'artifacts', input: { title: 'Page', type: 'text/html', content: '<p>hi</p>' } },
        { type: 'tool_result', name: 'artifacts', content: 'OK' }
      ] })
    ]
  });
  assert.equal(chat.key, 'claude:c1');
  assert.deepEqual(chat.messages[0].files.map(f => [f.name, f.text]), [['report.pdf.txt', 'Body'], ['pasted.txt', 'Pasted'], ['photo.png', undefined]]);
  assert.equal(chat.messages[1].reasoning, 'Hmm.');
  assert.equal(chat.messages[1].content, 'Here:\n\n**Page**\n\n```html\n<p>hi</p>\n```');
  assert.equal(chat.updated_at, Date.parse('2025-03-02T10:00:00Z'));
});

test('Claude branches follow the parent ids, and tool-only turns are skipped over', () => {
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  const chat = fromClaude({
    uuid: 'c2', current_leaf_message_uuid: 'b',
    chat_messages: [
      claudeMessage('q', 'human', { ...text('ask'), parent_message_uuid: '00000000-0000-4000-8000-000000000000' }),
      claudeMessage('a', 'assistant', { ...text('one'), parent_message_uuid: 'q' }),
      claudeMessage('t', 'human', { content: [{ type: 'tool_result', content: 'x' }], parent_message_uuid: 'q' }),
      claudeMessage('b', 'assistant', { ...text('two'), parent_message_uuid: 't' }),
      claudeMessage('z', 'assistant', { ...text('three'), parent_message_uuid: 'q' })
    ]
  });
  assert.deepEqual(pathOf(chat), ['ask', 'two']);
});

test('a fence is always longer than the backticks inside it', () => {
  assert.equal(fence('a\n```js\nb\n```', 'markdown'), '````markdown\na\n```js\nb\n```\n````');
});

test('the ZIP reader opens stored and compressed entries', async () => {
  const big = 'x'.repeat(5000);
  const zip = zipBuffer([{ name: 'a/small.txt', data: Buffer.from('hi') }, { name: 'big.txt', data: Buffer.from(big) }]);
  const entries = await readZip(new Blob([zip]));
  assert.deepEqual(entries.map(e => e.name), ['a/small.txt', 'big.txt']);
  assert.equal(await (await entries[0].open()).text(), 'hi');
  assert.equal(await (await entries[1].open()).text(), big);
});

test('a file that is not a chat export is refused', async () => {
  assert.throws(() => readBundle([{ hello: 1 }]), e => e.reason === 'format');
  assert.throws(() => readBundle(null), e => e.reason === 'format');
  const api = { get: async () => ({ keys: [] }) };
  const run = (body, name) => importFiles([new File([body], name)], { api, onProgress() {} });
  await assert.rejects(run('<html>', 'chat.html'), e => e.reason === 'format');
  await assert.rejects(run(zipBuffer([{ name: 'readme.txt', data: Buffer.from('x') }]), 'other.zip'), e => e.reason === 'format');
  await assert.rejects(run(Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(40)]), 'broken.zip'), e => e.reason === 'zip');
});

function fakeApi({ keys = [], tooLarge = () => false, refuse = () => false } = {}) {
  const sent = [];
  const uploads = [];
  return {
    sent, uploads,
    get: async () => ({ keys }),
    uploadFiles: async (files) => {
      if (files.some(refuse)) throw Object.assign(new Error('no'), { status: 400 });
      return { files: files.map(f => { uploads.push(f); return { url: '/uploads/' + uploads.length, name: f.name, type: f.type, size: f.size }; }) };
    },
    uploadTo: async (_url, file) => {
      const body = JSON.parse(await file.text());
      if (tooLarge(body)) throw Object.assign(new Error('big'), { status: 413 });
      sent.push(body);
      return { imported: body.chats.length, skipped: 0 };
    }
  };
}

const image = (id, name) => said('user', '', 1, {
  content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: id }, 'What is this?'] },
  metadata: name ? { attachments: [{ id: id.split('://')[1], name, mime_type: 'image/png' }] } : {}
});

test('a split ChatGPT ZIP brings its pictures, notes the missing ones and skips known chats', async () => {
  const one = chatGpt([['q', null, image('file-service://file-AAA', 'cat.png')], ['q2', 'q', image('sediment://file_000bbb')], ['q3', 'q2', image('file-service://file-GONE', 'lost.png')]]);
  const two = { ...chatGpt([['q', null, said('user', 'old', 1)]]), conversation_id: 'conv-2' };
  const zip = zipBuffer([
    { name: 'conversations-000.json', data: Buffer.from(JSON.stringify([one])) },
    { name: 'conversations-001.json', data: Buffer.from(JSON.stringify([two])) },
    { name: 'file-AAA-cat.png', data: Buffer.from('cat') },
    { name: 'user-1/file_000bbb-picture.webp', data: Buffer.from('pic') }
  ]);
  const api = fakeApi({ keys: ['chatgpt:conv-2'] });
  const progress = [];
  const total = await importFiles([new File([zip], 'export.zip')], { api, onProgress: p => progress.push(p) });
  assert.deepEqual(total, { imported: 1, skipped: 1, failed: 0 });
  assert.deepEqual(api.uploads.map(f => [f.name, f.type]), [['cat.png', 'image/png'], ['picture.webp', 'image/webp']]);
  const [first, second, third] = api.sent[0].chats[0].messages;
  assert.equal(first.attachments[0].name, 'cat.png');
  assert.equal(first.content, 'What is this?');
  assert.ok(!('files' in first));
  assert.equal(second.attachments[0].type, 'image/webp');
  assert.equal(third.content, '*(attachment: lost.png)*\n\nWhat is this?');
  assert.deepEqual(third.attachments, []);
  assert.deepEqual(progress, [1]);
});

test('one refused file does not cost the others, and a chat that is too large is counted', async () => {
  const chat = chatGpt([['q', null, image('file-service://file-AAA', 'ok.png')], ['q2', 'q', image('file-service://file-BBB', 'huge.png')]]);
  const zip = zipBuffer([
    { name: 'conversations.json', data: Buffer.from(JSON.stringify([chat])) },
    { name: 'file-AAA-ok.png', data: Buffer.from('a') },
    { name: 'file-BBB-huge.png', data: Buffer.from('b') }
  ]);
  const picky = fakeApi({ refuse: f => f.name === 'huge.png' });
  await importFiles([new File([zip], 'a.zip')], { api: picky, onProgress() {} });
  const [first, second] = picky.sent[0].chats[0].messages;
  assert.equal(first.attachments.length, 1);
  assert.match(second.content, /huge\.png/);

  const strict = fakeApi({ tooLarge: () => true });
  assert.deepEqual(await importFiles([new File([zip], 'a.zip')], { api: strict, onProgress() {} }), { imported: 0, skipped: 0, failed: 1 });
});

test('an Open Quill export sends the profile first and swaps in the uploaded files', async () => {
  const bundle = {
    type: 'open-quill-chats-export', version: 3, folders: ['Work'], projects: [{ name: 'Trip' }], profile: { styles: [] },
    chats: [{ key: 'k1', title: 'With file', messages: [{ id: 'x', parent_id: null, role: 'user', content: 'see', attachments: [{ name: 'a.txt', type: 'text/plain', file: 'u1.txt' }] }] }]
  };
  const zip = zipBuffer([{ name: 'chats.json', data: Buffer.from(JSON.stringify(bundle)) }, { name: 'files/u1.txt', data: Buffer.from('body') }]);
  const api = fakeApi();
  await importFiles([new File([zip], 'oq.zip')], { api, onProgress() {} });
  assert.deepEqual(api.sent[0], { folders: ['Work'], projects: [{ name: 'Trip' }], profile: { styles: [] }, chats: [] });
  assert.equal(api.sent[1].chats[0].messages[0].attachments[0].url, '/uploads/1');

  const old = fakeApi();
  await importFiles([new File([JSON.stringify({ version: 2, chats: [{ title: 'Old', messages: [{ role: 'user', content: 'hi' }] }] })], 'old.json')], { api: old, onProgress() {} });
  assert.equal(old.sent[0].chats[0].title, 'Old');
});

test('large exports are sent in several requests', async () => {
  const chats = Array.from({ length: 5 }, (_, i) => ({ title: 'c' + i, messages: [{ role: 'user', content: 'x'.repeat(1.5 * 1024 * 1024) }] }));
  const api = fakeApi();
  const total = await importFiles([new File([JSON.stringify({ chats })], 'big.json')], { api, onProgress() {} });
  assert.equal(total.imported, 5);
  assert.deepEqual(api.sent.map(b => b.chats.length), [2, 2, 1]);
});