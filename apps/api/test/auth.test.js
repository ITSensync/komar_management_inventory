const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-at-least-32-characters-long';
process.env.JWT_ISSUER = 'komar-inventory';
process.env.JWT_AUDIENCE = 'komar-api';
process.env.JWT_ACCESS_TTL = '15m';

const jwt = require('jsonwebtoken');
const { getAuthConfig, parseDurationSeconds } = require('../config/auth');
const {
  normalizeUsername,
  validateUsername,
  validatePassword,
  validateName,
  isValidRole,
} = require('../utils/authValidation');
const authService = require('../services/authService');
const { requireRole } = require('../middleware/auth');
const productRoutes = require('../routes/productRoutes');
const poSessionRoutes = require('../routes/poSessionRoutes');
const supervisorMonitoringRoutes = require('../routes/supervisorMonitoringRoutes');

function runMiddleware(middleware, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; resolve({ req, res: this }); return this; },
    };
    let nextCalled = false;
    middleware(req, res, () => { nextCalled = true; resolve({ req, res, nextCalled }); });
    if (!nextCalled) {
      // Middleware may resolve synchronously via res.json above.
    }
  });
}

test('validates usernames, passwords, names, and roles', () => {
  assert.equal(normalizeUsername('  Admin.Gudang '), 'admin.gudang');
  assert.equal(validateUsername('Admin.Gudang'), null);
  assert.match(validateUsername('ab'), /3-32/);
  assert.match(validateUsername('nama dengan spasi'), /Username/);
  assert.match(validateUsername('nama/@'), /Username/);

  assert.equal(validatePassword('gudang2026', 'admin'), null);
  assert.match(validatePassword('pendek1', 'admin'), /minimal 8/);
  assert.match(validatePassword('hanyahuruf', 'admin'), /huruf dan satu angka/);
  assert.match(validatePassword('admin123', 'admin123'), /tidak boleh sama dengan username/);

  assert.equal(validateName('  Budi   Santoso '), null);
  assert.match(validateName('   '), /Nama wajib/);
  assert.equal(isValidRole('admin'), true);
  assert.equal(isValidRole('site_employee'), true);
  assert.equal(isValidRole('superuser'), false);
});

test('hashes and verifies passwords with Argon2id', async () => {
  const hash = await authService.hashPassword('gudang2026');
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await authService.verifyPassword(hash, 'gudang2026'), true);
  assert.equal(await authService.verifyPassword(hash, 'salah2026'), false);
  assert.equal(await authService.verifyPassword('bukan-hash', 'gudang2026'), false);
});

test('signs and verifies access/refresh tokens with pinned algorithm and claims', () => {
  const cfg = getAuthConfig();
  const user = { id: 'user-1', role: 'admin', token_version: 3 };
  const access = authService.signAccessToken(user, cfg);
  const payload = authService.verifyAccessToken(access);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.role, 'admin');
  assert.equal(payload.ver, 3);
  assert.equal(payload.typ, 'access');

  const refresh = authService.signRefreshToken(user, cfg, { jti: 'jti-1', familyId: 'family-1' });
  const refreshPayload = authService.verifyRefreshToken(refresh);
  assert.equal(refreshPayload.family, 'family-1');
  assert.equal(refreshPayload.jti, 'jti-1');
  assert.throws(() => authService.verifyAccessToken(refresh), /Sesi tidak valid/);

  const forged = jwt.sign({ typ: 'access', role: 'admin', ver: 3 }, 'secret-lain-yang-cukup-panjang-untuk-test-1234', {
    algorithm: 'HS256', issuer: cfg.issuer, audience: cfg.audience, subject: 'user-1', expiresIn: '15m',
  });
  assert.throws(() => authService.verifyAccessToken(forged), /Sesi tidak valid/);

  const noneAlg = jwt.sign({ typ: 'access', role: 'admin', ver: 3, sub: 'user-1' }, '', { algorithm: 'none' });
  assert.throws(() => authService.verifyAccessToken(noneAlg), /Sesi tidak valid/);

  const expired = jwt.sign({ typ: 'access', role: 'admin', ver: 3 }, cfg.accessSecret, {
    algorithm: 'HS256', issuer: cfg.issuer, audience: cfg.audience, subject: 'user-1', expiresIn: -10,
  });
  assert.throws(() => authService.verifyAccessToken(expired), /Sesi tidak valid/);
});

test('hashes refresh tokens with SHA-256 and never stores the raw token format', () => {
  const hash = authService.hashToken('token-mentah');
  assert.equal(hash.length, 64);
  assert.notEqual(hash, 'token-mentah');
  assert.equal(authService.hashToken('token-mentah'), hash);
});

test('requireRole rejects unauthenticated users with 401 and wrong roles with 403', async () => {
  const middleware = requireRole('admin');

  const anonymous = await runMiddleware(middleware, {});
  assert.equal(anonymous.res.statusCode, 401);
  assert.equal(anonymous.res.body.code, 'UNAUTHORIZED');

  const supervisor = await runMiddleware(middleware, { user: { id: 'u1', role: 'supervisor' } });
  assert.equal(supervisor.res.statusCode, 403);
  assert.equal(supervisor.res.body.code, 'FORBIDDEN');

  const admin = await runMiddleware(middleware, { user: { id: 'u1', role: 'admin' } });
  assert.equal(admin.nextCalled, true);
});

test('router-level role guards do not block unrelated /api routes', async () => {
  const express = require('express');
  const app = express();
  app.use('/api', productRoutes);
  app.use('/api', poSessionRoutes);
  app.use('/api', supervisorMonitoringRoutes);
  app.get('/api/unrelated', (req, res) => res.json({ success: true }));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/unrelated`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('parses token duration strings', () => {
  assert.equal(parseDurationSeconds('15m', 0), 900);
  assert.equal(parseDurationSeconds('7d', 0), 604800);
  assert.equal(parseDurationSeconds('30s', 0), 30);
  assert.equal(parseDurationSeconds(120, 0), 120);
  assert.equal(parseDurationSeconds('invalid', 42), 42);
});
