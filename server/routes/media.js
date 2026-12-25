import path from 'path';
import multer from 'multer';
import { getSetting } from '../db.js';
import { authMiddleware } from '../auth.js';
import { requirePermission, requireAnyPermission } from '../lib/authz/middleware.js';
import { can } from '../lib/authz/effective.js';
import * as referenceFiles from '../lib/files/referencefiles.js';
import { diskStore, ensureSidecars, uploadPreview, recordUploads, uploadHeaders } from '../lib/files/uploads.js';
import { holdUploads, heldUpload, heldPreview, dropHeld } from '../lib/files/held.js';
import { canReadUpload } from '../lib/authz/acl.js';
import { roleLimit } from '../lib/catalog/models.js';
import { hostAddress } from '../lib/core/localhost.js';
import { voiceCalls } from '../lib/members/pace.js';
import { secretFor } from '../lib/core/secretorigin.js';
import { seesDetails } from '../lib/core/failures.js';

const upload = multer({ storage: diskStore, defParamCharset: 'utf8', limits: { fileSize: 8 * 1024 * 1024 } });
const membankUpload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: 25 * 1024 * 1024 } });
const voiceUpload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: 25 * 1024 * 1024 } });
const voiceUrl = (base, p) => hostAddress(base).trim().replace(/\/+$/, '') + p;

const TRANSCRIPTION_FAILED = 'Transcription failed. Try again, or contact your administrator.';

export default function registerMediaRoutes(app) {
  app.post('/api/admin/upload', authMiddleware, requirePermission('admin.panel'), (req, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large (max 8 MB).' : 'Upload failed.' });
      if (!req.file) return res.status(400).json({ error: 'No file received.' });
      recordUploads([req.file], req.user.id, true);
      res.json({ url: `/uploads/${req.file.filename}` });
    });
  });

  const memoryStore = multer.memoryStorage();
  const uploaders = new Map();
  const receive = (storage, req, res, done) => {
    const mb = Math.max(1, roleLimit('upload_limit_mb', can(req.user, 'admin.panel'), 8) || 8);
    const key = (storage === diskStore ? 'disk:' : 'memory:') + mb;
    let mw = uploaders.get(key);
    if (!mw) {
      mw = multer({ storage, defParamCharset: 'utf8', limits: { fileSize: mb * 1024 * 1024 } }).array('files', 10);
      if (uploaders.size > 16) uploaders.clear();
      uploaders.set(key, mw);
    }
    mw(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `That file is too large (max ${mb} MB).` : 'Upload failed.' });
      done(req.files || []);
    });
  };

  app.post('/api/upload', authMiddleware, requirePermission('uploads.create'), (req, res) => {
    receive(diskStore, req, res, async (received) => {
      recordUploads(received, req.user.id);
      const files = received.map(f => ({ url: `/uploads/${f.filename}`, name: f.originalname, type: f.mimetype, size: f.size }));
      await ensureSidecars(files);
      res.json({ files });
    });
  });

  app.post('/api/held', authMiddleware, requirePermission('uploads.create'), requirePermission('chats.incognito'), (req, res) => {
    receive(memoryStore, req, res, async (received) => res.json({ files: await holdUploads(received, req.user.id) }));
  });

  app.get('/api/held/:id', authMiddleware, (req, res) => {
    const file = heldUpload('/api/held/' + req.params.id);
    if (file?.userId !== req.user.id) return res.status(404).json({ error: 'not found' });
    uploadHeaders(req, res, () => res.type(path.extname(req.params.id) || 'bin').send(file.buffer));
  });

  app.delete('/api/held', authMiddleware, (req, res) => {
    dropHeld(req.user.id, req.body?.urls);
    res.json({ ok: true });
  });

  app.get('/api/uploads/:file/text', authMiddleware, async (req, res) => {
    const file = String(req.params.file || '');
    const held = heldUpload('/api/held/' + file);
    if (held?.userId === req.user.id) return res.json(heldPreview(held));
    if (!canReadUpload(req.user, file)) return res.status(404).json({ error: 'not found' });
    const a = { url: '/uploads/' + file, name: file };
    await ensureSidecars([a]);
    const r = uploadPreview(a);
    if (!r) return res.status(404).json({ error: 'not found' });
    res.json(r);
  });

  app.post('/api/voice/transcribe', authMiddleware, requireAnyPermission('voice.dictation', 'voice.call'), voiceCalls, voiceUpload.single('audio'), async (req, res) => {
    if (getSetting('voice_mic_enabled', '0') !== '1' && getSetting('voice_call_enabled', '0') !== '1') return res.status(403).json({ error: 'Voice features are disabled.' });
    if (getSetting('voice_stt_engine', 'browser') !== 'server') return res.status(400).json({ error: 'Server transcription is not enabled.' });
    const base = getSetting('voice_stt_url', '');
    if (!base) return res.status(400).json({ error: 'No transcription endpoint configured.' });
    if (!req.file || !req.file.buffer || !req.file.buffer.length) return res.status(400).json({ error: 'No audio received.' });
    try {
      const fd = new FormData();
      fd.append('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'audio/webm' }), req.file.originalname || 'audio.webm');
      fd.append('model', getSetting('voice_stt_model', 'whisper-1'));
      fd.append('response_format', 'json');
      const key = secretFor(getSetting('voice_stt_key', ''), base);
      const r = await fetch(voiceUrl(base, '/audio/transcriptions'), { method: 'POST', headers: key ? { Authorization: 'Bearer ' + key } : {}, body: fd });
      if (!r.ok) {
        const detail = `Transcription failed (${r.status}). ${(await r.text().catch(() => '')).slice(0, 200)}`.trim();
        console.error('[voice]', detail);
        return res.status(502).json({ error: seesDetails(req.user) ? detail : TRANSCRIPTION_FAILED });
      }
      const d = await r.json().catch(() => ({}));
      res.json({ text: String(d.text || '').trim() });
    } catch { res.status(502).json({ error: 'Could not reach the transcription endpoint.' }); }
  });

  app.post('/api/voice/speak', authMiddleware, requirePermission('voice.call'), voiceCalls, async (req, res) => {
    if (getSetting('voice_call_enabled', '0') !== '1') return res.status(403).json({ error: 'Voice calls are disabled.' });
    if (getSetting('voice_tts_engine', 'browser') !== 'server') return res.status(400).json({ error: 'Server speech is not enabled.' });
    const base = getSetting('voice_tts_url', '');
    if (!base) return res.status(400).json({ error: 'No speech endpoint configured.' });
    const text = String((req.body || {}).text || '').trim().slice(0, 4000);
    if (!text) return res.status(400).json({ error: 'Nothing to speak.' });
    try {
      const key = secretFor(getSetting('voice_tts_key', ''), base);
      const speed = Number(getSetting('voice_tts_speed', 1)) || 1;
      const r = await fetch(voiceUrl(base, '/audio/speech'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ model: getSetting('voice_tts_model', 'tts-1'), voice: getSetting('voice_tts_voice', 'alloy') || 'alloy', input: text, speed, response_format: 'mp3' })
      });
      if (!r.ok) return res.status(502).json({ error: 'Speech synthesis failed (' + r.status + ').' });
      const buf = Buffer.from(await r.arrayBuffer());
      res.set('Content-Type', r.headers.get('content-type') || 'audio/mpeg');
      res.set('Cache-Control', 'no-store');
      res.send(buf);
    } catch { res.status(502).json({ error: 'Could not reach the speech endpoint.' }); }
  });

  app.get('/api/admin/membank', authMiddleware, requirePermission('admin.tools'), async (req, res) => {
    try { await referenceFiles.ensureIndexedAll(); } catch {}
    res.json({ files: referenceFiles.list(), enabled: getSetting('membank_enabled', '0') === '1' });
  });
  app.post('/api/admin/membank', authMiddleware, requirePermission('admin.tools'), membankUpload.array('files', 20), async (req, res) => {
    let saved = 0;
    for (const f of (req.files || [])) { try { await referenceFiles.saveUpload(f.originalname, f.buffer); saved++; } catch {} }
    res.json({ files: referenceFiles.list(), saved });
  });
  app.delete('/api/admin/membank/:name', authMiddleware, requirePermission('admin.tools'), (req, res) => {
    referenceFiles.remove(req.params.name);
    res.json({ files: referenceFiles.list() });
  });
  app.patch('/api/admin/membank/:name', authMiddleware, requirePermission('admin.tools'), (req, res) => {
    if ('folder' in req.body && !('name' in req.body)) {
      referenceFiles.setFileMeta(req.params.name, { folder: req.body.folder });
      return res.json({ files: referenceFiles.list() });
    }
    const r = referenceFiles.rename(req.params.name, req.body.name);
    if (!r.ok) return res.status(400).json({ error: r.error });
    if ('folder' in req.body) referenceFiles.setFileMeta(req.body.name, { folder: req.body.folder });
    res.json({ files: referenceFiles.list() });
  });
  app.put('/api/admin/membank/order', authMiddleware, requirePermission('admin.tools'), (req, res) => {
    const r = referenceFiles.reorder(req.body.items);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ files: r.files });
  });
}