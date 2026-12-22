const express = require('express');
const controller = require('../controllers/placementController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const siteEmployee = [requireAuth, requireRole('site_employee')];
const adminOrSiteEmployee = [requireAuth, requireRole('admin', 'site_employee')];

router.post('/mobile/placements/preview', ...siteEmployee, controller.previewPlacement);
router.post('/mobile/placements/relocation/preview', ...siteEmployee, controller.previewRelocation);
router.post('/mobile/placements', ...siteEmployee, controller.createPlacement);
router.post('/mobile/placements/relocation', ...siteEmployee, controller.createRelocation);
router.post('/mobile/placements/terminal-scan-sessions', ...adminOrSiteEmployee, controller.startTerminalScan);
router.post('/mobile/placements/outbound/preview', ...adminOrSiteEmployee, controller.previewOutbound);
router.post('/mobile/placements/outbound', ...adminOrSiteEmployee, controller.createOutbound);
router.post('/mobile/placements/trash/preview', ...adminOrSiteEmployee, controller.previewTrash);
router.post('/mobile/placements/trash', ...adminOrSiteEmployee, controller.createTrash);
router.get('/mobile/placements/history', ...adminOrSiteEmployee, controller.listPlacementHistory);

module.exports = router;
