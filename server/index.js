import './lib/core/dataroot.js';
import express from 'express';
import http from 'http';
import { Worker } from 'worker_threads';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getSetting, closeDb } from './db.js';
import { parseCookies, sessionFromRequest, pruneSessions } from './auth.js';
import { setCustomPresets } from './lib/catalog/pricing.js';
import * as mcp from './lib/mcp/index.js';
import { pruneAudit } from './lib/audit/audit.js';
import { pruneToolStats } from './lib/audit/toolstats.js';
import { startTaskScheduler } from './lib/tasks/taskrunner.js';
import { startLdapSync } from './lib/identity/ldap.js';
import { UPLOADS, uploadHeaders, isPublicUpload } from './lib/files/uploads.js';
import { initWs } from './lib/ws/index.js';
import registerHealthRoutes from './routes/health.js';
import registerAuthRoutes from './routes/auth.js';
import registerChatRoutes from './routes/chats/index.js';
import registerProjectRoutes from './routes/projects.js';
import registerArtifactRoutes from './routes/artifacts.js';
import registerTaskRoutes from './routes/tasks.js';
import registerSkillRoutes from './routes/skills.js';
import registerUserMcpRoutes from './routes/mcp.js';
import registerModelRoutes from './routes/models.js';
import registerPlaygroundRoutes from './routes/playground.js';
import registerSettingsRoutes from './routes/settings.js';
import registerUsageRoutes from './routes/usage.js';
import registerAdminRoutes from './routes/admin.js';
import registerMediaRoutes from './routes/media.js';
import registerMiscRoutes from './routes/misc.js';
import registerThemeRoutes from './routes/theme.js';
import registerChangeRoutes from './routes/changes.js';
import registerEvalRoutes from './routes/evals.js';
import registerQualityRoutes from './routes/quality.js';
import registerPeopleRoutes from './routes/people.js';
import registerIdentityRoutes from './routes/identity.js';
import registerSsoRoutes from './routes/sso.js';
import registerScimRoutes from './routes/scim.js';
import registerGroupRoutes from './routes/groups.js';
import registerSharingRoutes from './routes/sharing.js';
import { gateOf } from './lib/authz/effective.js';
import { announceSetup } from './lib/identity/signup.js';
import { settleInterrupted } from './lib/evals/regression.js';
import { localOnlyMiddleware } from './lib/net/localonly.js';
import { installEgressGuard } from './lib/net/egress.js';
import { sameOriginGuard, isHttps } from './lib/net/origin.js';
import { canReadUpload } from './lib/authz/acl.js';
import { migratePromptBlocks } from './lib/prompt/systemprompt.js';
import { ensureInitialRelease } from './lib/releases/releases.js';
import { configureHealth } from './lib/core/health.js';
import { errorHandler, notFound } from './lib/core/httperrors.js';
import { startBackups } from './lib/backups/schedule.js';
import { commandPolicy } from './lib/authz/commands.js';
import { prepareWorkspaces, watchBoxes, isolatedCommands } from './sandbox.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '127.0.0.1';
const DAY_MS = 24 * 60 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 5000;
const PERMISSIONS = 'camera=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), browsing-topics=(), microphone=(self)';

const ROUTES = [
  registerHealthRoutes, registerAuthRoutes, registerChatRoutes, registerProjectRoutes, registerArtifactRoutes, registerTaskRoutes,
  registerSkillRoutes, registerUserMcpRoutes, registerModelRoutes, registerPlaygroundRoutes, registerSettingsRoutes, registerUsageRoutes,
  registerAdminRoutes, registerMediaRoutes, registerThemeRoutes, registerChangeRoutes, registerEvalRoutes,
  registerQualityRoutes, registerPeopleRoutes, registerIdentityRoutes, registerSsoRoutes, registerGroupRoutes,
  registerSharingRoutes, registerMiscRoutes
];

prepareWorkspaces();
installEgressGuard();
migratePromptBlocks();
ensureInitialRelease();

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', PERMISSIONS);
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, noimageindex');
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
}

function uploadAuth(req, res, next) {
  if (isPublicUpload(req.path)) return next();
  const r = sessionFromRequest(req);
  if (r && !gateOf(r.user, r.session) && canReadUpload(r.user, req.path)) return next();
  notFound(req, res);
}

const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(sameOriginGuard);
registerScimRoutes(app);
app.use(express.json({ limit: '2mb' }));
app.use((req, _res, next) => { if (req.body === undefined) req.body = {}; next(); });
app.use(parseCookies);
app.use('/uploads', uploadHeaders, uploadAuth, express.static(UPLOADS, { index: false, dotfiles: 'deny' }));

for (const register of ROUTES) register(app);

app.use('/api', notFound);
app.use('/uploads', notFound);

const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(localOnlyMiddleware);
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use(errorHandler);

try { setCustomPresets(getSetting('custom_presets', [])); } catch (e) { console.error('[presets] could not load custom presets', e.message); }

const server = http.createServer(app);
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`[server] ${HOST}:${PORT} is already in use. Stop the other process or set PORT in .env.`);
  else console.error('[server] could not start:', err.message);
  finish(1);
});
const wss = initWs(server);
configureHealth({ clientDist, websocket: wss });

process.on('unhandledRejection', (reason) => { console.error('[unhandledRejection]', reason); });
process.on('uncaughtException', (err) => { console.error('[uncaughtException]', err); });

let stopping = false;

function finish(code) {
  try { mcp.shutdown(); } catch (e) { console.error('[shutdown] MCP servers did not stop cleanly', e.message); }
  closeDb();
  process.exit(code);
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal} received, shutting down`);
  setTimeout(() => finish(0), SHUTDOWN_GRACE_MS).unref();
  for (const ws of wss.clients) ws.close(1001, 'Server restarting');
  server.close(() => finish(0));
  server.closeIdleConnections();
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => shutdown(signal));

function warmHostEnv() {
  let worker;
  try { worker = new Worker(new URL('./sandbox/hostenv.worker.js', import.meta.url)); } catch { return; }
  worker.once('message', (env) => {
    import('./sandbox.js').then(s => { try { s.primeHostEnv(env); } catch {} }).catch(() => {});
    worker.terminate().catch(() => {});
  });
  worker.once('error', () => {});
  worker.unref();
}

function startBackgroundWork() {
  const pruneOld = () => { pruneAudit(); pruneToolStats(); pruneSessions(); };
  pruneOld();
  setInterval(pruneOld, DAY_MS).unref();
  if (isolatedCommands) watchBoxes();
  else warmHostEnv();
  startTaskScheduler();
  mcp.startHealthChecks();
  startBackups();
  startLdapSync();
  settleInterrupted();
}

server.listen(PORT, HOST, () => {
  console.log(`open-quill running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  announceSetup();
  if (commandPolicy() === 'trusted') console.warn('[code] CODE_COMMANDS=trusted lets the people an owner chose run commands on this machine, with access to all of its data.');
  startBackgroundWork();
});