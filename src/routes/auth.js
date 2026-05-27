import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { users, events } from '../db/index.js';
import { requireAuth, signToken, clientIP } from '../middleware/auth.js';

const router = Router();

const registerSchema = z.object({
  name:     z.string().trim().min(2, 'nome muito curto').max(100),
  email:    z.string().trim().toLowerCase().email('e-mail inválido'),
  password: z.string().min(8, 'senha precisa ter pelo menos 8 caracteres').max(120),
  company:  z.string().trim().max(120).optional().nullable(),
  role:     z.string().trim().max(120).optional().nullable(),
  // Device fingerprint enviado pelo Electron (anti-burla de trial)
  fingerprint: z.string().trim().max(120).optional(),
});

// Computa status do trial baseado em plan_expires_at
function computePlanStatus(user) {
  const plan = user.plan || 'trial';
  if (plan === 'enterprise') return { plan, status: 'active', daysLeft: null };
  if (!user.plan_expires_at) return { plan, status: 'active', daysLeft: null };
  const msLeft = new Date(user.plan_expires_at).getTime() - Date.now();
  const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  return {
    plan,
    status: msLeft > 0 ? 'active' : 'expired',
    daysLeft,
    expiresAt: user.plan_expires_at,
  };
}

const loginSchema = z.object({
  email:    z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const updateSchema = z.object({
  name:    z.string().trim().min(2).max(100).optional(),
  company: z.string().trim().max(120).nullable().optional(),
  role:    z.string().trim().max(120).nullable().optional(),
});

function userToDTO(u) {
  const planInfo = computePlanStatus(u);
  return {
    id:           u.id,
    name:         u.name,
    email:        u.email,
    company:      u.company,
    role:         u.role,
    plan:         planInfo.plan,
    planStatus:   planInfo.status,      // 'active' | 'expired'
    trialDaysLeft: planInfo.daysLeft,
    planExpiresAt: planInfo.expiresAt || null,
    is_admin:     !!u.is_admin,
    createdAt:    u.created_at,
    lastLoginAt:  u.last_login_at || null,
  };
}

function context(req) {
  return {
    ip: clientIP(req),
    user_agent: req.get('user-agent') || null,
  };
}

// ─── POST /auth/register ─────────────────────────────
router.post('/register', async (req, res) => {
  const parse = registerSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      error: 'validation_error',
      issues: parse.error.flatten().fieldErrors,
    });
  }
  const { name, email, password, company, role, fingerprint } = parse.data;

  if (users.findByEmail(email)) {
    events.add({
      type: 'register_failed',
      email,
      ...context(req),
      meta: { reason: 'email_already_in_use' },
    });
    return res.status(409).json({ error: 'email_already_in_use' });
  }

  const password_hash = await bcrypt.hash(password, 10);
  // Primeiro usuário do sistema vira admin automaticamente E entra como enterprise
  const isFirst = !users.hasAny();
  // Todos os novos usuários começam como TRIAL (7 dias). Admin pode promover depois.
  const finalPlan = isFirst ? 'enterprise' : 'trial';
  const planStartedAt = new Date().toISOString();
  const planExpiresAt = finalPlan === 'trial'
    ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    : null;

  const user = users.create({
    name, email, password_hash, company, role,
    is_admin: isFirst,
    plan: finalPlan,
    plan_started_at: planStartedAt,
    plan_expires_at: planExpiresAt,
    fingerprint: fingerprint || null,
    register_ip: clientIP(req),
  });

  events.add({
    type: 'register',
    user_id: user.id,
    email: user.email,
    ...context(req),
    meta: {
      plan: finalPlan,
      fingerprint: fingerprint || null,
      ...(isFirst ? { promoted_to_admin: true } : {}),
    },
  });

  const token = signToken(user);
  users.setLastLogin(user.id);
  res.status(201).json({ token, user: userToDTO(user) });
});

// ─── POST /auth/login ────────────────────────────────
router.post('/login', async (req, res) => {
  const parse = loginSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      error: 'validation_error',
      issues: parse.error.flatten().fieldErrors,
    });
  }
  const { email, password } = parse.data;

  const user = users.findByEmail(email);
  if (!user) {
    events.add({
      type: 'login_failed',
      email,
      ...context(req),
      meta: { reason: 'user_not_found' },
    });
    return res.status(401).json({ error: 'invalid_credentials' });
  }

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    events.add({
      type: 'login_failed',
      user_id: user.id,
      email: user.email,
      ...context(req),
      meta: { reason: 'wrong_password' },
    });
    return res.status(401).json({ error: 'invalid_credentials' });
  }

  users.setLastLogin(user.id);
  events.add({
    type: 'login',
    user_id: user.id,
    email: user.email,
    ...context(req),
    meta: { plan: user.plan || 'enterprise' },
  });

  const token = signToken(user);
  res.json({ token, user: userToDTO(user) });
});

// ─── POST /auth/logout ───────────────────────────────
router.post('/logout', requireAuth, (req, res) => {
  events.add({
    type: 'logout',
    user_id: req.user.sub,
    email: req.user.email,
    ...context(req),
  });
  res.json({ ok: true });
});

// ─── GET /auth/me ────────────────────────────────────
router.get('/me', requireAuth, (req, res) => {
  const user = users.findById(req.user.sub);
  if (!user) return res.status(404).json({ error: 'user_not_found' });
  res.json({ user: userToDTO(user) });
});

// ─── PATCH /auth/me ──────────────────────────────────
router.patch('/me', requireAuth, (req, res) => {
  const parse = updateSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      error: 'validation_error',
      issues: parse.error.flatten().fieldErrors,
    });
  }
  const patch = parse.data;
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: 'no_fields_to_update' });
  }
  const user = users.update(req.user.sub, patch);
  if (!user) return res.status(404).json({ error: 'user_not_found' });
  events.add({
    type: 'profile_update',
    user_id: user.id,
    email: user.email,
    ...context(req),
    meta: { fields: Object.keys(patch) },
  });
  res.json({ user: userToDTO(user) });
});

export default router;
