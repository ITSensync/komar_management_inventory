const ADMIN_NOT_READY_MESSAGE = 'RFID belum didaftarkan Admin. Pastikan RFID sudah di-assign ke pack plan, label sudah dicetak, item PO sudah selesai, dan session PO sudah diselesaikan.';

const MISSING_STEP_LABELS = {
  rfid_not_assigned: 'RFID belum di-assign ke pack plan',
  labels_not_printed: 'label item belum dicetak',
  item_not_printed: 'item PO belum selesai',
  session_not_completed: 'session PO belum diselesaikan',
};

function adminReadiness(plan, tag) {
  const assigned = Boolean(plan && tag && plan.rfid_tag_id && plan.rfid_tag_id === tag.id);
  const labelsPrinted = Boolean(plan && (plan.label_printed_at || plan.status === 'label_printed'));
  const itemPrinted = Boolean(plan && plan.item && plan.item.status === 'printed');
  const sessionCompleted = Boolean(plan && plan.item && plan.item.session && plan.item.session.status === 'completed');

  const missingSteps = [];
  if (!assigned) missingSteps.push('rfid_not_assigned');
  if (!labelsPrinted) missingSteps.push('labels_not_printed');
  if (!itemPrinted) missingSteps.push('item_not_printed');
  if (!sessionCompleted) missingSteps.push('session_not_completed');

  return {
    eligible: assigned && labelsPrinted && itemPrinted && sessionCompleted,
    assigned,
    labels_printed: labelsPrinted,
    item_printed: itemPrinted,
    session_completed: sessionCompleted,
    missing_steps: missingSteps,
  };
}

function adminNotReadyMessage(readiness) {
  const missing = (readiness && readiness.missing_steps) || [];
  if (!missing.length) return ADMIN_NOT_READY_MESSAGE;
  const detail = missing
    .map((step) => MISSING_STEP_LABELS[step] || step.replaceAll('_', ' '))
    .join(', ');
  return `RFID belum siap: ${detail}. Selesaikan alur Admin terlebih dahulu.`;
}

function adminNotReadyError(rfidNumber, readiness) {
  return {
    rfid_number: rfidNumber,
    code: 'RFID_ADMIN_NOT_READY',
    error_code: 'RFID_ADMIN_NOT_READY',
    message: adminNotReadyMessage(readiness),
    missing_steps: (readiness && readiness.missing_steps) || [],
    admin_readiness: readiness,
  };
}

module.exports = {
  ADMIN_NOT_READY_MESSAGE,
  MISSING_STEP_LABELS,
  adminNotReadyError,
  adminNotReadyMessage,
  adminReadiness,
};
