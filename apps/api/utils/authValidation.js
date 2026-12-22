const ROLES = ['admin', 'supervisor', 'site_employee'];
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const NAME_MAX_LENGTH = 120;

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!username) return 'Username wajib diisi.';
  if (!USERNAME_PATTERN.test(username)) {
    return 'Username harus 3-32 karakter dan hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung.';
  }
  return null;
}

function validatePassword(password, username) {
  if (typeof password !== 'string' || password.length === 0) return 'Password wajib diisi.';
  if (password.length < PASSWORD_MIN_LENGTH) return `Password minimal ${PASSWORD_MIN_LENGTH} karakter.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Password maksimal ${PASSWORD_MAX_LENGTH} karakter.`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password harus mengandung minimal satu huruf dan satu angka.';
  }
  if (username && password.toLowerCase() === normalizeUsername(username)) {
    return 'Password tidak boleh sama dengan username.';
  }
  return null;
}

function normalizeName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function validateName(value) {
  const name = normalizeName(value);
  if (!name) return 'Nama wajib diisi.';
  if (name.length > NAME_MAX_LENGTH) return `Nama maksimal ${NAME_MAX_LENGTH} karakter.`;
  return null;
}

function isValidRole(role) {
  return ROLES.includes(role);
}

module.exports = {
  ROLES,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  normalizeUsername,
  validateUsername,
  validatePassword,
  normalizeName,
  validateName,
  isValidRole,
};
