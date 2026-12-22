const { Op } = require('sequelize');
const {
  sequelize,
  Product,
  PoSession,
  PoSessionItem,
  PoPackPlan,
  RfidTag,
  Rack,
  InventoryMovement,
  RfidLifecycleEvent,
  LabelPrintJob,
  StocktakeSession,
  StocktakeSessionItem,
  StocktakeScanEvent,
} = require('../models');

const PREFIX = 'DEMO-';

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

function dateOnly(daysFromNow) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

async function ensureRack(code, name, status, transaction) {
  const [rack] = await Rack.findOrCreate({
    where: { code },
    defaults: { name, status, description: 'Rak data demo supervisor' },
    transaction,
  });
  return rack;
}

async function ensureProduct(base, transaction) {
  const sku = `${base.sku}-DEMO-INACTIVE`.slice(0, 100);
  const [product] = await Product.findOrCreate({
    where: { sku },
    defaults: {
      name: `${base.name} (Demo nonaktif)`,
      base_unit: base.base_unit,
      units_per_pack: base.units_per_pack,
      supplier_pack_units: base.supplier_pack_units || 1,
      supplier_pack_label: base.supplier_pack_label || 'pack',
      min_outbound_units: base.min_outbound_units,
      expiry_required: base.expiry_required,
      status: 'inactive',
    },
    transaction,
  });
  return product;
}

async function createSession(number, status, ageDays, transaction) {
  return PoSession.create({
    session_number: number,
    reference_number: `${PREFIX}REF-${number.slice(-8)}`,
    notes: 'Data demo untuk simulasi monitoring kepala gudang.',
    status,
    createdAt: daysAgo(ageDays),
    updatedAt: daysAgo(Math.max(0, ageDays - 1)),
  }, { transaction });
}

async function createItem(session, product, sequence, options, transaction) {
  const unitsPerPack = product.min_outbound_units || 1;
  const packCount = options.packCount || 1;
  return PoSessionItem.create({
    po_session_id: session.id,
    product_id: product.id,
    sku_snapshot: product.sku,
    product_name_snapshot: product.name,
    base_unit_snapshot: product.base_unit,
    ordered_supplier_pack_quantity: packCount,
    supplier_pack_units_snapshot: product.supplier_pack_units || 1,
    supplier_pack_label_snapshot: product.supplier_pack_label || 'pack',
    ordered_quantity: packCount * unitsPerPack,
    units_per_rfid_pack: unitsPerPack,
    min_outbound_units: unitsPerPack,
    expires_on: options.expiresOn ?? null,
    required_rfid_count: packCount,
    notes: `Data demo item ${sequence}.`,
    status: options.status || 'printed',
    createdAt: options.createdAt || daysAgo(10),
    updatedAt: options.updatedAt || daysAgo(1),
  }, { transaction });
}

async function createTag(number, status, ageDays, transaction) {
  return RfidTag.create({
    rfid_number: `${PREFIX}RFID-${String(number).padStart(4, '0')}`,
    status,
    createdAt: daysAgo(ageDays),
    updatedAt: daysAgo(ageDays),
  }, { transaction });
}

async function createPlan(item, sequence, options, transaction) {
  const tag = options.tag;
  const printedAt = options.printed === false ? null : daysAgo(options.printAgeDays ?? 9);
  const plan = await PoPackPlan.create({
    po_session_item_id: item.id,
    sequence_number: sequence,
    units: item.min_outbound_units,
    rfid_tag_id: tag ? tag.id : null,
    label_code: `${PREFIX}LBL-${item.id.slice(0, 8)}-${sequence}`,
    status: printedAt ? 'label_printed' : (tag ? 'tag_assigned' : 'pending_tag'),
    label_printed_at: printedAt,
    placement_status: options.placementStatus || 'unplaced',
    current_rack_id: options.rack?.id || null,
    assigned_at: tag ? daysAgo(options.assignAgeDays ?? 9) : null,
    createdAt: daysAgo(options.ageDays ?? 9),
    updatedAt: daysAgo(options.ageDays ?? 1),
  }, { transaction });

  if (options.movementType && tag) {
    await InventoryMovement.create({
      po_pack_plan_id: plan.id,
      rfid_tag_id: tag.id,
      movement_type: options.movementType,
      from_rack_id: options.fromRack?.id || null,
      to_rack_id: options.movementType === 'placement' ? options.rack?.id || null : null,
      performed_by: 'demo-seed',
      source: 'demo_seed',
      client_request_id: `${PREFIX}MOV-${plan.id}`,
      metadata: { demo: true },
      createdAt: daysAgo(options.movementAgeDays ?? 7),
      updatedAt: daysAgo(options.movementAgeDays ?? 7),
    }, { transaction });
    await RfidLifecycleEvent.create({
      rfid_tag_id: tag.id,
      cycle_number: 1,
      event_type: options.movementType === 'placement' ? 'placed' : options.movementType,
      po_pack_plan_id: plan.id,
      po_session_id: item.po_session_id,
      from_rack_id: options.fromRack?.id || null,
      to_rack_id: options.movementType === 'placement' ? options.rack?.id || null : null,
      source: 'demo_seed',
      metadata: { demo: true },
      createdAt: daysAgo(options.movementAgeDays ?? 7),
      updatedAt: daysAgo(options.movementAgeDays ?? 7),
    }, { transaction });
  }
  return plan;
}

async function seed() {
  await sequelize.authenticate();
  const existing = await PoSession.findOne({ where: { session_number: `${PREFIX}PO-PLACEMENT` } });
  if (existing) {
    console.log('Demo data already exists; nothing was added.');
    return;
  }

  await sequelize.transaction(async (transaction) => {
    const products = await Product.findAll({
      where: { status: 'active' },
      order: [['sku', 'ASC']],
      limit: 4,
      transaction,
    });
    if (products.length < 4) throw new Error('Minimal 4 produk aktif dibutuhkan di katalog sebelum seed demo.');

    const [rackA, rackB, rackInactive] = await Promise.all([
      ensureRack(`${PREFIX}RAK-001`, 'Rak demo utama', 'active', transaction),
      ensureRack(`${PREFIX}RAK-002`, 'Rak demo expiry', 'active', transaction),
      ensureRack(`${PREFIX}RAK-003`, 'Rak demo nonaktif', 'inactive', transaction),
    ]);
    const inactiveProduct = await ensureProduct(products[0], transaction);

    const placementSession = await createSession(`${PREFIX}PO-PLACEMENT`, 'active', 10, transaction);
    const expirySession = await createSession(`${PREFIX}PO-EXPIRY`, 'completed', 14, transaction);
    const dataSession = await createSession(`${PREFIX}PO-DATA`, 'active', 3, transaction);
    const outboundSession = await createSession(`${PREFIX}PO-OUTBOUND`, 'completed', 12, transaction);

    const placementItem = await createItem(placementSession, products[0], 1, { packCount: 4, expiresOn: dateOnly(25) }, transaction);
    const placedPlans = [];
    for (let index = 1; index <= 3; index += 1) {
      const tag = await createTag(index, 'assigned_to_po', 9, transaction);
      placedPlans.push(await createPlan(placementItem, index, { tag, rack: rackA, placementStatus: 'placed', movementType: 'placement' }, transaction));
    }
    const unplacedTag = await createTag(4, 'assigned_to_po', 8, transaction);
    await createPlan(placementItem, 4, { tag: unplacedTag, placementStatus: 'unplaced' }, transaction);

    const expiredItem = await createItem(expirySession, products[1], 2, { packCount: 2, expiresOn: dateOnly(-5) }, transaction);
    for (let index = 1; index <= 2; index += 1) {
      const tag = await createTag(10 + index, 'assigned_to_po', 13, transaction);
      await createPlan(expiredItem, index, { tag, rack: rackA, placementStatus: 'placed', movementType: 'placement' }, transaction);
    }

    const inactiveRackItem = await createItem(expirySession, products[2], 3, { packCount: 2, expiresOn: dateOnly(80) }, transaction);
    for (let index = 1; index <= 2; index += 1) {
      const tag = await createTag(20 + index, 'assigned_to_po', 12, transaction);
      await createPlan(inactiveRackItem, index, { tag, rack: rackInactive, placementStatus: 'placed', movementType: 'placement' }, transaction);
    }

    const missingExpiryItem = await createItem(dataSession, products[3], 4, { packCount: 2, expiresOn: null }, transaction);
    for (let index = 1; index <= 2; index += 1) {
      const tag = await createTag(30 + index, 'assigned_to_po', 4, transaction);
      await createPlan(missingExpiryItem, index, { tag, rack: rackA, placementStatus: 'placed', movementType: 'placement', movementAgeDays: 3 }, transaction);
    }

    const inactiveStockItem = await createItem(dataSession, inactiveProduct, 5, { packCount: 1, expiresOn: dateOnly(120) }, transaction);
    const inactiveStockTag = await createTag(40, 'assigned_to_po', 6, transaction);
    await createPlan(inactiveStockItem, 1, { tag: inactiveStockTag, rack: rackB, placementStatus: 'placed', movementType: 'placement', movementAgeDays: 5 }, transaction);

    const pendingTagItem = await createItem(dataSession, products[0], 6, { packCount: 3, status: 'pending_tags', expiresOn: dateOnly(45) }, transaction);
    const pendingTag = await createTag(50, 'assigned_to_po', 2, transaction);
    await createPlan(pendingTagItem, 1, { tag: pendingTag, printed: true, placementStatus: 'unplaced', ageDays: 2 }, transaction);

    const readyPrintItem = await createItem(dataSession, products[1], 7, { packCount: 2, status: 'ready_to_print', expiresOn: dateOnly(60) }, transaction);
    for (let index = 1; index <= 2; index += 1) {
      const tag = await createTag(60 + index, 'assigned_to_po', 1, transaction);
      await createPlan(readyPrintItem, index, { tag, printed: false, placementStatus: 'unplaced', ageDays: 1 }, transaction);
    }
    await LabelPrintJob.create({
      po_session_id: dataSession.id,
      po_session_item_id: readyPrintItem.id,
      job_type: 'initial',
      format: 'pdf',
      status: 'failed',
      label_count: 2,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    }, { transaction });

    const outboundItem = await createItem(outboundSession, products[2], 8, { packCount: 2, expiresOn: dateOnly(90) }, transaction);
    for (let index = 1; index <= 2; index += 1) {
      const tag = await createTag(70 + index, 'detach_pending', 8, transaction);
      await createPlan(outboundItem, index, { tag, fromRack: rackA, placementStatus: 'outbound', movementType: 'outbound', movementAgeDays: 6 }, transaction);
    }
    await createTag(80, 'inspection', 4, transaction);

    const draft = await StocktakeSession.create({
      session_number: `${PREFIX}OPNAME-DRAFT`,
      session_date: dateOnly(0),
      status: 'draft',
      notes: 'Draft opname demo.',
      createdAt: daysAgo(4),
      updatedAt: daysAgo(1),
    }, { transaction });
    const submitted = await StocktakeSession.create({
      session_number: `${PREFIX}OPNAME-SELISIH`,
      session_date: dateOnly(-1),
      status: 'submitted',
      notes: 'Opname demo dengan satu barang hilang dan satu scan gagal.',
      submitted_at: daysAgo(1),
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
    }, { transaction });
    const discrepancyPlan = placedPlans[0];
    const discrepancyTag = await RfidTag.findByPk(discrepancyPlan.rfid_tag_id, { transaction });
    await StocktakeSessionItem.create({
      stocktake_session_id: submitted.id,
      rfid_tag_id: discrepancyTag.id,
      po_pack_plan_id: discrepancyPlan.id,
      rfid_number_snapshot: discrepancyTag.rfid_number,
      pack_number_snapshot: discrepancyPlan.sequence_number,
      label_code_snapshot: discrepancyPlan.label_code,
      sku_snapshot: products[0].sku,
      product_name_snapshot: products[0].name,
      base_unit_snapshot: products[0].base_unit,
      units_snapshot: discrepancyPlan.units,
      expected_rack_id: rackA.id,
      expected_rack_code_snapshot: rackA.code,
      expected_rack_name_snapshot: rackA.name,
      observed_rack_id: null,
      observed_at: null,
      scan_count: 0,
      result: 'missing',
    }, { transaction });
    await StocktakeScanEvent.create({
      stocktake_session_id: submitted.id,
      stocktake_session_item_id: null,
      rfid_tag_id: discrepancyTag.id,
      event_id: `${PREFIX}SCAN-REJECTED-001`,
      rfid_number: discrepancyTag.rfid_number,
      observed_at: daysAgo(1),
      status: 'rejected',
      error_code: 'RFID_ACTION_ALREADY_COMPLETED',
      result: { demo: true },
    }, { transaction });

    // Keep the variable referenced so the seed output documents the created draft.
    if (!draft.id) throw new Error('Draft opname demo gagal dibuat.');
  });
  console.log('Demo supervisor data seeded successfully.');
}

seed().catch((error) => {
  console.error('Demo seed failed:', error.message);
  process.exitCode = 1;
}).finally(async () => {
  await sequelize.close();
});
