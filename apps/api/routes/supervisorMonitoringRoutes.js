const express = require('express');
const controller = require('../controllers/supervisorMonitoringController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Supervisor hanya boleh membaca monitoring dan menyelesaikan task.
// Admin sengaja tidak diberi akses ke area supervisor.
const supervisor = [requireAuth, requireRole('supervisor')];

router.get('/supervisor/monitoring', ...supervisor, controller.getDashboard);
router.post('/supervisor/tasks/:kind/:referenceId/resolve', ...supervisor, controller.resolveTask);

module.exports = router;
