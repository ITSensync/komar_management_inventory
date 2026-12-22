const express = require('express');
const controller = require('../controllers/stocktakeController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const siteEmployee = [requireAuth, requireRole('site_employee')];
const supervisorReadOnly = [requireAuth, requireRole('supervisor', 'site_employee')];

router.get('/mobile/stocktakes', ...supervisorReadOnly, controller.listSessions);
router.post('/mobile/stocktakes', ...siteEmployee, controller.createSession);
router.get('/mobile/stocktakes/:id', ...supervisorReadOnly, controller.getSession);
router.post('/mobile/stocktakes/:id/scans', ...siteEmployee, controller.scanSession);
router.post('/mobile/stocktakes/:id/submit', ...siteEmployee, controller.submitSession);

module.exports = router;
