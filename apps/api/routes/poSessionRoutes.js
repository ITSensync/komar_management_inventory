const express = require('express');
const controller = require('../controllers/poSessionController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const admin = [requireAuth, requireRole('admin')];

router.get('/po-sessions', ...admin, controller.listSessions);
router.post('/po-sessions', ...admin, controller.createSession);
router.get('/po-sessions/:id', ...admin, controller.getSession);
router.patch('/po-sessions/:id', ...admin, controller.updateSession);
router.post('/po-sessions/:id/cancel', ...admin, controller.cancelSession);
router.post('/po-sessions/:id/complete', ...admin, controller.completeSession);
router.post('/po-sessions/:id/items', ...admin, controller.addItem);
router.post('/po-sessions/:id/print-jobs', ...admin, controller.createSessionPrintJob);

router.patch('/po-session-items/:id', ...admin, controller.updateItem);
router.delete('/po-session-items/:id', ...admin, controller.deleteItem);
router.post('/po-session-items/:id/rfid-scans', ...admin, controller.scanRfidTags);
router.get('/po-session-items/:id/rfid-progress', ...admin, controller.getRfidProgress);
router.post('/po-session-items/:id/rfid-scan-sessions', ...admin, controller.startRfidScan);
router.get('/rfid-scan-sessions/:id', ...admin, controller.getRfidScanSession);
router.post('/rfid-scan-sessions/:id/stop', ...admin, controller.stopRfidScan);
router.post('/po-session-items/:id/print-jobs', ...admin, controller.createPrintJob);

router.delete('/po-pack-plans/:id/rfid', ...admin, controller.releaseRfid);
router.post('/po-pack-plans/:id/reprint', ...admin, controller.reprintLabel);

router.get('/print-jobs/:id', ...admin, controller.getPrintJob);
router.post('/print-jobs/:id/mark-printed', ...admin, controller.markPrintJobPrinted);

module.exports = router;
