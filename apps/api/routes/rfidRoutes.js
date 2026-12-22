const express = require('express');
const router = express.Router();
const rfidController = require('../controllers/rfidController');
const { requireAuth, requireRole } = require('../middleware/auth');

const admin = [requireAuth, requireRole('admin')];
const adminOrSupervisor = [requireAuth, requireRole('admin', 'supervisor')];

router.get('/rfid', ...admin, rfidController.listTags);
router.post('/rfid', ...admin, rfidController.registerTags);
router.get('/rfid/:id/history', ...adminOrSupervisor, rfidController.getTagHistory);
router.get('/rfid/:id', ...admin, rfidController.getTag);
router.delete('/rfid/:id', ...admin, rfidController.removeTag);

module.exports = router;
