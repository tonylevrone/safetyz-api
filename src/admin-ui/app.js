/* SafetyZ Admin — vanilla JS (sem framework, sem build).
   Fluxo: login → mantém token em localStorage → roteia entre seções. */

const $root = document.getElementById('root');
const STORAGE_KEY = 'safetyz.admin.session.v1';

const state = {
  user: null,
  token: null,
  view: 'overview', // 'overview' | 'users' | 'events'
  users: { items: [], total: 0, q: '', plan: '', loading: false },
  events: { items: [], total: 0, type: '', offset: 0, limit: 50, loading: false },
  overview: null,
  detail: null,
};

const EVENT_LABELS = {
  register:           { label: 'Cadastro',         badge: 'badge-info'    },
  register_failed:    { label: 'Cadastro falhou',  badge: 'badge-danger'  },
  login:              { label: 'Login',            badge: 'badge-success' },
  login_failed:       { label: 'Login falhou',     badge: 'badge-danger'  },
  logout:             { label: 'Logout',           badge: 'badge-muted'   },
  profile_update:     { label: 'Perfil editado',   badge: 'badge-info'    },
  admin_update_user:  { label: 'Admin editou user',badge: 'badge-warning' },
  admin_delete_user:  { label: 'Admin removeu',    badge: 'badge-warning' },
};

const TYPE_FILTERS = [
  { value: '',                label: 'Todos' },
  { value: 'login',           label: 'Logins' },
  { value: 'login_failed',    label: 'Logins falhos' },
  { value: 'register',        label: 'Cadastros' },
  { value: 'logout',          label: 'Logouts' },
  { value: 'profile_update',  label: 'Edições perfil' },
  { value: 'admin_update_user', label: 'Admin edit' },
  { value: 'admin_delete_user', label: 'Admin delete' },
];

/* ────────────── helpers ────────────── */

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    }
    else if (v !== null && v !== undefined && v !== false) {
      el.setAttribute(k, v);
    }
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

function initials(name = '') {
  return name.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
}

function timeAgo(iso) {
  const now = Date.now();
  const t = new Date(iso).getTime();
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60)      return `${s}s atrás`;
  if (s < 3600)   return `${Math.floor(s/60)} min atrás`;
  if (s < 86400)  return `${Math.floor(s/3600)} h atrás`;
  if (s < 2592000) return `${Math.floor(s/86400)} d atrás`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function toast(msg, type = 'success') {
  let stack = document.querySelector('.toast-stack');
  if (!stack) {
    stack = h('div', { class: 'toast-stack' });
    document.body.appendChild(stack);
  }
  const t = h('div', { class: `toast ${type}` }, msg);
  stack.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(8px)'; t.style.transition = 'opacity 0.3s, transform 0.3s'; }, 3200);
  setTimeout(() => t.remove(), 3600);
}

/* ────────────── API client ────────────── */

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* sem body */ }
  if (!res.ok) {
    const err = new Error(data?.error || `http_${res.status}`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

/* ────────────── persistência ────────────── */

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}
function saveSession(s) {
  if (s) localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  else localStorage.removeItem(STORAGE_KEY);
}

/* ────────────── views ────────────── */

function viewLogin({ error } = {}) {
  return h('div', { class: 'auth-wrap' }, [
    h('form', { class: 'auth-card', onSubmit: handleLogin }, [
      h('div', { class: 'auth-head' }, [
        h('div', { class: 'brand' }, [
          h('div', { class: 'logo-mark' }),
          h('span', { class: 'brand-tag' }, [
            'Safety', h('em', {}, 'Z'), ' · Admin',
          ]),
        ]),
        h('h1', {}, 'Painel administrativo'),
        h('p', {}, 'Apenas administradores podem acessar.'),
      ]),
      h('div', { class: 'field' }, [
        h('label', { for: 'email' }, 'E-mail'),
        h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true, placeholder: 'voce@empresa.com.br' }),
      ]),
      h('div', { class: 'field' }, [
        h('label', { for: 'password' }, 'Senha'),
        h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
      ]),
      error && h('div', { class: 'error-banner' }, error),
      h('div', { style: 'margin-top: 16px;' }, [
        h('button', { class: 'btn btn-brand', type: 'submit', style: 'width: 100%;' }, 'Entrar'),
      ]),
      h('p', { style: 'text-align:center; margin: 16px 0 0; font-size: 12px; color: var(--text-fnt);' },
        'Não tem conta? Crie uma no app — o primeiro usuário vira admin automaticamente.'),
    ]),
  ]);
}

async function handleLogin(e) {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form);
  const email    = data.get('email');
  const password = data.get('password');

  try {
    const r = await api('/auth/login', { method: 'POST', body: { email, password } });
    if (!r.user?.is_admin) {
      render(viewLogin({ error: 'Esta conta não tem permissão de administrador.' }));
      return;
    }
    state.token = r.token;
    state.user = r.user;
    saveSession({ token: r.token, user: r.user });
    await initAdmin();
  } catch (err) {
    const map = {
      invalid_credentials: 'E-mail ou senha incorretos.',
      validation_error:    'Verifique os campos preenchidos.',
    };
    render(viewLogin({ error: map[err.message] || 'Não foi possível entrar.' }));
  }
}

function logout() {
  api('/auth/logout', { method: 'POST' }).catch(() => {});
  state.token = null;
  state.user = null;
  saveSession(null);
  render(viewLogin());
}

/* ────────────── shell ────────────── */

function viewShell(inner, { title, sub } = {}) {
  return h('div', { class: 'shell' }, [
    sideBar(),
    h('div', { class: 'main' }, [
      h('div', { class: 'topbar' }, [
        h('div', {}, [
          h('h1', {}, title || 'Visão geral'),
          sub && h('div', { class: 'sub' }, sub),
        ]),
        h('div', { style: 'display:inline-flex; align-items:center; gap: 10px;' }, [
          h('span', { class: 'mono', style: 'color: var(--text-fnt);' }, state.user?.email || ''),
          h('button', { class: 'btn btn-ghost btn-sm', onClick: logout }, 'Sair'),
        ]),
      ]),
      h('div', { class: 'content' }, inner),
    ]),
  ]);
}

function sideBar() {
  const me = state.user;
  const nav = (id, label) =>
    h('button', {
      class: state.view === id ? 'active' : '',
      onClick: () => navigate(id),
    }, label);

  return h('aside', { class: 'side' }, [
    h('div', { class: 'brand' }, [
      h('div', { class: 'logo-mark', style: 'width: 28px; height: 28px;' }),
      h('span', { class: 'brand-tag' }, [
        'Safety', h('em', {}, 'Z'), ' Admin',
      ]),
    ]),

    h('nav', {}, [
      h('div', { class: 'label' }, 'Painel'),
      nav('overview', 'Visão geral'),
      nav('users',    'Usuários'),
      nav('events',   'Eventos'),
    ]),

    h('div', { class: 'footer' }, [
      h('div', { class: 'me' }, [
        h('div', { class: 'avatar' }, initials(me?.name || '')),
        h('div', { style: 'min-width:0;' }, [
          h('div', { class: 'name', style: 'white-space:nowrap; overflow:hidden; text-overflow:ellipsis;' }, me?.name || '—'),
          h('div', { class: 'role' }, me?.role || 'Administrador'),
        ]),
      ]),
      h('div', { class: 'mono', style: 'text-align:center; font-size: 10.5px;' }, 'SafetyZ Admin · v1.1.0'),
    ]),
  ]);
}

/* ────────────── overview ────────────── */

async function loadOverview() {
  const stats = await api('/admin/api/stats');
  state.overview = stats;
}

function viewOverview() {
  const s = state.overview;
  if (!s) return viewShell(h('div', { class: 'loading' }, h('div', { class: 'hint' }, 'carregando…')), { title: 'Visão geral' });

  const kpi = (label, value, delta) =>
    h('div', { class: 'kpi' }, [
      h('div', { class: 'label' }, label),
      h('div', { class: 'value' }, String(value)),
      delta && h('div', { class: 'delta' }, delta),
    ]);

  const recent = h('div', { class: 'section' }, [
    h('header', {}, [
      h('h2', {}, 'Atividade nas últimas 24h'),
    ]),
    h('div', { style: 'padding: 18px;' }, [
      h('div', { class: 'kv', style: 'grid-template-columns: 1fr; gap: 12px;' }, [
        recentRow('Logins',        s.recent.logins,    'badge-success'),
        recentRow('Cadastros',     s.recent.registers, 'badge-info'),
        recentRow('Logouts',       s.recent.logouts,   'badge-muted'),
        recentRow('Logins falhos', s.recent.failures,  'badge-danger'),
      ]),
    ]),
  ]);

  const plans = s.plans || { trial: { total: 0, active: 0, expired: 0 }, enterprise: { total: 0 } };

  return viewShell(h('div', {}, [
    h('div', { class: 'kpi-grid' }, [
      kpi('Usuários',          s.users.total,        s.users.admins + ' admin(s)'),
      kpi('Ativos 7 dias',     s.users.activeLast7d, `${pct(s.users.activeLast7d, s.users.total)} do total`),
      kpi('Trial ativo',       plans.trial.active,   `${plans.trial.expired} expirados`),
      kpi('Safety Empresarial', plans.enterprise.total, 'contas pagas'),
      kpi('Eventos totais',    s.events.total,       'todo o histórico'),
      kpi('Logins (24h)',      s.recent.logins,      `${s.recent.failures} falhas`),
    ]),
    recent,
  ]), { title: 'Visão geral', sub: 'Estado da plataforma' });
}

function pct(part, total) {
  if (!total) return '0%';
  return `${Math.round((part / total) * 100)}%`;
}

function recentRow(label, value, badgeClass) {
  return h('div', { style: 'display:flex; align-items:center; justify-content:space-between; gap: 10px;' }, [
    h('span', { class: 'badge ' + badgeClass }, label),
    h('span', { style: 'font-family: var(--font-mono); font-weight: 600;' }, String(value)),
  ]);
}

/* ────────────── users ────────────── */

async function loadUsers() {
  state.users.loading = true;
  render(currentView());
  try {
    const params = new URLSearchParams();
    if (state.users.q)    params.set('q', state.users.q);
    if (state.users.plan) params.set('plan', state.users.plan);
    const qs = params.toString() ? '?' + params.toString() : '';
    const r = await api('/admin/api/users' + qs);
    state.users.items = r.items;
    state.users.total = r.total;
  } finally {
    state.users.loading = false;
    render(currentView());
  }
}

function viewUsers() {
  const u = state.users;

  const planBadge = (user) => {
    const plan = user.plan || 'enterprise';
    if (plan === 'trial') {
      const days = user.trialDaysLeft;
      const expired = days === 0;
      return h('span', {
        class: 'badge ' + (expired ? 'badge-danger' : 'badge-warning'),
        title: user.planExpiresAt ? `Expira em ${fmtDateTime(user.planExpiresAt)}` : '',
      }, expired ? 'Trial expirado' : `Trial · ${days}d`);
    }
    return h('span', { class: 'badge badge-success' }, 'Safety Empresarial');
  };

  const rows = u.items.map((user) => h('tr', {}, [
    h('td', {}, h('div', { class: 'cell-user' }, [
      h('div', { class: 'avatar' }, initials(user.name)),
      h('div', { style: 'min-width: 0;' }, [
        h('div', { class: 'name' }, user.name),
        h('div', { class: 'email' }, user.email),
      ]),
    ])),
    h('td', {}, planBadge(user)),
    h('td', {},
      user.is_admin
        ? h('span', { class: 'badge badge-admin' }, 'Admin')
        : h('span', { class: 'badge badge-user' }, 'Usuário')
    ),
    h('td', {}, user.company || h('span', { class: 'mono', style: 'color: var(--text-fnt);' }, '—')),
    h('td', { class: 'mono' }, fmtDateTime(user.lastLoginAt) === '—' ? '—' : timeAgo(user.lastLoginAt)),
    h('td', { class: 'mono' }, new Date(user.createdAt).toLocaleDateString('pt-BR')),
    h('td', { class: 'actions' }, [
      h('button', { class: 'btn btn-ghost btn-sm', onClick: () => openDetail(user.id) }, 'Detalhes'),
    ]),
  ]));

  const planChips = h('div', { class: 'chips', style: 'margin-bottom: 14px;' }, [
    h('button', {
      class: 'chip' + (u.plan === '' ? ' active' : ''),
      onClick: () => { u.plan = ''; loadUsers(); },
    }, 'Todos'),
    h('button', {
      class: 'chip' + (u.plan === 'trial' ? ' active' : ''),
      onClick: () => { u.plan = 'trial'; loadUsers(); },
    }, 'Apenas Trial'),
    h('button', {
      class: 'chip' + (u.plan === 'enterprise' ? ' active' : ''),
      onClick: () => { u.plan = 'enterprise'; loadUsers(); },
    }, 'Apenas Safety Empresarial'),
  ]);

  const table = h('div', { class: 'table-wrap' },
    rows.length === 0
      ? h('div', { class: 'empty', style: 'padding: 40px;' }, u.loading ? 'Carregando…' : 'Sem resultados.')
      : h('table', { class: 'data' }, [
          h('thead', {}, [h('tr', {}, [
            h('th', {}, 'Usuário'),
            h('th', {}, 'Plano'),
            h('th', {}, 'Papel'),
            h('th', {}, 'Empresa'),
            h('th', {}, 'Último login'),
            h('th', {}, 'Cadastro'),
            h('th', {}, ''),
          ])]),
          h('tbody', {}, rows),
        ])
  );

  return viewShell(h('div', { class: 'section' }, [
    h('header', {}, [
      h('h2', {}, `Usuários (${u.total})`),
      h('div', { class: 'tools' }, [
        h('input', {
          class: 'search',
          placeholder: 'Buscar por nome, e-mail ou empresa…',
          value: u.q,
          onInput: (e) => {
            state.users.q = e.target.value;
            clearTimeout(viewUsers._t);
            viewUsers._t = setTimeout(loadUsers, 250);
          },
        }),
      ]),
    ]),
    planChips,
    table,
  ]), { title: 'Usuários', sub: `${u.total} cadastrado(s)` });
}

/* ────────────── events ────────────── */

async function loadEvents() {
  state.events.loading = true;
  render(currentView());
  try {
    const params = new URLSearchParams();
    if (state.events.type) params.set('type', state.events.type);
    params.set('limit',  state.events.limit);
    params.set('offset', state.events.offset);
    const r = await api('/admin/api/events?' + params.toString());
    state.events.items = r.items;
    state.events.total = r.total;
  } finally {
    state.events.loading = false;
    render(currentView());
  }
}

function viewEvents() {
  const ev = state.events;

  const eventRow = (e) => {
    const meta = EVENT_LABELS[e.type] || { label: e.type, badge: 'badge-muted' };
    return h('div', { class: 'event' }, [
      h('div', { class: 'icon' }, h('span', { class: 'badge ' + meta.badge, style: 'padding: 1px 6px; font-size: 9px;' }, '●')),
      h('div', { style: 'min-width: 0;' }, [
        h('div', { class: 'title' }, [
          h('span', { class: 'badge ' + meta.badge, style: 'margin-right: 8px;' }, meta.label),
          e.email ? e.email : (e.user_id ? e.user_id.slice(0, 8) : 'anônimo'),
        ]),
        h('div', { class: 'meta' }, [
          e.ip ? `IP ${e.ip}` : 'IP desconhecido',
          e.user_agent ? ' · ' + shortUA(e.user_agent) : '',
          e.meta?.reason ? ' · ' + e.meta.reason : '',
          e.meta?.target_email ? ' → ' + e.meta.target_email : '',
        ].filter(Boolean).join('')),
      ]),
      h('div', { class: 'ts', title: fmtDateTime(e.ts) }, timeAgo(e.ts)),
    ]);
  };

  const chips = h('div', { class: 'chips' },
    TYPE_FILTERS.map((f) =>
      h('button', {
        class: 'chip' + (ev.type === f.value ? ' active' : ''),
        onClick: () => { ev.type = f.value; ev.offset = 0; loadEvents(); },
      }, f.label)
    )
  );

  const list = h('div', { class: 'events' },
    ev.items.length === 0
      ? h('div', { class: 'empty', style: 'padding: 40px; text-align: center; color: var(--text-mut);' }, ev.loading ? 'Carregando…' : 'Nenhum evento.')
      : ev.items.map(eventRow)
  );

  const pageEnd = Math.min(ev.offset + ev.items.length, ev.total);
  const pager = h('div', { class: 'pager' }, [
    h('span', {}, ev.total === 0 ? '0 eventos' : `${ev.offset + 1}–${pageEnd} de ${ev.total}`),
    h('div', { class: 'controls' }, [
      h('button', {
        class: 'btn btn-ghost btn-sm',
        disabled: ev.offset === 0 ? true : null,
        onClick: () => { ev.offset = Math.max(0, ev.offset - ev.limit); loadEvents(); },
      }, '← anterior'),
      h('button', {
        class: 'btn btn-ghost btn-sm',
        disabled: pageEnd >= ev.total ? true : null,
        onClick: () => { ev.offset += ev.limit; loadEvents(); },
      }, 'próximo →'),
    ]),
  ]);

  return viewShell(h('div', { class: 'section' }, [
    h('header', {}, [
      h('h2', {}, 'Linha do tempo'),
      h('div', { class: 'tools' }, [
        h('button', { class: 'btn btn-ghost btn-sm', onClick: loadEvents }, '↻ Atualizar'),
      ]),
    ]),
    chips,
    list,
    pager,
  ]), { title: 'Eventos', sub: `${ev.total} registrados` });
}

function shortUA(ua) {
  if (!ua) return '';
  const m = ua.match(/(Chrome|Firefox|Safari|Edge|Electron)\/[\d.]+/);
  return m ? m[0] : ua.slice(0, 40);
}

/* ────────────── detail modal ────────────── */

async function openDetail(userId) {
  try {
    const r = await api(`/admin/api/users/${userId}`);
    state.detail = r;
    render(currentView());
  } catch (err) {
    toast('Erro ao abrir detalhes', 'error');
  }
}

function closeDetail() {
  state.detail = null;
  render(currentView());
}

function detailModal() {
  const d = state.detail;
  if (!d) return null;
  const u = d.user;

  const recent = d.events.length === 0
    ? h('div', { style: 'padding: 16px 0; color: var(--text-mut); font-size: 13px;' }, 'Sem eventos recentes para este usuário.')
    : h('div', { class: 'events', style: 'margin: 12px -22px -10px;' },
        d.events.map((e) => {
          const meta = EVENT_LABELS[e.type] || { label: e.type, badge: 'badge-muted' };
          return h('div', { class: 'event', style: 'padding: 10px 22px;' }, [
            h('div', {}, h('span', { class: 'badge ' + meta.badge }, meta.label)),
            h('div', { style: 'min-width: 0;' }, [
              h('div', { class: 'meta' }, [
                e.ip ? `IP ${e.ip}` : 'IP desconhecido',
                e.user_agent ? ' · ' + shortUA(e.user_agent) : '',
              ].join('')),
            ]),
            h('div', { class: 'ts' }, timeAgo(e.ts)),
          ]);
        })
      );

  const promoteBtn = u.is_admin
    ? h('button', {
        class: 'btn btn-ghost btn-sm',
        onClick: () => patchUser(u.id, { is_admin: false }, 'Removido como admin'),
      }, 'Tirar admin')
    : h('button', {
        class: 'btn btn-brand btn-sm',
        onClick: () => patchUser(u.id, { is_admin: true }, 'Promovido a admin'),
      }, 'Tornar admin');

  return h('div', { class: 'overlay', onClick: (e) => { if (e.target.classList.contains('overlay')) closeDetail(); } }, [
    h('div', { class: 'modal' }, [
      h('header', {}, [
        h('h3', {}, u.name),
        h('button', { class: 'btn btn-ghost btn-sm', onClick: closeDetail }, '✕'),
      ]),
      h('div', { class: 'body' }, [
        h('div', { class: 'kv' }, [
          h('div', { class: 'k' }, 'E-mail'),    h('div', { class: 'v' }, u.email),
          h('div', { class: 'k' }, 'ID'),         h('div', { class: 'v mono' }, u.id),
          h('div', { class: 'k' }, 'Plano'),      h('div', { class: 'v' },
            (u.plan || 'trial') === 'trial'
              ? h('span', { class: 'badge badge-warning' }, u.trialDaysLeft === 0 ? 'Trial expirado' : `Trial · ${u.trialDaysLeft}d`)
              : h('span', { class: 'badge badge-success' }, 'Safety Empresarial')),
          h('div', { class: 'k' }, 'Papel'),      h('div', { class: 'v' },
            u.is_admin ? h('span', { class: 'badge badge-admin' }, 'Admin')
                       : h('span', { class: 'badge badge-user' }, 'Usuário')),
          h('div', { class: 'k' }, 'Empresa'),    h('div', { class: 'v' }, u.company || '—'),
          h('div', { class: 'k' }, 'Cargo'),      h('div', { class: 'v' }, u.role || '—'),
          h('div', { class: 'k' }, 'Fingerprint'), h('div', { class: 'v mono', style: 'font-size: 11px;' }, u.fingerprint || '—'),
          h('div', { class: 'k' }, 'IP cadastro'), h('div', { class: 'v mono', style: 'font-size: 11px;' }, u.registerIp || '—'),
          h('div', { class: 'k' }, 'Cadastrado'), h('div', { class: 'v' }, fmtDateTime(u.createdAt)),
          h('div', { class: 'k' }, 'Último login'), h('div', { class: 'v' }, fmtDateTime(u.lastLoginAt)),
        ]),
        h('div', { style: 'margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border);' }, [
          h('div', { class: 'k', style: 'margin-bottom: 6px;' }, 'Eventos recentes'),
          recent,
        ]),
      ]),
      h('footer', {}, [
        (u.plan || 'trial') === 'trial' && h('button', {
          class: 'btn btn-brand btn-sm',
          onClick: () => promotePlan(u.id),
          style: 'background: #22c55e; border-color: #22c55e;',
        }, '⬆ Promover a Empresarial'),
        (u.plan || 'trial') === 'trial' && h('button', {
          class: 'btn btn-ghost btn-sm',
          onClick: () => extendTrialDays(u.id, 7),
        }, '+7 dias trial'),
        promoteBtn,
        u.id !== state.user.id && h('button', {
          class: 'btn btn-danger btn-sm',
          onClick: () => removeUser(u.id),
        }, 'Remover usuário'),
        h('button', { class: 'btn btn-ghost btn-sm', onClick: closeDetail }, 'Fechar'),
      ]),
    ]),
  ]);
}

async function promotePlan(id) {
  if (!confirm('Promover este usuário para Safety Empresarial?\nEle terá acesso sem limite de tempo.')) return;
  try {
    await api(`/admin/api/users/${id}/promote`, { method: 'POST', body: {} });
    toast('Promovido a Safety Empresarial');
    await loadUsers();
    await openDetail(id);
  } catch (err) {
    toast('Erro ao promover usuário.', 'error');
  }
}

async function extendTrialDays(id, days) {
  try {
    await api(`/admin/api/users/${id}/extend-trial`, { method: 'POST', body: { days } });
    toast(`Trial estendido por ${days} dias`);
    await loadUsers();
    await openDetail(id);
  } catch (err) {
    toast('Erro ao estender trial.', 'error');
  }
}

async function patchUser(id, patch, successMsg) {
  try {
    await api(`/admin/api/users/${id}`, { method: 'PATCH', body: patch });
    toast(successMsg);
    await loadUsers();
    await openDetail(id);
  } catch (err) {
    const map = {
      cannot_remove_last_admin: 'Não é possível remover o último admin.',
    };
    toast(map[err.message] || 'Erro ao atualizar usuário.', 'error');
  }
}

async function removeUser(id) {
  if (!confirm('Remover este usuário? A ação não pode ser desfeita.')) return;
  try {
    await api(`/admin/api/users/${id}`, { method: 'DELETE' });
    toast('Usuário removido');
    closeDetail();
    await loadUsers();
  } catch (err) {
    const map = {
      cannot_remove_last_admin: 'Não é possível remover o último admin.',
      cannot_delete_self:       'Você não pode remover a si mesmo.',
    };
    toast(map[err.message] || 'Erro ao remover usuário.', 'error');
  }
}

/* ────────────── render ────────────── */

function currentView() {
  let body;
  if      (state.view === 'overview') body = viewOverview();
  else if (state.view === 'users')    body = viewUsers();
  else if (state.view === 'events')   body = viewEvents();
  else                                body = viewOverview();
  return h('div', {}, [body, detailModal()].filter(Boolean));
}

function render(node) {
  $root.innerHTML = '';
  $root.appendChild(node);
}

async function navigate(view) {
  state.view = view;
  render(currentView());
  if (view === 'overview') await loadOverview();
  if (view === 'users')    await loadUsers();
  if (view === 'events')   await loadEvents();
  render(currentView());
}

/* ────────────── boot ────────────── */

async function initAdmin() {
  state.view = 'overview';
  render(viewShell(h('div', { class: 'loading' }, h('div', { class: 'hint' }, 'carregando…')), { title: 'Visão geral' }));
  await loadOverview();
  render(currentView());
}

async function boot() {
  const session = loadSession();
  if (session?.token) {
    state.token = session.token;
    state.user  = session.user;
    try {
      const r = await api('/auth/me');
      if (r.user?.is_admin) {
        state.user = r.user;
        saveSession({ token: state.token, user: r.user });
        await initAdmin();
        return;
      }
    } catch { /* token inválido ou não-admin: cai pra login */ }
    saveSession(null);
    state.token = null;
    state.user = null;
  }
  render(viewLogin());
}

boot();
