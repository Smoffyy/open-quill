import { authMiddleware } from '../auth.js';
import { requirePermission } from '../lib/authz/middleware.js';
import { publicHealth, systemHealth } from '../lib/core/health.js';
import { turnCount } from '../lib/ws/live.js';

function sendHealth(req, res) {
  const body = publicHealth();
  res.setHeader('Cache-Control', 'no-store');
  res.status(body.status === 'ok' ? 200 : 503).json(body);
}

export default function registerHealthRoutes(app) {
  app.get('/health', sendHealth);
  app.get('/api/health', sendHealth);

  app.get('/api/admin/health', authMiddleware, requirePermission('admin.panel'), async (req, res) => {
    res.json(await systemHealth({ fresh: req.query.fresh === '1', activeTurns: turnCount() }));
  });
}