const { Op, fn, col } = require('sequelize');
const {
  PoSession,
  PoSessionItem,
  PoPackPlan,
  Product,
  RfidTag,
  StocktakeSession,
  StocktakeSessionItem,
  StocktakeScanEvent,
  RfidLifecycleEvent,
  InventoryMovement,
  Rack,
  LabelPrintJob,
  SupervisorTaskResolution,
} = require('../models');

const notCancelled = { [Op.ne]: 'cancelled' };

function dateValue(row, fallback = null) {
  return row?.createdAt || row?.created_at || row?.submitted_at || fallback;
}

function activity(type, title, description, occurredAt, metadata = {}) {
  return { id: metadata.id || `${type}-${occurredAt}-${Math.random()}`, type, title, description, occurred_at: occurredAt, ...metadata };
}

function dateOnly(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addMonths(date, months) {
  const result = new Date(date);
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(date.getDate(), lastDay));
  return result;
}

function expiryStage(expiresOn, today) {
  const expiry = dateOnly(expiresOn);
  if (!expiry) return null;
  if (expiry < today) return 'expired';
  for (let months = 1; months <= 5; months += 1) {
    if (expiry <= addMonths(today, months)) return `${months}_month`;
  }
  return null;
}

async function skuStatus() {
  const products = await Product.findAll({
    attributes: ['id', 'sku', 'name', 'status', 'expiry_required'],
    order: [['sku', 'ASC']],
  });
  return products.map((product) => ({
    id: product.id,
    sku: product.sku,
    name: product.name,
    status: product.status,
    expiry_required: product.expiry_required,
  }));
}

function inventoryInclude() {
  return [
    { model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number', 'status', 'createdAt'] },
    {
      model: PoSessionItem,
      as: 'item',
      attributes: ['id', 'product_id', 'sku_snapshot', 'product_name_snapshot', 'base_unit_snapshot', 'expires_on'],
      include: [{ model: Product, as: 'product', attributes: ['id', 'sku', 'name', 'status', 'expiry_required'] }],
    },
    { model: Rack, as: 'currentRack', attributes: ['id', 'code', 'name'] },
  ];
}

async function placedInventory() {
  const plans = await PoPackPlan.findAll({
    where: { status: notCancelled, placement_status: 'placed', current_rack_id: { [Op.ne]: null }, rfid_tag_id: { [Op.ne]: null } },
    include: inventoryInclude(),
    order: [['createdAt', 'DESC']],
  });
  return plans.map((plan) => ({
    pack_plan_id: plan.id,
    pack_number: plan.sequence_number,
    units: plan.units,
    placement_status: plan.placement_status,
    expires_on: plan.item?.expires_on || null,
    rfid: plan.rfidTag ? { id: plan.rfidTag.id, number: plan.rfidTag.rfid_number, status: plan.rfidTag.status, registered_at: plan.rfidTag.createdAt } : null,
    product: plan.item ? {
      id: plan.item.product_id,
      sku: plan.item.sku_snapshot,
      name: plan.item.product_name_snapshot,
      base_unit: plan.item.base_unit_snapshot,
      catalog_status: plan.item.product?.status || null,
      expiry_required: Boolean(plan.item.product?.expiry_required),
    } : null,
    rack: plan.currentRack,
  }));
}

async function expiryNotifications() {
  const today = dateOnly(new Date());
  const plans = await PoPackPlan.findAll({
    where: { status: notCancelled, placement_status: { [Op.in]: ['unplaced', 'placed'] } },
    include: inventoryInclude(),
    order: [['createdAt', 'DESC']],
  });
  return plans.map((plan) => {
    const stage = expiryStage(plan.item?.expires_on, today);
    if (!stage) return null;
    const expiry = dateOnly(plan.item.expires_on);
    const days = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
    return {
      id: plan.id,
      stage,
      severity: stage === 'expired' ? 'high' : stage === '1_month' ? 'high' : 'medium',
      expires_on: plan.item.expires_on,
      days_until_expiry: days,
      rfid_number: plan.rfidTag?.rfid_number || null,
      sku: plan.item?.sku_snapshot || null,
      product_name: plan.item?.product_name_snapshot || null,
      rack: plan.currentRack,
      placement_status: plan.placement_status,
    };
  }).filter(Boolean).sort((a, b) => {
    if (a.stage === 'expired' && b.stage !== 'expired') return -1;
    if (a.stage !== 'expired' && b.stage === 'expired') return 1;
    return new Date(a.expires_on) - new Date(b.expires_on);
  });
}

async function summary() {
  const [activeSessions, completedSessions, activeItems, packs, tags, submittedStocktakes, draftStocktakes, rackRows, productRows] = await Promise.all([
    PoSession.count({ where: { status: 'active' } }),
    PoSession.count({ where: { status: 'completed' } }),
    PoSessionItem.count({ where: { status: notCancelled } }),
    PoPackPlan.findAll({
      where: { status: notCancelled },
      attributes: ['id', 'units', 'status', 'placement_status', 'rfid_tag_id', 'current_rack_id'],
    }),
    RfidTag.findAll({ attributes: ['id', 'status'] }),
    StocktakeSession.count({ where: { status: 'submitted' } }),
    StocktakeSession.count({ where: { status: 'draft' } }),
    Rack.findAll({ attributes: ['id', 'status'] }),
    Product.findAll({ attributes: ['id', 'status'] }),
  ]);

  const placedPacks = packs.filter((pack) => pack.placement_status === 'placed');
  const unplacedPacks = packs.filter((pack) => pack.placement_status === 'unplaced');
  const outboundPacks = packs.filter((pack) => pack.placement_status === 'outbound');
  const trashPacks = packs.filter((pack) => pack.placement_status === 'trash');
  const activeUnits = placedPacks.reduce((total, pack) => total + Number(pack.units || 0), 0);
  const occupiedRackIds = new Set(placedPacks.map((pack) => pack.current_rack_id).filter(Boolean));
  const activeProducts = productRows.filter((product) => product.status === 'active').length;
  const inactiveProducts = productRows.filter((product) => product.status === 'inactive').length;
  const activeRacks = rackRows.filter((rack) => rack.status === 'active').length;
  const inactiveRacks = rackRows.filter((rack) => rack.status === 'inactive').length;

  return {
    sessions: { active: activeSessions, completed: completedSessions },
    items: activeItems,
    packs: {
      total: packs.length,
      placed: placedPacks.length,
      unplaced: unplacedPacks.length,
      outbound: outboundPacks.length,
      trash: trashPacks.length,
      active_units: activeUnits,
    },
    rfid: Object.fromEntries(['available', 'assigned_to_po', 'attached', 'detach_pending', 'detached', 'inspection', 'retired'].map((status) => [status, tags.filter((tag) => tag.status === status).length])),
    stocktakes: { submitted: submittedStocktakes, draft: draftStocktakes },
    racks: activeRacks,
    rack_summary: {
      total: rackRows.length,
      active: activeRacks,
      inactive: inactiveRacks,
      occupied: occupiedRackIds.size,
      empty: Math.max(0, activeRacks - occupiedRackIds.size),
    },
    catalog: {
      total: productRows.length,
      active: activeProducts,
      inactive: inactiveProducts,
      with_stock: 0,
    },
  };
}

async function stocktakeExceptions() {
  const submitted = await StocktakeSession.findAll({
    where: { status: 'submitted' },
    order: [['submitted_at', 'DESC'], ['createdAt', 'DESC']],
    limit: 20,
  });
  const result = [];
  for (const session of submitted) {
    const items = await StocktakeSessionItem.findAll({ where: { stocktake_session_id: session.id } });
    const missing = items.filter((item) => item.result === 'missing').length;
    const changed = items.filter((item) => item.result === 'lifecycle_changed').length;
    const rejected = await StocktakeScanEvent.count({ where: { stocktake_session_id: session.id, status: 'rejected' } });
    if (missing || changed || rejected) {
      result.push({
        id: session.id,
        kind: 'stocktake_discrepancy',
        title: `Opname ${session.session_number} perlu ditinjau`,
        description: `${missing} barang tidak terbaca di lokasi yang seharusnya, ${changed} barang terdeteksi berpindah rak, ${rejected} RFID ditolak saat scan.`,
        severity: missing || changed ? 'high' : 'medium',
        status: 'submitted',
        occurred_at: session.submitted_at || dateValue(session),
        reference_id: session.id,
        session_number: session.session_number,
        counts: { missing, changed, rejected },
      });
    }
  }
  return result;
}

async function exceptions() {
  const [stocktakes, unplaced, rejectedScans] = await Promise.all([
    stocktakeExceptions(),
    PoPackPlan.findAll({
      where: { status: notCancelled, placement_status: 'unplaced', rfid_tag_id: { [Op.ne]: null } },
      include: [{ model: PoSessionItem, as: 'item', attributes: ['sku_snapshot', 'product_name_snapshot'] }],
      order: [['createdAt', 'ASC']],
      limit: 20,
    }),
    StocktakeScanEvent.findAll({ where: { status: 'rejected' }, order: [['observed_at', 'DESC']], limit: 10 }),
  ]);
  const result = [...stocktakes];
  result.push(...unplaced.slice(0, 10).map((pack) => ({
    id: pack.id,
    kind: 'pack_not_placed',
    title: `Paket ${pack.item?.product_name_snapshot || 'tanpa nama'} belum ditempatkan`,
    description: `${pack.item?.sku_snapshot || 'SKU tidak tersedia'} · paket #${pack.sequence_number}`,
    severity: 'medium',
    status: 'open',
    occurred_at: dateValue(pack),
    reference_id: pack.id,
  })));
  result.push(...rejectedScans.map((event) => ({
    id: event.id, kind: 'scan_rejected', title: `Scan RFID ${event.rfid_number} ditolak`,
    description: event.error_code || 'Scan ditolak oleh validasi opname.', severity: 'low', status: 'open',
    occurred_at: event.observed_at, reference_id: event.stocktake_session_id,
  })));
  return result.sort((a, b) => new Date(b.occurred_at || 0) - new Date(a.occurred_at || 0)).slice(0, 30);
}

async function activities() {
  const [lifecycleEvents, movements, stocktakes] = await Promise.all([
    RfidLifecycleEvent.findAll({
      include: [{ model: RfidTag, as: 'rfidTag', attributes: ['rfid_number'] }, { model: PoPackPlan, as: 'packPlan', attributes: ['sequence_number', 'label_code'], include: [{ model: PoSessionItem, as: 'item', attributes: ['sku_snapshot', 'product_name_snapshot'] }] }, { model: Rack, as: 'fromRack', attributes: ['code'] }, { model: Rack, as: 'toRack', attributes: ['code'] }],
      order: [['createdAt', 'DESC']], limit: 100,
    }),
    InventoryMovement.findAll({
      include: [{ model: RfidTag, as: 'rfidTag', attributes: ['rfid_number'] }, { model: PoPackPlan, as: 'packPlan', attributes: ['sequence_number', 'label_code'], include: [{ model: PoSessionItem, as: 'item', attributes: ['sku_snapshot', 'product_name_snapshot'] }] }, { model: Rack, as: 'fromRack', attributes: ['code'] }, { model: Rack, as: 'toRack', attributes: ['code'] }],
      order: [['createdAt', 'DESC']], limit: 100,
    }),
    StocktakeSession.findAll({ include: [{ model: StocktakeSessionItem, as: 'items', attributes: ['id', 'rfid_number_snapshot', 'pack_number_snapshot', 'label_code_snapshot', 'sku_snapshot', 'product_name_snapshot', 'result'] }], order: [['createdAt', 'DESC']], limit: 50 }),
  ]);
  const labels = { registered: 'RFID didaftarkan', assigned_to_pack: 'RFID dipasang ke paket', label_printed: 'Label dicetak', po_completed: 'PO selesai', placed: 'Paket ditempatkan', relocated: 'Paket direlokasi', stocktake_seen: 'RFID terlihat saat opname', stocktake_submitted: 'Opname selesai (final)', outbound: 'Paket outbound', trash: 'Paket masuk trash', available_for_reuse: 'RFID tersedia untuk digunakan ulang', retired: 'RFID dipensiunkan' };
  const stocktakeResultLabels = { pending: 'menunggu scan', matched: 'sesuai', missing: 'tidak terbaca', lifecycle_changed: 'berubah lokasi/status' };
  const items = lifecycleEvents.map((event) => activity('rfid_lifecycle', labels[event.event_type] || event.event_type, `${event.rfidTag?.rfid_number || 'RFID tidak diketahui'}${event.fromRack?.code || event.toRack?.code ? ` · ${event.fromRack?.code || '—'} → ${event.toRack?.code || '—'}` : ''}`, dateValue(event), { id: event.id, event_type: event.event_type, rfid_number: event.rfidTag?.rfid_number }));
  items.push(...movements.map((movement) => activity('movement', `Pergerakan ${movement.movement_type}`, `${movement.rfidTag?.rfid_number || 'RFID tidak diketahui'} · ${movement.fromRack?.code || '—'} → ${movement.toRack?.code || '—'}`, dateValue(movement), { id: movement.id, movement_type: movement.movement_type, rfid_number: movement.rfidTag?.rfid_number, source: movement.source }))); 
  items.push(...stocktakes.flatMap((session) => {
    const rows = session.items?.length ? session.items : [null];
    return rows.map((stocktakeItem) => activity(
      'stocktake',
      `${session.status === 'submitted' ? 'Opname selesai (final)' : 'Sesi opname dibuat'}${stocktakeItem ? ` · ${stocktakeResultLabels[stocktakeItem.result] || stocktakeItem.result}` : ''}`,
      '',
      session.submitted_at || dateValue(session),
      {
        id: stocktakeItem ? `${session.id}-${stocktakeItem.id}` : session.id,
        status: session.status,
        session_number: session.session_number,
        product_name: stocktakeItem?.product_name_snapshot || null,
        sku: stocktakeItem?.sku_snapshot || null,
        pack_number: stocktakeItem?.pack_number_snapshot || null,
        label_code: stocktakeItem?.label_code_snapshot || null,
        rfid_number: stocktakeItem?.rfid_number_snapshot || null,
        stocktake_result: stocktakeItem?.result || null,
      },
    ));
  }));
  lifecycleEvents.forEach((event, index) => {
    const item = items[index];
    item.product_name = event.packPlan?.item?.product_name_snapshot || null;
    item.sku = event.packPlan?.item?.sku_snapshot || null;
    item.pack_number = event.packPlan?.sequence_number || null;
    item.label_code = event.packPlan?.label_code || null;
    item.from_rack = event.fromRack?.code || null;
    item.to_rack = event.toRack?.code || null;
  });
  movements.forEach((movement, index) => {
    const item = items[lifecycleEvents.length + index];
    item.product_name = movement.packPlan?.item?.product_name_snapshot || null;
    item.sku = movement.packPlan?.item?.sku_snapshot || null;
    item.pack_number = movement.packPlan?.sequence_number || null;
    item.label_code = movement.packPlan?.label_code || null;
    item.from_rack = movement.fromRack?.code || null;
    item.to_rack = movement.toRack?.code || null;
  });
  return items.sort((a, b) => new Date(b.occurred_at || 0) - new Date(a.occurred_at || 0)).slice(0, 200);
}

async function stockByRack() {
  const plans = await PoPackPlan.findAll({
    where: { status: notCancelled, placement_status: 'placed', current_rack_id: { [Op.ne]: null } },
    include: [{ model: Rack, as: 'currentRack', attributes: ['id', 'code', 'name', 'status'] }],
    attributes: ['current_rack_id', 'units'],
  });
  const grouped = new Map();
  for (const plan of plans) {
    const rack = plan.currentRack;
    if (!rack) continue;
    const current = grouped.get(rack.id) || { rack: { id: rack.id, code: rack.code, name: rack.name, status: rack.status }, packs: 0, units: 0 };
    current.packs += 1;
    current.units += Number(plan.units || 0);
    grouped.set(rack.id, current);
  }
  return [...grouped.values()].sort((a, b) => b.units - a.units);
}

const severityRank = { danger: 0, warning: 1, info: 2 };

function daysBetween(value) {
  if (!value) return null;
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return null;
  return Math.max(0, Math.round((Date.now() - then.getTime()) / 86400000));
}

function shortNumber(value) {
  const text = String(value || '');
  return text.length > 10 ? `…${text.slice(-6)}` : text;
}

function formatDateId(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function attentionItem({
  id,
  title,
  subtitle = '',
  meta = [],
  badge = null,
  ageDays = null,
  expiresOn = null,
  href = null,
  productName = null,
  sku = null,
  packNumber = null,
  units = null,
  baseUnit = null,
  labelCode = null,
  rfidNumber = null,
  sessionNumber = null,
  rackCode = null,
}) {
  return {
    id: String(id),
    // Structured fields are the stable API contract for the supervisor task list.
    // The presentation fields below remain for older clients during the rollout.
    product_name: productName,
    sku,
    pack_number: packNumber,
    units,
    base_unit: baseUnit,
    label_code: labelCode,
    rfid_number: rfidNumber,
    session_number: sessionNumber,
    rack_code: rackCode,
    title,
    subtitle,
    meta: meta.filter(Boolean),
    badge,
    age_days: ageDays,
    expires_on: expiresOn || null,
    href,
  };
}

function group({ kind, category, severity, order, title, explanation, total, items, href }) {
  if (!total) return null;
  const severityValue = { high: 'danger', medium: 'warning', low: 'info' }[severity] || severity;
  return { kind, category, severity: severityValue, order, title, explanation, total, items: items.slice(0, 50), href };
}

function sortGroups(groups) {
  return groups.filter(Boolean).sort((a, b) => {
    const severityDiff = severityRank[a.severity] - severityRank[b.severity];
    return severityDiff !== 0 ? severityDiff : a.order - b.order;
  });
}

async function stocktakeGroups() {
  const [submitted, drafts, lastSubmitted, missingRows, changedRows, rejectedRows] = await Promise.all([
    StocktakeSession.findAll({
      where: { status: 'submitted' },
      attributes: ['id', 'session_number', 'session_date', 'submitted_at'],
      order: [['submitted_at', 'DESC'], ['createdAt', 'DESC']],
      limit: 100,
      raw: true,
    }),
    StocktakeSession.findAll({
      where: { status: 'draft' },
      attributes: ['id', 'session_number', 'session_date', 'createdAt'],
      order: [['createdAt', 'ASC']],
      limit: 100,
      raw: true,
    }),
    StocktakeSession.findOne({
      where: { status: 'submitted' },
      attributes: ['id', 'session_number', 'submitted_at'],
      order: [['submitted_at', 'DESC']],
      raw: true,
    }),
    StocktakeSessionItem.findAll({
      attributes: ['stocktake_session_id', [fn('COUNT', col('id')), 'total']],
      where: { result: 'missing' },
      group: ['stocktake_session_id'],
      raw: true,
    }),
    StocktakeSessionItem.findAll({
      attributes: ['stocktake_session_id', [fn('COUNT', col('id')), 'total']],
      where: { result: 'lifecycle_changed' },
      group: ['stocktake_session_id'],
      raw: true,
    }),
    StocktakeScanEvent.findAll({
      attributes: ['stocktake_session_id', [fn('COUNT', col('id')), 'total']],
      where: { status: 'rejected' },
      group: ['stocktake_session_id'],
      raw: true,
    }),
  ]);

  const toMap = (rows) => new Map(rows.map((row) => [row.stocktake_session_id, Number(row.total)]));
  const missing = toMap(missingRows);
  const changed = toMap(changedRows);
  const rejected = toMap(rejectedRows);

  const discrepancyItems = [];
  for (const session of submitted) {
    const missingCount = missing.get(session.id) || 0;
    const changedCount = changed.get(session.id) || 0;
    const rejectedCount = rejected.get(session.id) || 0;
    if (!missingCount && !changedCount && !rejectedCount) continue;
    discrepancyItems.push(attentionItem({
      id: session.id,
      title: `Laporan ${session.session_number}`,
      subtitle: `Opname ${formatDateId(session.session_date)}`,
      meta: [
        missingCount ? `${missingCount} barang tidak terbaca di lokasi yang seharusnya` : '',
        changedCount ? `${changedCount} barang beda rak` : '',
        rejectedCount ? `${rejectedCount} RFID ditolak saat scan` : '',
      ],
      badge: missingCount || changedCount ? 'Perlu dicek' : 'Scan gagal',
      ageDays: daysBetween(session.submitted_at),
      sessionNumber: session.session_number,
      href: `/app/supervisor/stocktakes/${session.id}`,
    }));
  }

  const draftItems = drafts.map((session) => attentionItem({
    id: session.id,
    title: `Opname ${session.session_number}`,
    subtitle: `Dibuat ${formatDateId(session.session_date)}`,
    meta: [`belum dikirim`, `${daysBetween(session.createdAt)} hari lalu`],
    badge: 'Belum dikirim',
    ageDays: daysBetween(session.createdAt),
    sessionNumber: session.session_number,
    href: null,
  }));

  const staleDays = lastSubmitted ? daysBetween(lastSubmitted.submitted_at) : null;

  return [
    group({
      kind: 'stocktake_discrepancy',
      category: 'risk',
      severity: 'high',
      order: 2,
      title: `${discrepancyItems.length} laporan opname perlu dicek`,
      explanation: 'Sesi opname sudah final, tetapi ada barang yang tidak terbaca, berpindah rak, atau scan ditolak. Cek tindak lanjutnya.',
      total: discrepancyItems.length,
      items: discrepancyItems,
      href: '/app/supervisor/tasks?kind=stocktake_discrepancy',
    }),
    group({
      kind: 'stocktake_draft',
      category: 'blocked',
      severity: 'low',
      order: 1,
      title: `${draftItems.length} opname belum dikirim`,
      explanation: 'Sesi opname masih draft dan belum final. Petugas masih bisa scan dari aplikasi mobile, lalu submit setelah selesai.',
      total: draftItems.length,
      items: draftItems,
      href: '/app/supervisor/tasks?kind=stocktake_draft',
    }),
    group({
      kind: 'stocktake_stale',
      category: 'blocked',
      severity: 'low',
      order: 2,
      title: 'Sudah lama tidak ada opname',
      explanation: 'Lebih dari 30 hari sejak opname final terakhir. Buat sesi opname baru dari aplikasi mobile untuk mencocokkan isi rak.',
      total: staleDays !== null && staleDays > 30 ? 1 : 0,
      items: staleDays !== null && staleDays > 30 ? [attentionItem({
        id: lastSubmitted.id,
        title: `Opname terakhir ${lastSubmitted.session_number}`,
        subtitle: `Dikirim ${formatDateId(lastSubmitted.submitted_at)}`,
        meta: [`${staleDays} hari lalu`],
        badge: `${staleDays} hari`,
        ageDays: staleDays,
        sessionNumber: lastSubmitted.session_number,
        href: null,
      })] : [],
      href: '/app/supervisor/tasks?kind=stocktake_stale',
    }),
  ];
}

async function packNotPlacedGroup() {
  const where = {
    status: notCancelled,
    placement_status: 'unplaced',
    rfid_tag_id: { [Op.ne]: null },
    [Op.or]: [{ label_printed_at: { [Op.not]: null } }, { status: 'label_printed' }],
  };
  const { count, rows } = await PoPackPlan.findAndCountAll({
    where,
    include: [
      { model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number'] },
      {
        model: PoSessionItem,
        as: 'item',
        attributes: ['id', 'sku_snapshot', 'product_name_snapshot', 'base_unit_snapshot', 'expires_on', 'po_session_id'],
        include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number'] }],
      },
    ],
    order: [['createdAt', 'ASC']],
    limit: 50,
    distinct: true,
  });

  const items = rows.map((plan) => {
    const item = plan.item;
    const ageDays = daysBetween(plan.assigned_at || plan.label_printed_at || plan.createdAt);
    return attentionItem({
      id: plan.id,
      title: item?.product_name_snapshot || 'Produk tanpa nama',
      subtitle: `${item?.sku_snapshot || 'kode tidak ada'} · Paket #${plan.sequence_number} · ${plan.units} ${item?.base_unit_snapshot || 'pcs'}`,
      meta: [
        plan.label_code ? `Label ${plan.label_code}` : '',
        plan.rfidTag ? `Tag RFID ${shortNumber(plan.rfidTag.rfid_number)}` : '',
        item?.session?.session_number || '',
        ageDays !== null ? `berlabel ${ageDays} hari lalu` : '',
      ],
      badge: 'Belum di rak',
      ageDays,
      expiresOn: item?.expires_on || null,
      productName: item?.product_name_snapshot || null,
      sku: item?.sku_snapshot || null,
      packNumber: plan.sequence_number,
      units: plan.units,
      baseUnit: item?.base_unit_snapshot || null,
      labelCode: plan.label_code || null,
      rfidNumber: plan.rfidTag?.rfid_number || null,
      sessionNumber: item?.session?.session_number || null,
      href: item?.session?.id ? `/app/admin/purchase-orders/${item.session.id}` : null,
    });
  });

  return group({
    kind: 'pack_not_placed',
    category: 'blocked',
      severity: 'medium',
      order: 1,
    title: `${count} paket sudah berlabel tapi belum masuk rak`,
    explanation: 'Barang sudah selesai diberi label dan tag RFID, tetapi belum ditempatkan ke rak.',
    total: count,
    items,
    href: '/app/supervisor/tasks?kind=pack_not_placed',
  });
}

async function purchaseOrderGroups() {
  const [itemRows, packRows] = await Promise.all([
    PoSessionItem.findAll({
      where: { status: { [Op.in]: ['pending_tags', 'labels_printed', 'ready_to_print'] } },
      include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number', 'status'] }],
      order: [['createdAt', 'ASC']],
      limit: 200,
    }),
    PoPackPlan.findAll({
      attributes: [
        'po_session_item_id',
        [fn('COUNT', col('id')), 'plans'],
        [fn('COUNT', col('rfid_tag_id')), 'tagged'],
        [fn('COUNT', col('label_printed_at')), 'printed'],
      ],
      where: { status: notCancelled },
      group: ['po_session_item_id'],
      raw: true,
    }),
  ]);

  const statsByItem = new Map(packRows.map((row) => [row.po_session_item_id, {
    plans: Number(row.plans || 0),
    tagged: Number(row.tagged || 0),
    printed: Number(row.printed || 0),
  }]));
  const activeItems = itemRows.filter((item) => item.session && item.session.status !== 'cancelled');

  const toItem = (item) => {
    const stats = statsByItem.get(item.id) || { plans: 0, tagged: 0, printed: 0 };
    const required = item.required_rfid_count || 0;
    const ageDays = daysBetween(item.createdAt);
    const labelState = stats.printed > 0
      ? `${stats.printed} label sudah dicetak`
      : stats.plans > 0
        ? 'label belum dicetak'
        : 'label belum dibuat';
    return attentionItem({
      id: item.id,
      title: item.product_name_snapshot,
      subtitle: `${item.sku_snapshot} · ${item.session?.session_number || 'sesi tidak diketahui'}`,
      meta: [
        `${stats.tagged} dari ${required} tag RFID`,
        labelState,
        ageDays !== null ? `dibuat ${ageDays} hari lalu` : '',
      ],
      badge: `${stats.tagged}/${required} tag`,
      ageDays,
      expiresOn: item.expires_on || null,
      productName: item.product_name_snapshot,
      sku: item.sku_snapshot,
      baseUnit: item.base_unit_snapshot,
      sessionNumber: item.session?.session_number || null,
      href: item.session?.id ? `/app/admin/purchase-orders/${item.session.id}` : null,
    });
  };

  const pending = activeItems.filter((item) => item.status === 'pending_tags' || item.status === 'labels_printed');
  const ready = activeItems.filter((item) => item.status === 'ready_to_print');

  return [
    group({
      kind: 'po_pending_rfid',
      category: 'blocked',
      severity: 'medium',
      order: 2,
      title: `${pending.length} pesanan belum lengkap tag RFID`,
      explanation: 'Pesanan masih menunggu scan tag RFID. Selama belum lengkap, label tidak bisa dicetak.',
      total: pending.length,
      items: pending.map(toItem),
      href: '/app/supervisor/tasks?kind=po_pending_rfid',
    }),
    group({
      kind: 'po_ready_to_print',
      category: 'blocked',
      severity: 'medium',
      order: 3,
      title: `${ready.length} pesanan siap dicetak labelnya`,
      explanation: 'Tag RFID sudah lengkap, tetapi label belum dicetak.',
      total: ready.length,
      items: ready.map(toItem),
      href: '/app/supervisor/tasks?kind=po_ready_to_print',
    }),
  ];
}

async function printFailureGroup() {
  const { count, rows } = await LabelPrintJob.findAndCountAll({
    where: { status: 'failed' },
    include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number'] }],
    order: [['createdAt', 'DESC']],
    limit: 20,
    distinct: true,
  });

  return group({
    kind: 'print_failed',
    category: 'blocked',
    severity: 'medium',
      order: 4,
    title: `${count} cetak label gagal`,
    explanation: 'Ada pekerjaan cetak yang gagal. Coba cetak ulang dari halaman pesanan.',
    total: count,
    items: rows.map((job) => attentionItem({
      id: job.id,
      title: job.session?.session_number || 'Pesanan',
      subtitle: `${job.label_count} label · format ${job.format || 'pdf'}`,
      meta: [`${daysBetween(job.createdAt)} hari lalu`, job.job_type === 'reprint' ? 'cetak ulang' : 'cetak awal'],
      badge: 'Gagal',
      ageDays: daysBetween(job.createdAt),
      sessionNumber: job.session?.session_number || null,
      href: `/app/admin/print-jobs/${job.id}`,
    })),
    href: '/app/supervisor/tasks?kind=print_failed',
  });
}

async function tagGroups() {
  const [detachRows, detachCount, inspectionRows, inspectionCount, detachMovements] = await Promise.all([
    RfidTag.findAll({ where: { status: 'detach_pending' }, attributes: ['id', 'rfid_number', 'updatedAt'], order: [['updatedAt', 'ASC']], limit: 50 }),
    RfidTag.count({ where: { status: 'detach_pending' } }),
    RfidTag.findAll({ where: { status: 'inspection' }, attributes: ['id', 'rfid_number', 'updatedAt'], order: [['updatedAt', 'ASC']], limit: 50 }),
    RfidTag.count({ where: { status: 'inspection' } }),
    InventoryMovement.findAll({
      where: { movement_type: 'outbound' },
      include: [{ model: Rack, as: 'fromRack', attributes: ['code'] }],
      order: [['createdAt', 'DESC']],
      limit: 100,
    }),
  ]);
  const movementByTag = new Map();
  for (const movement of detachMovements) {
    if (!movementByTag.has(movement.rfid_tag_id)) movementByTag.set(movement.rfid_tag_id, movement);
  }

  return [
    group({
      kind: 'tag_detach_pending',
      category: 'blocked',
      severity: 'medium',
      order: 5,
      title: `${detachCount} tag RFID perlu verifikasi manual`,
      explanation: 'Sistem menandai tag ini perlu diperiksa setelah barang keluar. Dashboard tidak memiliki sensor untuk memastikan tag masih menempel secara fisik.',
      total: detachCount,
      items: detachRows.map((tag) => attentionItem({
        id: tag.id,
        title: `Tag RFID ${shortNumber(tag.rfid_number)}`,
        subtitle: 'Periksa fisik setelah barang keluar',
        meta: [`sejak ${daysBetween(tag.updatedAt)} hari lalu`],
        badge: 'Verifikasi manual',
        ageDays: daysBetween(tag.updatedAt),
        rfidNumber: tag.rfid_number,
        rackCode: movementByTag.get(tag.id)?.fromRack?.code || null,
        href: '/app/admin/outbound-trash',
      })),
      href: '/app/supervisor/tasks?kind=tag_detach_pending',
    }),
    group({
      kind: 'tag_inspection',
      category: 'data',
      severity: 'low',
      order: 3,
      title: `${inspectionCount} tag RFID perlu diperiksa`,
      explanation: 'Tag ditandai perlu pemeriksaan fisik sebelum dipakai lagi.',
      total: inspectionCount,
      items: inspectionRows.map((tag) => attentionItem({
        id: tag.id,
        title: `Tag RFID ${shortNumber(tag.rfid_number)}`,
        subtitle: 'Menunggu pemeriksaan',
        meta: [`sejak ${daysBetween(tag.updatedAt)} hari lalu`],
        badge: 'Periksa',
        ageDays: daysBetween(tag.updatedAt),
        rfidNumber: tag.rfid_number,
        href: '/app/admin/tags',
      })),
      href: '/app/supervisor/tasks?kind=tag_inspection',
    }),
  ];
}

function expiryGroups(expiry) {
  const expired = expiry.filter((item) => item.stage === 'expired');
  const soon = expiry.filter((item) => item.stage !== 'expired');

  const toItem = (item) => attentionItem({
    id: item.id,
    title: item.product_name || 'Produk tanpa nama',
    subtitle: `${item.sku || 'kode tidak ada'} · ${item.rack?.code ? `Rak ${item.rack.code}` : 'Belum ditempatkan'}`,
    meta: [
      item.rfid_number ? `Tag RFID ${shortNumber(item.rfid_number)}` : '',
      `kedaluwarsa ${formatDateId(item.expires_on)}`,
      item.stage === 'expired' ? `lewat ${Math.abs(item.days_until_expiry)} hari` : `${item.days_until_expiry} hari lagi`,
    ],
    badge: item.stage === 'expired' ? 'Kedaluwarsa' : stageLabel(item.stage),
    expiresOn: item.expires_on,
    productName: item.product_name,
    sku: item.sku,
    rfidNumber: item.rfid_number,
    rackCode: item.rack?.code || null,
    href: '/app/supervisor/dashboard#kedaluwarsa',
  });

  return [
    group({
      kind: 'expiry_expired',
      category: 'risk',
      severity: 'high',
      order: 1,
      title: `${expired.length} paket sudah kedaluwarsa`,
      explanation: 'Barang lewat tanggal. Pisahkan dari stok layak jual agar tidak ikut terkirim.',
      total: expired.length,
      items: expired.map(toItem),
      href: '/app/supervisor/tasks?kind=expiry_expired',
    }),
    group({
      kind: 'expiry_soon',
      category: 'blocked',
      severity: 'low',
      order: 4,
      title: `${soon.length} paket mendekati kedaluwarsa`,
      explanation: 'Belum lewat tanggal, tetapi sudah masuk masa pengingat. Dahulukan saat barang keluar.',
      total: soon.length,
      items: soon.map(toItem),
      href: '/app/supervisor/tasks?kind=expiry_soon',
    }),
  ];
}

function stageLabel(stage) {
  const labels = {
    expired: 'Kedaluwarsa',
    '1_month': 'Kurang dari 1 bulan',
    '2_month': '1–2 bulan lagi',
    '3_month': '2–3 bulan lagi',
    '4_month': '3–4 bulan lagi',
    '5_month': '4–5 bulan lagi',
  };
  return labels[stage] || 'Mendekati kedaluwarsa';
}

async function expiryMissingGroup() {
  const { count, rows } = await PoPackPlan.findAndCountAll({
    where: { status: notCancelled, placement_status: { [Op.in]: ['placed', 'unplaced'] } },
    include: [
      {
        model: PoSessionItem,
        as: 'item',
        required: true,
        where: { expires_on: { [Op.is]: null } },
        attributes: ['id', 'sku_snapshot', 'product_name_snapshot', 'base_unit_snapshot', 'expires_on', 'po_session_id'],
        include: [
          { model: Product, as: 'product', required: true, where: { expiry_required: true }, attributes: ['id', 'sku', 'name'] },
          { model: PoSession, as: 'session', attributes: ['id', 'session_number'] },
        ],
      },
      { model: Rack, as: 'currentRack', attributes: ['id', 'code', 'name'] },
    ],
    order: [['createdAt', 'ASC']],
    limit: 50,
    distinct: true,
  });

  return group({
    kind: 'expiry_missing',
    category: 'data',
    severity: 'low',
      order: 5,
    title: `${count} paket belum diisi tanggal kedaluwarsa`,
    explanation: 'Produk ini wajib punya tanggal kedaluwarsa, tetapi datanya masih kosong.',
    total: count,
    items: rows.map((plan) => attentionItem({
      id: plan.id,
      title: plan.item?.product_name_snapshot || 'Produk tanpa nama',
      subtitle: `${plan.item?.sku_snapshot || 'kode tidak ada'} · Paket #${plan.sequence_number} · ${plan.units} ${plan.item?.base_unit_snapshot || 'pcs'}`,
      meta: [
        plan.currentRack?.code ? `Rak ${plan.currentRack.code}` : 'Belum ditempatkan',
        plan.item?.session?.session_number || '',
      ],
      badge: 'Tanggal kosong',
      ageDays: daysBetween(plan.createdAt),
      productName: plan.item?.product_name_snapshot || null,
      sku: plan.item?.sku_snapshot || null,
      packNumber: plan.sequence_number,
      units: plan.units,
      baseUnit: plan.item?.base_unit_snapshot || null,
      sessionNumber: plan.item?.session?.session_number || null,
      rackCode: plan.currentRack?.code || null,
      href: plan.item?.session?.id ? `/app/admin/purchase-orders/${plan.item.session.id}` : null,
    })),
    href: '/app/supervisor/tasks?kind=expiry_missing',
  });
}

function rackInactiveGroup(rackStock) {
  const rows = rackStock.filter((entry) => entry.rack.status === 'inactive');
  return group({
    kind: 'rack_inactive_stock',
    category: 'risk',
    severity: 'high',
      order: 3,
    title: `${rows.length} rak nonaktif masih berisi barang`,
    explanation: 'Rak sudah ditandai tidak dipakai, tetapi stoknya belum dipindahkan.',
    total: rows.length,
    items: rows.map((entry) => attentionItem({
      id: entry.rack.id,
      title: `Rak ${entry.rack.code}`,
      subtitle: entry.rack.name !== entry.rack.code ? entry.rack.name : 'Rak sudah tidak dipakai',
      meta: [`${entry.packs} paket`, `${entry.units} pcs`],
      badge: 'Nonaktif',
      rackCode: entry.rack.code,
      units: entry.units,
      baseUnit: 'pcs',
      href: '/app/admin/racks',
    })),
    href: '/app/supervisor/tasks?kind=rack_inactive_stock',
  });
}

function productInactiveGroup(inventory) {
  const grouped = new Map();
  for (const row of inventory) {
    if (row.product?.catalog_status !== 'inactive') continue;
    const key = row.product.id;
    const current = grouped.get(key) || { product: row.product, packs: 0, units: 0, racks: new Set() };
    current.packs += 1;
    current.units += Number(row.units || 0);
    if (row.rack?.code) current.racks.add(row.rack.code);
    grouped.set(key, current);
  }
  const rows = [...grouped.values()];
  return group({
    kind: 'product_inactive_stock',
    category: 'risk',
      severity: 'low',
      order: 6,
    title: `${rows.length} produk nonaktif masih ada stoknya`,
    explanation: 'Produk sudah dinonaktifkan di katalog, tetapi paketnya masih tersimpan di rak.',
    total: rows.length,
    items: rows.map((entry) => attentionItem({
      id: entry.product.id,
      title: entry.product.name,
      subtitle: entry.product.sku,
      meta: [`${entry.packs} paket`, `${entry.units} pcs`, [...entry.racks].join(', ')],
      badge: 'Nonaktif',
      productName: entry.product.name,
      sku: entry.product.sku,
      units: entry.units,
      baseUnit: 'pcs',
      rackCode: [...entry.racks].join(', ') || null,
      href: '/app/admin/katalog',
    })),
    href: '/app/supervisor/tasks?kind=product_inactive_stock',
  });
}

const scanErrorLabels = {
  RFID_NOT_REGISTERED: 'Tag RFID belum terdaftar',
  RFID_NOT_PLACED: 'Barang belum tercatat di rak',
  RFID_DATA_INCONSISTENT: 'Data tag tidak cocok dengan catatan',
  RFID_ACTION_ALREADY_COMPLETED: 'RFID milik barang sudah outbound atau trash',
  RFID_ALREADY_PLACED: 'Barang sudah pernah masuk rak',
  RFID_ALREADY_ASSIGNED_TO_PO: 'Tag sudah dipakai pesanan lain',
  RFID_NOT_AVAILABLE: 'Tag sedang tidak bisa dipakai',
  RFID_RETIRED: 'Tag sudah dipensiunkan',
  RFID_NOT_IN_SNAPSHOT: 'Tag tidak ada di daftar opname',
  RFID_DUPLICATE_IN_SESSION: 'Tag terbaca berulang di sesi ini',
  RFID_DUPLICATE_IN_ITEM: 'Tag terbaca berulang di barang ini',
  RFID_LOCATION_NOT_FOUND: 'Lokasi rak tidak ditemukan',
  RFID_ADMIN_NOT_READY: 'Data belum siap diproses',
};

async function rejectedScanGroup() {
  const rows = await StocktakeScanEvent.findAll({
    attributes: ['error_code', [fn('COUNT', col('id')), 'total']],
    where: { status: 'rejected' },
    group: ['error_code'],
    order: [[fn('COUNT', col('id')), 'DESC']],
    limit: 10,
    raw: true,
  });
  const total = rows.reduce((sum, row) => sum + Number(row.total), 0);
  return group({
    kind: 'scan_rejected',
    category: 'data',
    severity: 'low',
      order: 7,
    title: `${total} RFID ditolak saat opname`,
    explanation: 'RFID tidak masuk ke hasil opname. Periksa detail kodenya: tag bisa belum melalui Placement, sudah outbound/dibuang, tidak ada di snapshot sesi, terbaca ganda, atau lokasi rak tidak ditemukan.',
    total,
    items: rows.map((row) => attentionItem({
      id: row.error_code || 'tanpa-kode',
      title: scanErrorLabels[row.error_code] || 'Sebab lain, perlu dicek manual',
      subtitle: `Terjadi ${row.total} kali saat opname`,
      units: Number(row.total),
      meta: [row.error_code ? `Kode pemeriksaan: ${row.error_code}` : ''],
      badge: `${row.total}×`,
      href: '/app/supervisor/dashboard#kejadian',
    })),
    href: '/app/supervisor/tasks?kind=scan_rejected',
  });
}

async function stalePurchaseOrderGroup() {
  const cutoff = new Date(Date.now() - 7 * 86400000);
  const { count, rows } = await PoSession.findAndCountAll({
    where: { status: 'active', createdAt: { [Op.lt]: cutoff } },
    attributes: ['id', 'session_number', 'reference_number', 'createdAt'],
    order: [['createdAt', 'ASC']],
    limit: 20,
  });
  return group({
    kind: 'po_stale',
    category: 'blocked',
    severity: 'medium',
      order: 6,
    title: `${count} pesanan aktif terlalu lama`,
    explanation: 'Pesanan masih berjalan lebih dari 7 hari. Cek apakah ada langkah yang tertahan.',
    total: count,
    items: rows.map((session) => attentionItem({
      id: session.id,
      title: session.session_number,
      subtitle: session.reference_number || 'Tanpa nomor referensi',
      meta: [`dibuat ${daysBetween(session.createdAt)} hari lalu`],
      badge: `${daysBetween(session.createdAt)} hari`,
      ageDays: daysBetween(session.createdAt),
      sessionNumber: session.session_number,
      href: `/app/admin/purchase-orders/${session.id}`,
    })),
    href: '/app/supervisor/tasks?kind=po_stale',
  });
}

async function attention({ expiry, inventory, rackStock }) {
  const [stocktakes, packNotPlaced, purchaseOrders, printFailures, tags, expiryMissing, rejectedScans, stalePurchaseOrders] = await Promise.all([
    stocktakeGroups(),
    packNotPlacedGroup(),
    purchaseOrderGroups(),
    printFailureGroup(),
    tagGroups(),
    expiryMissingGroup(),
    rejectedScanGroup(),
    stalePurchaseOrderGroup(),
  ]);

  const groups = sortGroups([
    ...stocktakes,
    packNotPlaced,
    ...purchaseOrders,
    printFailures,
    ...tags.filter((tagGroup) => tagGroup && !['tag_detach_pending', 'tag_inspection'].includes(tagGroup.kind)),
    ...expiryGroups(expiry),
    expiryMissing,
    rackInactiveGroup(rackStock),
    productInactiveGroup(inventory),
    rejectedScans,
    stalePurchaseOrders,
  ]);

  const resolutions = await SupervisorTaskResolution.findAll({
    attributes: ['kind', 'reference_id'],
    raw: true,
  });
  const resolved = new Set(resolutions.map((row) => `${row.kind}:${row.reference_id}`));
  return groups.map((taskGroup) => {
    const items = taskGroup.items.filter((item) => !resolved.has(`${taskGroup.kind}:${item.id}`));
    if (!items.length) return null;
    const total = taskGroup.kind === 'scan_rejected'
      ? items.reduce((sum, item) => sum + Number(item.units || 1), 0)
      : items.length;
    return { ...taskGroup, total, items };
  }).filter(Boolean);
}

async function resolveTask(kind, referenceId, { resolvedBy = null, note = null } = {}) {
  if (!kind || !referenceId) {
    const error = new Error('Jenis dan nomor tugas wajib diisi.');
    error.status = 400;
    throw error;
  }
  const [resolution] = await SupervisorTaskResolution.findOrCreate({
    where: { kind: String(kind), reference_id: String(referenceId) },
    defaults: { resolved_by: resolvedBy, note },
  });
  return resolution;
}

function aggregateHistory(items) {
  const packs = new Map();
  for (const item of items) {
    const key = item.pack_plan_id || item.id;
    if (!packs.has(key)) packs.set(key, item);
  }
  const bySkuMap = new Map();
  let totalUnits = 0;
  for (const item of packs.values()) {
    const units = Number(item.units || 0);
    totalUnits += units;
    const sku = item.sku || null;
    const key = sku || '__tanpa_kode__';
    const current = bySkuMap.get(key) || {
      sku,
      product_name: item.product_name || null,
      base_unit: item.base_unit || null,
      packs: 0,
      units: 0,
    };
    current.packs += 1;
    current.units += units;
    bySkuMap.set(key, current);
  }
  return {
    total_packs: packs.size,
    total_units: totalUnits,
    by_sku: [...bySkuMap.values()].sort((a, b) => (a.sku || '').localeCompare(b.sku || '', 'id')),
    items,
  };
}

async function historyBlock() {
  const [movements, stocktakes] = await Promise.all([
    InventoryMovement.findAll({
      where: { movement_type: { [Op.in]: ['placement', 'relocation'] } },
      include: [
        {
          model: PoPackPlan,
          as: 'packPlan',
          attributes: ['id', 'sequence_number', 'units', 'label_code'],
          include: [{ model: PoSessionItem, as: 'item', attributes: ['sku_snapshot', 'product_name_snapshot', 'base_unit_snapshot'] }],
        },
        { model: RfidTag, as: 'rfidTag', attributes: ['rfid_number'] },
        { model: Rack, as: 'fromRack', attributes: ['code'] },
        { model: Rack, as: 'toRack', attributes: ['code'] },
      ],
      order: [['createdAt', 'DESC']],
      limit: 1000,
    }),
    StocktakeSession.findAll({
      attributes: ['id', 'session_number', 'status', 'submitted_at', 'createdAt'],
      include: [{
        model: StocktakeSessionItem,
        as: 'items',
        attributes: [
          'id', 'po_pack_plan_id', 'rfid_number_snapshot', 'pack_number_snapshot',
          'sku_snapshot', 'product_name_snapshot', 'base_unit_snapshot', 'units_snapshot',
          'result', 'expected_rack_code_snapshot', 'observed_rack_id', 'observed_at',
        ],
        include: [{ model: Rack, as: 'observedRack', attributes: ['code'] }],
      }],
      order: [['createdAt', 'DESC']],
      limit: 300,
    }),
  ]);

  const toMovementItem = (movement) => ({
    id: movement.id,
    pack_plan_id: movement.po_pack_plan_id,
    product_name: movement.packPlan?.item?.product_name_snapshot || null,
    sku: movement.packPlan?.item?.sku_snapshot || null,
    pack_number: movement.packPlan?.sequence_number || null,
    units: Number(movement.packPlan?.units || 0),
    base_unit: movement.packPlan?.item?.base_unit_snapshot || null,
    rfid_number: movement.rfidTag?.rfid_number || null,
    from_rack: movement.fromRack?.code || null,
    to_rack: movement.toRack?.code || null,
    occurred_at: dateValue(movement),
  });

  const placementItems = movements.filter((movement) => movement.movement_type === 'placement').map(toMovementItem);
  const relocationItems = movements.filter((movement) => movement.movement_type === 'relocation').map(toMovementItem);

  const stocktakeItems = stocktakes.flatMap((session) => (session.items || []).map((item) => ({
    id: item.id,
    pack_plan_id: item.po_pack_plan_id,
    product_name: item.product_name_snapshot || null,
    sku: item.sku_snapshot || null,
    pack_number: item.pack_number_snapshot || null,
    units: Number(item.units_snapshot || 0),
    base_unit: item.base_unit_snapshot || null,
    rfid_number: item.rfid_number_snapshot || null,
    session_status: session.status,
    session_number: session.session_number,
    stocktake_result: item.result || null,
    expected_rack: item.expected_rack_code_snapshot || null,
    observed_rack: item.observedRack?.code || null,
    occurred_at: session.submitted_at || dateValue(session),
  })));

  return {
    placement: aggregateHistory(placementItems),
    relocation: aggregateHistory(relocationItems),
    stocktake: aggregateHistory(stocktakeItems),
  };
}

async function getDashboard() {
  const [dashboard, exceptionItems, activityItems, rackStock, products, inventory, expiry, history] = await Promise.all([
    summary(),
    exceptions(),
    activities(),
    stockByRack(),
    skuStatus(),
    placedInventory(),
    expiryNotifications(),
    historyBlock(),
  ]);
  const attentionGroups = await attention({ expiry, inventory, rackStock });
  const productsWithStock = new Set(inventory.map((item) => item.product?.id).filter(Boolean));
  return {
    summary: { ...dashboard, catalog: { ...dashboard.catalog, with_stock: productsWithStock.size } },
    sku_status: products,
    placed_inventory: inventory,
    expiry_notifications: expiry,
    exceptions: exceptionItems,
    activities: activityItems,
    stock_by_rack: rackStock,
    attention: attentionGroups,
    history,
    generated_at: new Date().toISOString(),
  };
}

module.exports = { getDashboard, resolveTask };
