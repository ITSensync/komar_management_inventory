const authService = require('../services/authService');

function meta(req) {
  return {
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function handleError(res, next, error) {
  if (Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code || 'AUTH_ERROR',
      message: error.message,
    });
  }
  return next(error);
}

async function login(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await authService.login({
      username: req.body?.username,
      password: req.body?.password,
    }, meta(req));
    return res.json({ success: true, data });
  } catch (error) {
    return handleError(res, next, error);
  }
}

async function refresh(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await authService.refreshSession(req.body?.refresh_token, meta(req));
    return res.json({ success: true, data });
  } catch (error) {
    return handleError(res, next, error);
  }
}

async function logout(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    await authService.logout(req.body?.refresh_token, meta(req));
    return res.json({ success: true, data: null });
  } catch (error) {
    return next(error);
  }
}

async function me(req, res) {
  res.set('Cache-Control', 'no-store');
  return res.json({ success: true, data: { user: req.user } });
}

async function changeUsername(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await authService.changeUsername(req.user.id, {
      username: req.body?.username,
      current_password: req.body?.current_password,
    }, meta(req));
    return res.json({ success: true, data: { user } });
  } catch (error) {
    return handleError(res, next, error);
  }
}

async function changePassword(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    await authService.changePassword(req.user.id, {
      current_password: req.body?.current_password,
      new_password: req.body?.new_password,
    }, meta(req));
    return res.json({
      success: true,
      data: null,
      message: 'Password berhasil diubah. Silakan login kembali.',
    });
  } catch (error) {
    return handleError(res, next, error);
  }
}

module.exports = {
  login,
  refresh,
  logout,
  me,
  changeUsername,
  changePassword,
};
