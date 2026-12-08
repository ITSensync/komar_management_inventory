const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePlacementRequest, normalizeRelocationPreviewRequest } = require('../utils/placement');
const { normalizeInventoryActionRequest, normalizeInventoryPreviewRequest } = require('../utils/inventoryActions');
const { canClose, canPlace, canRelocate, canReuse } = require('../utils/rfidLifecycle');
const { normalizeRack } = require('../utils/racks');
const { ADMIN_NOT_READY_MESSAGE, adminReadiness, adminNotReadyError } = require('../utils/placementEligibility');

test('normalizes a mobile placement batch and RFID numbers', () => {
  const result = normalizePlacementRequest({
    rack_id: ' rack-id ',
    rfid_numbers: [' e280abc ', 'E280DEF'],
    client_request_id: ' mobile-request-1 ',
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.data, {
    rack_id: 'rack-id',
    rfid_numbers: ['E280ABC', 'E280DEF'],
    client_request_id: 'mobile-request-1',
  });
});

test('normalizes a relocation preview with a destination rack and no submission id', () => {
  const result = normalizeRelocationPreviewRequest({
    rack_id: ' target-rack ',
    rfid_numbers: [' e280abc ', 'E280DEF'],
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.data, {
    rack_id: 'target-rack',
    rfid_numbers: ['E280ABC', 'E280DEF'],
  });
});

test('requires RFID assignment, printed label, completed item, and completed PO session before placement', () => {
  const tag = { id: 7 };
  const basePlan = {
    rfid_tag_id: 7,
    status: 'tag_assigned',
    item: { status: 'printed', session: { status: 'completed' } },
  };

  assert.deepEqual(adminReadiness(basePlan, tag), {
    eligible: false,
    assigned: true,
    labels_printed: false,
    item_printed: true,
    session_completed: true,
    missing_steps: ['labels_not_printed'],
  });

  const readyPlan = {
    ...basePlan,
    status: 'label_printed',
    label_printed_at: new Date('2026-01-01T00:00:00Z'),
  };
  assert.deepEqual(adminReadiness(readyPlan, tag), {
    eligible: true,
    assigned: true,
    labels_printed: true,
    item_printed: true,
    session_completed: true,
    missing_steps: [],
  });

  const notReadyError = adminNotReadyError('E280ABC', adminReadiness(basePlan, tag));
  assert.equal(notReadyError.error_code, 'RFID_ADMIN_NOT_READY');
  assert.deepEqual(notReadyError.missing_steps, ['labels_not_printed']);
  assert.match(notReadyError.message, /label item belum dicetak/);
  assert.equal(ADMIN_NOT_READY_MESSAGE.startsWith('RFID belum'), true);
});

test('reports every missing Admin step for an unready RFID', () => {
  const readiness = adminReadiness({ rfid_tag_id: null, status: 'pending_tag' }, { id: 7 });

  assert.deepEqual(readiness.missing_steps, [
    'rfid_not_assigned',
    'labels_not_printed',
    'item_not_printed',
    'session_not_completed',
  ]);
  assert.equal(readiness.eligible, false);
});

test('rejects duplicate RFID numbers before a placement transaction', () => {
  const result = normalizePlacementRequest({
    rack_id: 'rack-id',
    rfid_numbers: ['E280ABC', 'e280abc'],
    client_request_id: 'mobile-request-1',
  });

  assert.equal(result.errors[0].code, 'duplicate_in_request');
  assert.equal(result.errors[0].field, 'rfid_numbers');
});

test('returns validation errors instead of throwing for invalid placement types', () => {
  const result = normalizePlacementRequest({ rack_id: 1, rfid_numbers: ['E280ABC'], client_request_id: 2 });

  assert.equal(result.errors.length, 2);
  assert.equal(result.errors[0].field, 'rack_id');
  assert.equal(result.errors[1].field, 'client_request_id');
});

test('normalizes a rack and prevents unknown fields', () => {
  const result = normalizeRack({ code: ' rak-01 ', name: ' Rak Susu ', unexpected: true });

  assert.equal(result.data.code, 'RAK-01');
  assert.equal(result.data.name, 'Rak Susu');
  assert.equal(result.errors[0].field, 'unexpected');
});

test('normalizes an outbound/trash action without a rack', () => {
  const result = normalizeInventoryActionRequest({
    rfid_numbers: [' e280abc '],
    client_request_id: ' terminal-action-1 ',
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.data, {
    rfid_numbers: ['E280ABC'],
    client_request_id: 'terminal-action-1',
  });
});

test('normalizes an outbound/trash preview without requiring an idempotency key', () => {
  const result = normalizeInventoryPreviewRequest({
    rfid_numbers: [' e280abc ', 'E280DEF'],
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.data, { rfid_numbers: ['E280ABC', 'E280DEF'] });
});

test('rejects duplicate RFID values before terminal preview', () => {
  const result = normalizeInventoryPreviewRequest({
    rfid_numbers: ['E280ABC', 'e280abc'],
  });

  assert.equal(result.errors[0].code, 'duplicate_in_request');
  assert.equal(result.errors[0].field, 'rfid_numbers');
});

test('enforces the RFID placement lifecycle states', () => {
  assert.equal(canPlace('unplaced'), true);
  assert.equal(canPlace('placed'), false);
  assert.equal(canRelocate('placed'), true);
  assert.equal(canRelocate('outbound'), false);
  assert.equal(canClose('placed'), true);
  assert.equal(canClose('trash'), false);
  assert.equal(canReuse('outbound'), true);
  assert.equal(canReuse('trash'), true);
  assert.equal(canReuse('placed'), false);
});
