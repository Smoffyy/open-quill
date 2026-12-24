import { authMiddleware } from '../auth.js';
import { requirePermission } from '../lib/authz/middleware.js';
import { logAudit } from '../lib/audit/audit.js';
import { budgetStatus, resetUsage, giftReset, currentGift, claimGift } from '../lib/members/budget.js';
import { broadcastAll, broadcastToUser } from '../lib/ws/index.js';

const MAX_GIFT_MS = 366 * 24 * 60 * 60 * 1000;
const changed = { type: 'usage_changed' };

export default function registerUsageRoutes(app) {
  const policy = [authMiddleware, requirePermission('admin.policy')];

  app.get('/api/me/budget', authMiddleware, (req, res) => res.json(budgetStatus(req.user)));

  app.post('/api/me/usage-reset', authMiddleware, (req, res) => {
    if (!claimGift(req.user)) return res.status(409).json({ error: 'There is no reset to use. It may have expired.' });
    logAudit(req, 'usage.claim', { type: 'user', id: req.user.id });
    broadcastToUser(req.user.id, changed);
    res.json(budgetStatus(req.user));
  });

  app.get('/api/admin/usage-gift', ...policy, (req, res) => res.json({ gift: currentGift() }));

  app.put('/api/admin/usage-gift', ...policy, (req, res) => {
    const expiresAt = Number(req.body?.expiresAt);
    if (!(expiresAt > Date.now() && expiresAt < Date.now() + MAX_GIFT_MS)) return res.status(400).json({ error: 'Pick a date in the coming year.' });
    const gift = giftReset(expiresAt);
    logAudit(req, 'usage.gift', { meta: { expiresAt } });
    broadcastAll(changed);
    res.json({ gift });
  });

  app.delete('/api/admin/usage-gift', ...policy, (req, res) => {
    giftReset(null);
    logAudit(req, 'usage.gift_end');
    broadcastAll(changed);
    res.json({ gift: null });
  });

  app.post('/api/admin/usage-reset', ...policy, (req, res) => {
    resetUsage();
    logAudit(req, 'usage.reset');
    broadcastAll(changed);
    res.json({ ok: true });
  });
}