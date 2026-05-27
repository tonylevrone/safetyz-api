import jwt from 'jsonwebtoken';
import { users } from '../db/index.js';

/**
 * Middleware: exige Authorization: Bearer <token>.
 * Decodifica o JWT e coloca o payload em req.user.
 */
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'missing_token' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    next();
  } catch {
    res.status(401).json({ error: 'invalid_token' });
  }
}

/**
 * Middleware: exige que o usuário autenticado seja admin.
 * Confere no DB (não confia só no JWT — flag pode ter mudado).
 */
export function requireAdmin(req, res, next) {
  requireAuth(req, res, (err) => {
    if (err) return next(err);
    const u = users.findById(req.user.sub);
    if (!u || !u.is_admin) {
      return res.status(403).json({ error: 'admin_required' });
    }
    next();
  });
}

/**
 * Gera um JWT para um usuário.
 */
export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      is_admin: !!user.is_admin,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

/**
 * Helper: pega IP real considerando proxies.
 */
export function clientIP(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return xff.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || null;
}
