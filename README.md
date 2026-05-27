# SafetyZ° — API

Backend Express + JWT + JSON storage da plataforma SafetyZ°.

**Production:** desplegada no Render.com.

## Stack

- **Node.js 18+** com ES Modules
- **Express 4** + **bcryptjs** + **jsonwebtoken** + **zod**
- **JSON file storage** (até 5000 eventos, suficiente para fase de testes)
- **Admin UI** vanilla JS em `/admin`

## Endpoints

### Auth
- `POST /auth/register` — cria conta (primeiro user vira admin + enterprise; demais entram como **trial 7 dias**)
- `POST /auth/login`
- `POST /auth/logout` (autenticado)
- `GET  /auth/me` (autenticado)
- `PATCH /auth/me` (autenticado)

### Admin (requer `is_admin: true`)
- `GET  /admin/api/stats` — KPIs gerais, por plano, últimas 24h
- `GET  /admin/api/users[?q=&plan=]`
- `GET  /admin/api/users/:id`
- `PATCH /admin/api/users/:id`
- `DELETE /admin/api/users/:id`
- `POST /admin/api/users/:id/promote` — promove para Safety Empresarial
- `POST /admin/api/users/:id/extend-trial` — estende trial +N dias
- `GET  /admin/api/events`

### Painel Web
- `GET /admin` — SPA vanilla JS

## Variáveis de ambiente

```
PORT             (injetado pelo Render)
JWT_SECRET       (generateValue: true em render.yaml)
JWT_EXPIRES_IN=30d
DB_PATH=./data/safetyz.json
CORS_ORIGINS=*
```

## Rodar local

```bash
npm install
npm run dev
```

## Deploy

Via `render.yaml`. Push na `main` → Render rebuilda automaticamente.

⚠️ Free tier do Render **não tem disco persistente**. Dados resetam a cada redeploy. Upgrade para Starter ($7/mês) + bloco `disk:` no `render.yaml` resolve.
