import { Router } from 'express';
import { z } from 'zod';
import { users, events } from '../db/index.js';
import { requireAdmin, clientIP } from '../middleware/auth.js';

const router = Router();

const updateUserSchema = z.object({
  name:     z.string().trim().min(2).max(100).optional(),
  company:  z.string().trim().max(120).nullable().optional(),
  role:     z.string().trim().max(120).nullable().optional(),
  is_admin: z.boolean().optional(),
});

const listEventsSchema = z.object({
  limit:   z.coerce.number().int().min(1).max(200).optional(),
  offset:  z.coerce.number().int().min(0).optional(),
  type:    z.string().trim().optional(),
  user_id: z.string().trim().optional(),
  q:       z.string().trim().optional(),
});

function userToAdminDTO(u) {
  const trialDaysLeft = (() => {
    if (u.plan !== 'trial' || !u.plan_expires_at) return null;
    const ms = new Date(u.plan_expires_at).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
  })();
  return {
    id:          u.id,
    name:        u.name,
    email:       u.email,
    company:     u.company,
    role:        u.role,
    plan:        u.plan || 'trial',
    planStartedAt:  u.plan_started_at || null,
    planExpiresAt:  u.plan_expires_at || null,
    trialDaysLeft,
    fingerprint: u.fingerprint || null,
    registerIp:  u.register_ip || null,
    is_admin:    !!u.is_admin,
    createdAt:   u.created_at,
    updatedAt:   u.updated_at,
    lastLoginAt: u.last_login_at || null,
  };
}

function context(req) {
  return {
    ip: clientIP(req),
    user_agent: req.get('user-agent') || null,
  };
}

/* ─── GET /admin/stats ────────────────────────────── */
router.get('/stats', requireAdmin, (_req, res) => {
  const all = users.findAll();
  const evStats = events.stats();

  const now = Date.now();
  const last24h = events.list({ limit: 200 }).items
    .filter((e) => now - new Date(e.ts).getTime() < 24 * 3600 * 1000);

  const trialUsers = all.filter((u) => (u.plan || 'enterprise') === 'trial');
  const enterpriseUsers = all.filter((u) => (u.plan || 'enterprise') === 'enterprise');
  const trialExpired = trialUsers.filter((u) => u.plan_expires_at && new Date(u.plan_expires_at).getTime() < now).length;
  const trialActive = trialUsers.length - trialExpired;

  res.json({
    users: {
      total: all.length,
      admins: all.filter((u) => u.is_admin).length,
      activeLast7d: all.filter((u) =>
        u.last_login_at &&
        now - new Date(u.last_login_at).getTime() < 7 * 86400_000
      ).length,
    },
    plans: {
      trial: { total: trialUsers.length, active: trialActive, expired: trialExpired },
      enterprise: { total: enterpriseUsers.length },
    },
    events: evStats,
    recent: {
      logins:       last24h.filter((e) => e.type === 'login').length,
      registers:    last24h.filter((e) => e.type === 'register').length,
      failures:     last24h.filter((e) => e.type === 'login_failed').length,
      logouts:      last24h.filter((e) => e.type === 'logout').length,
    },
  });
});

/* ─── GET /admin/users ───────────────────────────── */
router.get('/users', requireAdmin, (req, res) => {
  const q = (req.query.q || '').toString().toLowerCase();
  const plan = (req.query.plan || '').toString().trim();
  let list = users.findAll();
  if (q) {
    list = list.filter((u) =>
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.company || '').toLowerCase().includes(q)
    );
  }
  if (plan && (plan === 'trial' || plan === 'enterprise')) {
    list = list.filter((u) => (u.plan || 'enterprise') === plan);
  }
  res.json({ total: list.length, items: list.map(userToAdminDTO) });
});

/* ─── GET /admin/users/:id ───────────────────────── */
router.get('/users/:id', requireAdmin, (req, res) => {
  const u = users.findById(req.params.id);
  if (!u) return res.status(404).json({ error: 'user_not_found' });
  const recent = events.list({ limit: 20, user_id: u.id });
  res.json({ user: userToAdminDTO(u), events: recent.items });
});

/* ─── PATCH /admin/users/:id ─────────────────────── */
router.patch('/users/:id', requireAdmin, (req, res) => {
  const parse = updateUserSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      error: 'validation_error',
      issues: parse.error.flatten().fieldErrors,
    });
  }
  const patch = parse.data;
  const target = users.findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'user_not_found' });

  // Salvaguarda: não permite remover o último admin
  if (patch.is_admin === false && target.is_admin) {
    const adminsLeft = users.findAll().filter((u) => u.is_admin && u.id !== target.id).length;
    if (adminsLeft === 0) {
      return res.status(400).json({ error: 'cannot_remove_last_admin' });
    }
  }

  const updated = users.update(req.params.id, patch);
  events.add({
    type: 'admin_update_user',
    user_id: req.user.sub,
    email: req.user.email,
    ...context(req),
    meta: { target_id: target.id, target_email: target.email, fields: Object.keys(patch) },
  });
  res.json({ user: userToAdminDTO(updated) });
});

/* ─── DELETE /admin/users/:id ────────────────────── */
router.delete('/users/:id', requireAdmin, (req, res) => {
  const target = users.findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'user_not_found' });

  // Salvaguarda: não permite remover a si mesmo
  if (target.id === req.user.sub) {
    return res.status(400).json({ error: 'cannot_delete_self' });
  }
  // Salvaguarda: não permite remover o último admin
  if (target.is_admin) {
    const adminsLeft = users.findAll().filter((u) => u.is_admin && u.id !== target.id).length;
    if (adminsLeft === 0) {
      return res.status(400).json({ error: 'cannot_remove_last_admin' });
    }
  }

  users.delete(target.id);
  events.add({
    type: 'admin_delete_user',
    user_id: req.user.sub,
    email: req.user.email,
    ...context(req),
    meta: { target_id: target.id, target_email: target.email },
  });
  res.json({ ok: true });
});

/* ─── POST /admin/users/:id/promote ──────────────── */
router.post('/users/:id/promote', requireAdmin, (req, res) => {
  const target = users.findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'user_not_found' });
  const updated = users.promoteToEnterprise(target.id);
  events.add({
    type: 'plan_upgraded',
    user_id: req.user.sub,
    email: req.user.email,
    ...context(req),
    meta: { target_id: target.id, target_email: target.email, to: 'enterprise', from: target.plan },
  });
  res.json({ user: userToAdminDTO(updated) });
});

/* ─── POST /admin/users/:id/extend-trial ─────────── */
router.post('/users/:id/extend-trial', requireAdmin, (req, res) => {
  const days = Number(req.body?.days) || 7;
  const target = users.findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'user_not_found' });
  const updated = users.extendTrial(target.id, days);
  events.add({
    type: 'trial_extended',
    user_id: req.user.sub,
    email: req.user.email,
    ...context(req),
    meta: { target_id: target.id, target_email: target.email, days },
  });
  res.json({ user: userToAdminDTO(updated) });
});

/* ─── GET /admin/events ──────────────────────────── */
router.get('/events', requireAdmin, (req, res) => {
  const parse = listEventsSchema.safeParse(req.query);
  if (!parse.success) {
    return res.status(400).json({ error: 'invalid_query' });
  }
  const result = events.list({
    limit:  parse.data.limit  ?? 50,
    offset: parse.data.offset ?? 0,
    type:   parse.data.type,
    user_id: parse.data.user_id,
    q:      parse.data.q,
  });
  res.json(result);
});

export default router;
