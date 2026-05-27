import {
  existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Store em JSON. Simples, sem dependências nativas, ideal para
 * single-tenant (Electron / hospedagem leve).
 *
 * Schema:
 *   {
 *     users:  [{ id, name, email, password_hash, company, role,
 *                 is_admin, created_at, updated_at, last_login_at }],
 *     events: [{ id, type, user_id, email, ts, ip, user_agent, meta }]
 *   }
 */

let state = { users: [], events: [] };
let dbPath;

const MAX_EVENTS = 5000; // limita o tamanho do log (corta os mais antigos)

function load() {
  if (!existsSync(dbPath)) {
    state = { users: [], events: [] };
    persist();
    return;
  }
  try {
    const raw = readFileSync(dbPath, 'utf8');
    state = JSON.parse(raw || '{}');
    state.users  ||= [];
    state.events ||= [];
    // Migração: garante que pelo menos um usuário seja admin
    if (state.users.length > 0 && !state.users.some((u) => u.is_admin)) {
      const oldest = [...state.users].sort(
        (a, b) => new Date(a.created_at) - new Date(b.created_at)
      )[0];
      oldest.is_admin = true;
      persist();
    }
    // Backfill is_admin + plan nos usuários antigos
    let touched = false;
    for (const u of state.users) {
      if (u.is_admin === undefined) { u.is_admin = false; touched = true; }
      if (u.plan === undefined) {
        u.plan = 'enterprise';
        u.plan_started_at = u.created_at;
        u.plan_expires_at = null;
        touched = true;
      }
    }
    if (touched) persist();
  } catch (e) {
    console.error('[db] arquivo corrompido — reiniciando vazio', e.message);
    state = { users: [], events: [] };
  }
}

function persist() {
  const tmp = `${dbPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, dbPath);
}

export function initDb() {
  dbPath = resolve(process.cwd(), process.env.DB_PATH || './data/safetyz.json');
  mkdirSync(dirname(dbPath), { recursive: true });
  load();
  return state;
}

/* ─── Users ────────────────────────────────────── */

export const users = {
  count() { return state.users.length; },
  hasAny() { return state.users.length > 0; },
  findByEmail(email) {
    return state.users.find((u) => u.email === email);
  },
  findById(id) {
    return state.users.find((u) => u.id === id);
  },
  findAll() {
    return [...state.users].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );
  },
  create({
    name, email, password_hash, company, role,
    is_admin = false,
    plan = 'trial',
    plan_started_at = null,
    plan_expires_at = null,
    fingerprint = null,
    register_ip = null,
  }) {
    const now = new Date().toISOString();
    const user = {
      id: randomUUID(),
      name,
      email,
      password_hash,
      company: company || null,
      role: role || null,
      is_admin: !!is_admin,
      plan,
      plan_started_at: plan_started_at || now,
      plan_expires_at: plan_expires_at || null,
      fingerprint,
      register_ip,
      created_at: now,
      updated_at: now,
      last_login_at: null,
    };
    state.users.push(user);
    persist();
    return user;
  },

  /** Promove usuário a Safety Empresarial (sem limite de tempo) */
  promoteToEnterprise(id) {
    const u = state.users.find((x) => x.id === id);
    if (!u) return null;
    u.plan = 'enterprise';
    u.plan_expires_at = null;
    u.updated_at = new Date().toISOString();
    persist();
    return u;
  },

  /** Estende o trial por mais N dias */
  extendTrial(id, days = 7) {
    const u = state.users.find((x) => x.id === id);
    if (!u) return null;
    const base = u.plan_expires_at && new Date(u.plan_expires_at).getTime() > Date.now()
      ? new Date(u.plan_expires_at)
      : new Date();
    base.setDate(base.getDate() + days);
    u.plan = 'trial';
    u.plan_expires_at = base.toISOString();
    u.updated_at = new Date().toISOString();
    persist();
    return u;
  },
  update(id, patch) {
    const u = state.users.find((x) => x.id === id);
    if (!u) return null;
    for (const k of ['name', 'company', 'role', 'is_admin']) {
      if (k in patch) u[k] = patch[k];
    }
    u.updated_at = new Date().toISOString();
    persist();
    return u;
  },
  setLastLogin(id) {
    const u = state.users.find((x) => x.id === id);
    if (!u) return;
    u.last_login_at = new Date().toISOString();
    persist();
  },
  delete(id) {
    const idx = state.users.findIndex((x) => x.id === id);
    if (idx === -1) return false;
    state.users.splice(idx, 1);
    persist();
    return true;
  },
};

/* ─── Events (log de auditoria) ──────────────────── */

export const events = {
  add({ type, user_id = null, email = null, ip = null, user_agent = null, meta = null }) {
    const ev = {
      id: randomUUID(),
      type,
      user_id,
      email,
      ts: new Date().toISOString(),
      ip,
      user_agent,
      meta,
    };
    state.events.unshift(ev);
    // Limita o tamanho
    if (state.events.length > MAX_EVENTS) {
      state.events.length = MAX_EVENTS;
    }
    persist();
    return ev;
  },
  list({ limit = 50, offset = 0, type, user_id, q } = {}) {
    let rows = state.events;
    if (type)    rows = rows.filter((e) => e.type === type);
    if (user_id) rows = rows.filter((e) => e.user_id === user_id);
    if (q) {
      const ql = q.toLowerCase();
      rows = rows.filter((e) =>
        (e.email && e.email.toLowerCase().includes(ql)) ||
        (e.type  && e.type.toLowerCase().includes(ql))
      );
    }
    return {
      total: rows.length,
      items: rows.slice(offset, offset + limit),
    };
  },
  stats() {
    const byType = {};
    for (const e of state.events) {
      byType[e.type] = (byType[e.type] || 0) + 1;
    }
    return { total: state.events.length, byType };
  },
};
