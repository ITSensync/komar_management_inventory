const express = require('express');
const controller = require('../controllers/rackController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const admin = [requireAuth, requireRole('admin')];
const siteEmployee = [requireAuth, requireRole('site_employee')];

router.get('/mobile/racks', ...siteEmployee, (req, res, next) => {
  req.query.status = 'active';
  return controller.listRacks(req, res, next);
});
router.get('/racks', ...admin, controller.listRacks);
router.post('/racks', ...admin, controller.createRack);
router.get('/racks/:id', ...admin, controller.getRack);
router.patch('/racks/:id', ...admin, controller.updateRack);

module.exports = router;
