const supervisorMonitoringService = require('../services/supervisorMonitoringService');

async function getDashboard(req, res, next) {
  try {
    res.json({ success: true, data: await supervisorMonitoringService.getDashboard() });
  } catch (error) { next(error); }
}

async function resolveTask(req, res, next) {
  try {
    const task = await supervisorMonitoringService.resolveTask(req.params.kind, req.params.referenceId, {
      resolvedBy: req.body?.resolved_by || null,
      note: req.body?.note || null,
    });
    res.status(201).json({ success: true, data: task, message: 'Tugas ditandai selesai.' });
  } catch (error) { next(error); }
}

module.exports = { getDashboard, resolveTask };
