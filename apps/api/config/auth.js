const DEFAULT_ACCESS_TTL = '15m';
const DEFAULT_REFRESH_TTL = '7d';
const DEFAULT_ISSUER = 'komar-inventory';
const DEFAULT_AUDIENCE = 'komar-api';
const DEFAULT_ROTATE_GRACE_SECONDS = 30;
const MIN_SECRET_LENGTH = 32;

function parseDurationSeconds(value, fallbackSeconds) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value !== 'string') return fallbackSeconds;
  const match = value.trim().match(/^(\d+)([smhd])$/);
  if (!match) {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallbackSeconds;
  }
  const amount = Number(match[1]);
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return amount * multiplier;
}

function assertSecret(value, envName) {
  if (!value || typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) {
    const error = new Error(`${envName} wajib diisi dan minimal ${MIN_SECRET_LENGTH} karakter.`);
    error.statusCode = 500;
    error.expose = false;
    throw error;
  }
  return value;
}

function getAuthConfig() {
  return {
    accessSecret: assertSecret(process.env.JWT_ACCESS_SECRET, 'JWT_ACCESS_SECRET'),
    refreshSecret: assertSecret(process.env.JWT_REFRESH_SECRET, 'JWT_REFRESH_SECRET'),
    accessTtl: process.env.JWT_ACCESS_TTL || DEFAULT_ACCESS_TTL,
    refreshTtl: process.env.JWT_REFRESH_TTL || DEFAULT_REFRESH_TTL,
    accessTtlSeconds: parseDurationSeconds(process.env.JWT_ACCESS_TTL || DEFAULT_ACCESS_TTL, 900),
    refreshTtlSeconds: parseDurationSeconds(process.env.JWT_REFRESH_TTL || DEFAULT_REFRESH_TTL, 604800),
    issuer: process.env.JWT_ISSUER || DEFAULT_ISSUER,
    audience: process.env.JWT_AUDIENCE || DEFAULT_AUDIENCE,
    rotateGraceSeconds: parseDurationSeconds(process.env.REFRESH_ROTATE_GRACE_SECONDS, DEFAULT_ROTATE_GRACE_SECONDS),
  };
}

module.exports = {
  getAuthConfig,
  parseDurationSeconds,
  MIN_SECRET_LENGTH,
  DEFAULT_ISSUER,
  DEFAULT_AUDIENCE,
};
