const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const controller = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const { normalizeUsername } = require('../utils/authValidation');

const router = express.Router();

function limiterHandler(message) {
  return (req, res) => {
    res.status(429).json({ success: false, code: 'TOO_MANY_ATTEMPTS', message });
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${normalizeUsername(req.body?.username) || '-'}`,
  handler: limiterHandler('Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.'),
});

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: limiterHandler('Terlalu banyak permintaan sesi. Coba lagi beberapa menit lagi.'),
});

router.post('/auth/login', loginLimiter, controller.login);
router.post('/auth/refresh', refreshLimiter, controller.refresh);
router.post('/auth/logout', controller.logout);
router.get('/auth/me', requireAuth, controller.me);
router.patch('/auth/me/username', requireAuth, controller.changeUsername);
router.post('/auth/me/password', requireAuth, controller.changePassword);

module.exports = router;
