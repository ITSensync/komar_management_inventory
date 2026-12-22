const authService = require('../services/authService');

function unauthorized(res, code = 'UNAUTHORIZED', message = 'Autentikasi diperlukan.') {
  return res.status(401).json({ success: false, code, message });
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return unauthorized(res);

  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) return unauthorized(res, 'INVALID_TOKEN', 'Format token tidak valid.');

  try {
    const payload = authService.verifyAccessToken(match[1]);
    const user = await authService.getUserForMiddleware(payload.sub);
    if (!user || user.status !== 'active') {
      return unauthorized(res, 'TOKEN_REVOKED', 'Sesi sudah tidak berlaku. Silakan login kembali.');
    }
    if (Number(payload.ver) !== Number(user.token_version)) {
      return unauthorized(res, 'TOKEN_REVOKED', 'Sesi sudah tidak berlaku. Silakan login kembali.');
    }
    req.user = authService.publicUser(user);
    req.auth = { jti: payload.jti || null };
    return next();
  } catch (error) {
    if (error.statusCode === 401) {
      return unauthorized(res, error.code || 'INVALID_TOKEN', error.message);
    }
    return next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return unauthorized(res);
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: 'Anda tidak memiliki akses untuk tindakan ini.',
      });
    }
    return next();
  };
}

module.exports = { requireAuth, requireRole };
