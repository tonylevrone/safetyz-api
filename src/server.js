import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { initDb } from './db/index.js';
import authRoutes  from './routes/auth.js';
import adminRoutes from './routes/admin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);

// Defaults para quando rodar embarcada no Electron (sem .env)
process.env.JWT_SECRET     ||= 'dev-secret-CHANGE-ME-in-production';
process.env.JWT_EXPIRES_IN ||= '7d';
process.env.PORT           ||= '3001';
process.env.DB_PATH        ||= './data/safetyz.json';

const PORT = Number(process.env.PORT);

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

initDb();

const app = express();
app.set('trust proxy', true); // pra clientIP funcionar atrás de proxy
app.use(express.json({ limit: '256kb' }));
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // requests sem Origin (curl, Electron file://, etc.)
    if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      return cb(null, true);
    }
    // Electron empacotado manda Origin como app://. ou file:// — aceitar
    if (origin.startsWith('app://') || origin.startsWith('file://')) {
      return cb(null, true);
    }
    // Cloudflare Tunnels (quick tunnels e dedicados)
    if (origin.endsWith('.trycloudflare.com') || origin.endsWith('.cloudflareaccess.com')) {
      return cb(null, true);
    }
    // Render
    if (origin.endsWith('.onrender.com')) {
      return cb(null, true);
    }
    // Hospedagens estáticas conhecidas (landing)
    if (origin.endsWith('.surge.sh') || origin.endsWith('.vercel.app') || origin.endsWith('.netlify.app')) {
      return cb(null, true);
    }
    cb(new Error(`CORS bloqueado para ${origin}`));
  },
  credentials: true,
}));

// Logger leve — útil pra ver chamadas vindas do Electron no Render logs
app.use((req, _res, next) => {
  const variant = req.get('x-safetyz-variant') || '—';
  console.log(`[req] ${req.method} ${req.path} variant=${variant} ip=${req.ip}`);
  next();
});

// Health check
app.get('/health', (_req, res) => {
  res.json({ ok: true, name: 'safetyz-api', version: '1.1.0' });
});

app.use('/auth',  authRoutes);
app.use('/admin/api', adminRoutes); // endpoints da admin
app.use('/admin', express.static(resolve(__dirname, 'admin-ui'))); // UI estática
app.use('/admin', (_req, res) => res.sendFile(resolve(__dirname, 'admin-ui', 'index.html'))); // SPA fallback

// Error handler global
app.use((err, _req, res, _next) => {
  console.error('[api]', err);
  if (err.message?.startsWith('CORS')) {
    return res.status(403).json({ error: 'cors_blocked', message: err.message });
  }
  res.status(500).json({ error: 'internal_error' });
});

// 404
app.use((_req, res) => res.status(404).json({ error: 'not_found' }));

// Render exige bind em 0.0.0.0 para receber tráfego externo
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[safetyz-api] ouvindo em http://0.0.0.0:${PORT}`);
  console.log(`[safetyz-api] admin    em http://0.0.0.0:${PORT}/admin`);
});

// Graceful shutdown (importante quando embarcada no Electron)
const shutdown = (sig) => () => {
  console.log(`[safetyz-api] recebido ${sig}, finalizando…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
};
process.on('SIGTERM', shutdown('SIGTERM'));
process.on('SIGINT',  shutdown('SIGINT'));
