const crypto = require('crypto');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const { sequelize, User, RefreshToken, AuthAuditLog } = require('../models');
const { getAuthConfig } = require('../config/auth');
const {
  ROLES,
  normalizeUsername,
  validateUsername,
  validatePassword,
  normalizeName,
  validateName,
  isValidRole,
} = require('../utils/authValidation');

// Parameter sesuai rekomendasi OWASP Password Storage Cheat Sheet untuk Argon2id.
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise = null;

function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2.hash(crypto.randomBytes(24).toString('hex'), ARGON2_OPTIONS);
  }
  return dummyHashPromise;
}

function authError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function hashPassword(password) {
  return argon2.hash(password, ARGON2_OPTIONS);
}

async function verifyPassword(hash, password) {
  if (!hash || typeof password !== 'string') return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeHashEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
  };
}

function signAccessToken(user, cfg) {
  return jwt.sign(
    { typ: 'access', role: user.role, ver: Number(user.token_version) || 0 },
    cfg.accessSecret,
    {
      algorithm: 'HS256',
      expiresIn: cfg.accessTtl,
      issuer: cfg.issuer,
      audience: cfg.audience,
      subject: String(user.id),
      jwtid: crypto.randomUUID(),
    },
  );
}

function signRefreshToken(user, cfg, { jti, familyId }) {
  return jwt.sign(
    { typ: 'refresh', ver: Number(user.token_version) || 0, family: familyId },
    cfg.refreshSecret,
    {
      algorithm: 'HS256',
      expiresIn: cfg.refreshTtl,
      issuer: cfg.issuer,
      audience: cfg.audience,
      subject: String(user.id),
      jwtid: jti,
    },
  );
}

function verifyAccessToken(token) {
  const cfg = getAuthConfig();
  let payload;
  try {
    payload = jwt.verify(token, cfg.accessSecret, {
      algorithms: ['HS256'],
      issuer: cfg.issuer,
      audience: cfg.audience,
    });
  } catch {
    throw authError(401, 'INVALID_TOKEN', 'Sesi tidak valid atau sudah kedaluwarsa.');
  }
  if (!payload || payload.typ !== 'access' || typeof payload.sub !== 'string') {
    throw authError(401, 'INVALID_TOKEN', 'Sesi tidak valid atau sudah kedaluwarsa.');
  }
  return payload;
}

function verifyRefreshToken(token, { ignoreExpiration = false } = {}) {
  const cfg = getAuthConfig();
  let payload;
  try {
    payload = jwt.verify(token, cfg.refreshSecret, {
      algorithms: ['HS256'],
      issuer: cfg.issuer,
      audience: cfg.audience,
      ignoreExpiration,
    });
  } catch {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }
  if (!payload || payload.typ !== 'refresh' || typeof payload.sub !== 'string' || typeof payload.family !== 'string') {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }
  return payload;
}

function requestMeta(meta = {}) {
  return {
    ip: typeof meta.ip === 'string' ? meta.ip.slice(0, 64) : null,
    userAgent: typeof meta.userAgent === 'string' ? meta.userAgent.slice(0, 255) : null,
  };
}

async function writeAudit({ user = null, username = null, action, meta = {}, metadata = null }) {
  const info = requestMeta(meta);
  try {
    await AuthAuditLog.create({
      user_id: user ? user.id : null,
      username: (username || (user && user.username) || null)?.toString().slice(0, 64) || null,
      action,
      ip_address: info.ip,
      user_agent: info.userAgent,
      metadata: metadata || null,
    });
  } catch (error) {
    // Audit tidak boleh membuat kegagalan login/refresh menjadi error 500.
    console.error('auth audit failed:', error.message);
  }
}

async function createRefreshRecord(user, cfg, { familyId, jti, token, meta }) {
  const info = requestMeta(meta);
  await RefreshToken.create({
    user_id: user.id,
    jti,
    family_id: familyId,
    token_hash: hashToken(token),
    expires_at: new Date(Date.now() + cfg.refreshTtlSeconds * 1000),
    ip_address: info.ip,
    user_agent: info.userAgent,
  });
}

async function issueSession(user, { familyId = null, meta = {}, auditAction = null, metadata = null } = {}) {
  const cfg = getAuthConfig();
  const jti = crypto.randomUUID();
  const family = familyId || crypto.randomUUID();
  const refreshToken = signRefreshToken(user, cfg, { jti, familyId: family });
  await createRefreshRecord(user, cfg, { familyId: family, jti, token: refreshToken, meta });
  const accessToken = signAccessToken(user, cfg);

  if (auditAction) {
    await writeAudit({ user, action: auditAction, meta, metadata });
  }

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_in: cfg.accessTtlSeconds,
    refresh_expires_in: cfg.refreshTtlSeconds,
    user: publicUser(user),
  };
}

async function login({ username, password }, meta = {}) {
  const normalized = normalizeUsername(username);
  const candidatePassword = typeof password === 'string' ? password : '';
  const user = normalized ? await User.findOne({ where: { username: normalized } }) : null;

  if (!user) {
    // Tetap jalankan verifikasi Argon2 agar waktu respons tidak membocorkan apakah username terdaftar.
    await verifyPassword(await getDummyHash(), candidatePassword);
    await writeAudit({ username: normalized, action: 'login_failed', meta, metadata: { reason: 'invalid_credentials' } });
    throw authError(401, 'INVALID_CREDENTIALS', 'Username atau password salah.');
  }

  const passwordValid = await verifyPassword(user.password_hash, candidatePassword);
  if (!passwordValid) {
    await writeAudit({ user, action: 'login_failed', meta, metadata: { reason: 'invalid_credentials' } });
    throw authError(401, 'INVALID_CREDENTIALS', 'Username atau password salah.');
  }

  if (user.status !== 'active') {
    await writeAudit({ user, action: 'login_failed', meta, metadata: { reason: 'account_inactive' } });
    throw authError(403, 'ACCOUNT_DISABLED', 'Akun sedang dinonaktifkan.');
  }

  await user.update({ last_login_at: new Date() });
  return issueSession(user, { meta, auditAction: 'login_success' });
}

async function revokeFamily(familyId) {
  await RefreshToken.update(
    { revoked_at: new Date() },
    { where: { family_id: familyId, revoked_at: null } },
  );
}

async function revokeAllUserSessions(userId) {
  await RefreshToken.update(
    { revoked_at: new Date() },
    { where: { user_id: userId, revoked_at: null } },
  );
}

async function handleRevokedRefresh(row, user, meta) {
  const cfg = getAuthConfig();
  const revokedAt = new Date(row.revoked_at).getTime();
  const inGraceWindow = Number.isFinite(revokedAt) && Date.now() - revokedAt <= cfg.rotateGraceSeconds * 1000;

  // Request paralel dari browser bisa memakai refresh token yang sama. Selama masa tenggang
  // rotasi, terbitkan sesi baru di family yang sama agar tidak memaksa logout — tetapi
  // hanya jika family masih punya sesi aktif. Setelah logout/password change semua sesi
  // aktif dicabut, sehingga token lama tidak boleh dihidupkan lagi lewat grace replay.
  if (row.replaced_by_jti && inGraceWindow) {
    const activeFamilyToken = await RefreshToken.findOne({
      where: { family_id: row.family_id, revoked_at: null },
      order: [['created_at', 'DESC']],
    });
    const hasActiveFamilySession = activeFamilyToken
      && new Date(activeFamilyToken.expires_at).getTime() > Date.now();
    if (hasActiveFamilySession) {
      return issueSession(user, {
        familyId: row.family_id,
        meta,
        auditAction: 'refresh_grace_replay',
        metadata: { original_jti: row.jti },
      });
    }
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }

  if (row.replaced_by_jti) {
    // Token yang sudah dirotasi dipakai lagi di luar masa tenggang: indikasi pencurian token.
    await revokeFamily(row.family_id);
    await User.increment('token_version', { where: { id: user.id } });
    await writeAudit({
      user,
      action: 'refresh_reuse_detected',
      meta,
      metadata: { family_id: row.family_id, reused_jti: row.jti },
    });
  } else {
    await writeAudit({ user, action: 'refresh_rejected', meta, metadata: { jti: row.jti } });
  }

  throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
}

async function refreshSession(rawToken, meta = {}) {
  if (typeof rawToken !== 'string' || !rawToken) {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }

  const payload = verifyRefreshToken(rawToken);
  const tokenHash = hashToken(rawToken);
  const row = await RefreshToken.findOne({ where: { jti: payload.jti } });
  if (!row || !safeHashEqual(row.token_hash, tokenHash)) {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }

  const user = await User.findByPk(row.user_id);
  if (!user || user.status !== 'active' || Number(payload.ver) !== Number(user.token_version)) {
    throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
  }

  if (row.revoked_at) {
    return handleRevokedRefresh(row, user, meta);
  }

  const cfg = getAuthConfig();
  const newJti = crypto.randomUUID();
  const newRefreshToken = signRefreshToken(user, cfg, { jti: newJti, familyId: row.family_id });
  const info = requestMeta(meta);
  let rotated = false;

  await sequelize.transaction(async (transaction) => {
    // Update bersyarat mencegah dua request paralel sama-sama merotasi token yang sama.
    const [affected] = await RefreshToken.update(
      { revoked_at: new Date(), replaced_by_jti: newJti },
      { where: { id: row.id, revoked_at: null }, transaction },
    );
    if (affected !== 1) return;

    await RefreshToken.create({
      user_id: user.id,
      jti: newJti,
      family_id: row.family_id,
      token_hash: hashToken(newRefreshToken),
      expires_at: new Date(Date.now() + cfg.refreshTtlSeconds * 1000),
      ip_address: info.ip,
      user_agent: info.userAgent,
    }, { transaction });
    rotated = true;
  });

  if (!rotated) {
    const fresh = await RefreshToken.findByPk(row.id);
    if (!fresh || !fresh.revoked_at) {
      throw authError(401, 'INVALID_REFRESH_TOKEN', 'Sesi telah berakhir. Silakan login kembali.');
    }
    return handleRevokedRefresh(fresh, user, meta);
  }

  await writeAudit({ user, action: 'refresh_success', meta, metadata: { family_id: row.family_id } });
  return {
    access_token: signAccessToken(user, cfg),
    refresh_token: newRefreshToken,
    token_type: 'Bearer',
    expires_in: cfg.accessTtlSeconds,
    refresh_expires_in: cfg.refreshTtlSeconds,
    user: publicUser(user),
  };
}

async function logout(rawToken, meta = {}) {
  if (typeof rawToken !== 'string' || !rawToken) return;
  let payload;
  try {
    payload = verifyRefreshToken(rawToken, { ignoreExpiration: true });
  } catch {
    return;
  }
  const row = await RefreshToken.findOne({ where: { jti: payload.jti } });
  if (!row || !safeHashEqual(row.token_hash, hashToken(rawToken))) return;
  await revokeFamily(row.family_id);
  const user = await User.findByPk(row.user_id);
  await writeAudit({ user, action: 'logout', meta, metadata: { family_id: row.family_id } });
}

async function getUserForMiddleware(userId) {
  return User.findByPk(userId);
}

async function changeUsername(userId, { username, current_password: currentPassword }, meta = {}) {
  const user = await User.findByPk(userId);
  if (!user || user.status !== 'active') {
    throw authError(401, 'UNAUTHORIZED', 'Sesi tidak valid.');
  }
  if (!(await verifyPassword(user.password_hash, typeof currentPassword === 'string' ? currentPassword : ''))) {
    throw authError(400, 'INVALID_CURRENT_PASSWORD', 'Password saat ini salah.');
  }

  const nextUsername = normalizeUsername(username);
  const usernameError = validateUsername(nextUsername);
  if (usernameError) throw authError(400, 'VALIDATION_ERROR', usernameError);
  if (nextUsername === user.username) {
    throw authError(400, 'USERNAME_UNCHANGED', 'Username baru sama dengan username saat ini.');
  }

  const existing = await User.findOne({ where: { username: nextUsername } });
  if (existing && existing.id !== user.id) {
    throw authError(409, 'USERNAME_TAKEN', 'Username sudah digunakan.');
  }

  const previousUsername = user.username;
  try {
    await user.update({ username: nextUsername });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      throw authError(409, 'USERNAME_TAKEN', 'Username sudah digunakan.');
    }
    throw error;
  }

  await writeAudit({
    user,
    action: 'username_changed',
    meta,
    metadata: { previous_username: previousUsername, new_username: nextUsername },
  });
  return publicUser(user);
}

async function changePassword(userId, { current_password: currentPassword, new_password: newPassword }, meta = {}) {
  const user = await User.findByPk(userId);
  if (!user || user.status !== 'active') {
    throw authError(401, 'UNAUTHORIZED', 'Sesi tidak valid.');
  }
  if (!(await verifyPassword(user.password_hash, typeof currentPassword === 'string' ? currentPassword : ''))) {
    throw authError(400, 'INVALID_CURRENT_PASSWORD', 'Password saat ini salah.');
  }

  const passwordError = validatePassword(newPassword, user.username);
  if (passwordError) throw authError(400, 'VALIDATION_ERROR', passwordError);
  if (await verifyPassword(user.password_hash, newPassword)) {
    throw authError(400, 'PASSWORD_UNCHANGED', 'Password baru tidak boleh sama dengan password saat ini.');
  }

  const passwordHash = await hashPassword(newPassword);
  const nextVersion = Number(user.token_version) + 1;
  await sequelize.transaction(async (transaction) => {
    await User.update(
      { password_hash: passwordHash, token_version: nextVersion, password_changed_at: new Date() },
      { where: { id: user.id }, transaction },
    );
    await RefreshToken.update(
      { revoked_at: new Date() },
      { where: { user_id: user.id, revoked_at: null }, transaction },
    );
  });

  await writeAudit({ user, action: 'password_changed', meta });
}

async function createUser({ username, name, role, password }, meta = {}) {
  const normalizedUsername = normalizeUsername(username);
  const normalizedName = normalizeName(name);
  const usernameError = validateUsername(normalizedUsername);
  if (usernameError) throw authError(400, 'VALIDATION_ERROR', `username: ${usernameError}`);
  const nameError = validateName(normalizedName);
  if (nameError) throw authError(400, 'VALIDATION_ERROR', `name: ${nameError}`);
  if (!isValidRole(role)) {
    throw authError(400, 'VALIDATION_ERROR', `role harus salah satu dari: ${ROLES.join(', ')}.`);
  }
  const passwordError = validatePassword(password, normalizedUsername);
  if (passwordError) throw authError(400, 'VALIDATION_ERROR', `password: ${passwordError}`);

  if (await User.findOne({ where: { username: normalizedUsername } })) {
    throw authError(409, 'USERNAME_TAKEN', 'Username sudah digunakan.');
  }

  const passwordHash = await hashPassword(password);
  let user;
  try {
    user = await User.create({
      username: normalizedUsername,
      name: normalizedName,
      role,
      password_hash: passwordHash,
      status: 'active',
    });
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      throw authError(409, 'USERNAME_TAKEN', 'Username sudah digunakan.');
    }
    throw error;
  }

  await writeAudit({ user, action: 'user_created', meta, metadata: { role } });
  return publicUser(user);
}

async function findUserByUsername(username) {
  const normalized = normalizeUsername(username);
  if (!normalized) throw authError(400, 'VALIDATION_ERROR', 'Username wajib diisi.');
  const user = await User.findOne({ where: { username: normalized } });
  if (!user) throw authError(404, 'USER_NOT_FOUND', `User "${normalized}" tidak ditemukan.`);
  return user;
}

async function resetUserPassword({ username, password }, meta = {}) {
  const user = await findUserByUsername(username);
  const passwordError = validatePassword(password, user.username);
  if (passwordError) throw authError(400, 'VALIDATION_ERROR', passwordError);

  const passwordHash = await hashPassword(password);
  const nextVersion = Number(user.token_version) + 1;
  await sequelize.transaction(async (transaction) => {
    await User.update(
      { password_hash: passwordHash, token_version: nextVersion, password_changed_at: new Date() },
      { where: { id: user.id }, transaction },
    );
    await RefreshToken.update(
      { revoked_at: new Date() },
      { where: { user_id: user.id, revoked_at: null }, transaction },
    );
  });
  await writeAudit({ user, action: 'password_reset_by_cli', meta });
  return publicUser(user);
}

async function setUserStatus({ username, status }, meta = {}) {
  if (!['active', 'inactive'].includes(status)) {
    throw authError(400, 'VALIDATION_ERROR', 'status harus active atau inactive.');
  }
  const user = await findUserByUsername(username);
  if (user.status === status) return publicUser(user);

  const nextVersion = status === 'inactive' ? Number(user.token_version) + 1 : Number(user.token_version);
  await sequelize.transaction(async (transaction) => {
    await User.update({ status, token_version: nextVersion }, { where: { id: user.id }, transaction });
    if (status === 'inactive') {
      await RefreshToken.update(
        { revoked_at: new Date() },
        { where: { user_id: user.id, revoked_at: null }, transaction },
      );
    }
  });
  await writeAudit({ user, action: status === 'inactive' ? 'user_disabled' : 'user_enabled', meta });
  return publicUser(user);
}

async function listUsers() {
  const users = await User.findAll({ order: [['username', 'ASC']] });
  return users.map((user) => ({
    ...publicUser(user),
    status: user.status,
    last_login_at: user.last_login_at,
    password_changed_at: user.password_changed_at,
    created_at: user.created_at,
  }));
}

module.exports = {
  ARGON2_OPTIONS,
  authError,
  hashPassword,
  verifyPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  login,
  refreshSession,
  logout,
  getUserForMiddleware,
  changeUsername,
  changePassword,
  createUser,
  resetUserPassword,
  setUserStatus,
  listUsers,
  publicUser,
};
