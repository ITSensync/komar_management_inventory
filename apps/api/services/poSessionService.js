const crypto = require('crypto');
const { Op, UniqueConstraintError } = require('sequelize');
const {
  sequelize,
  Product,
  PoSession,
  PoSessionItem,
  PoPackPlan,
  RfidTag,
  InventoryMovement,
  LabelPrintJob,
  LabelPrintItem,
  RfidScanSession,
} = require('../models');
const { normalizeRfidTags } = require('../utils/rfidTags');
const {
  calculateRepackPlan,
  deriveItemStatus,
  normalizePoSession,
  normalizePoSessionItem,
  normalizePrintFormat,
  packPlanIsComplete,
  planHasPrintedLabel,
  summarizePackPlans,
  validateExpiryRequirement,
} = require('../utils/poSessions');
const { evaluateRfidEligibility } = require('../utils/rfidEligibility');
const { recordRfidLifecycleEvent } = require('./rfidHistoryService');

function validationResult(errors) {
  return { status: 400, body: { success: false, message: 'Validation failed.', errors } };
}

function failure(status, message, errors) {
  return { status, body: { success: false, message, ...(errors ? { errors } : {}) } };
}

function labelCode() {
  return `LBL-${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
}

async function refreshItemStatus(itemId, transaction) {
  const item = await PoSessionItem.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!item) return null;
  const plans = await PoPackPlan.findAll({ where: { po_session_item_id: itemId }, transaction });
  const status = deriveItemStatus({ itemStatus: item.status, plans });
  if (status !== item.status) await item.update({ status }, { transaction });
  return { item, plans, status };
}

async function createSession(input) {
  const normalized = normalizePoSession(input);
  if (normalized.errors.length) return validationResult(normalized.errors);

  try {
    const session = await PoSession.create(normalized.data);
    return { status: 201, body: { success: true, data: session } };
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error;
    return failure(409, 'Session number is already registered.');
  }
}

async function listSessions() {
  return PoSession.findAll({
    include: [{ model: PoSessionItem, as: 'items', attributes: ['id', 'required_rfid_count', 'status'] }],
    order: [['createdAt', 'DESC']],
  });
}

async function getSessionById(id) {
  return PoSession.findByPk(id, {
    include: [{
      model: PoSessionItem,
      as: 'items',
      include: [{
        model: PoPackPlan,
        as: 'packPlans',
        include: [{ model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number', 'status'] }],
      }],
    }, {
      model: LabelPrintJob,
      as: 'labelPrintJobs',
      attributes: ['id', 'po_session_item_id', 'job_type', 'format', 'status', 'label_count', 'printed_at', 'createdAt'],
    }],
    order: [
      [{ model: PoSessionItem, as: 'items' }, 'createdAt', 'ASC'],
      [{ model: PoSessionItem, as: 'items' }, { model: PoPackPlan, as: 'packPlans' }, 'sequence_number', 'ASC'],
      [{ model: LabelPrintJob, as: 'labelPrintJobs' }, 'createdAt', 'DESC'],
    ],
  });
}

async function updateSession(id, input) {
  const session = await PoSession.findByPk(id);
  if (!session) return failure(404, 'PO session not found.');
  if (session.status !== 'active') {
    return failure(409, 'Only an active PO session can be changed.');
  }

  const normalized = normalizePoSession(input, session.toJSON());
  if (normalized.errors.length) return validationResult(normalized.errors);
  try {
    await session.update(normalized.data);
    return { status: 200, body: { success: true, data: session } };
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error;
    return failure(409, 'Session number is already registered.');
  }
}

async function addItem(sessionId, input) {
  const normalized = normalizePoSessionItem(input);
  if (normalized.errors.length) return validationResult(normalized.errors);

  return sequelize.transaction(async (transaction) => {
    const session = await PoSession.findByPk(sessionId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) return failure(404, 'PO session not found.');
    if (session.status !== 'active') {
      return failure(409, 'Items can only be added to an active PO session.');
    }

    const product = await Product.findByPk(normalized.data.product_id, { transaction });
    if (!product || product.status !== 'active') return failure(400, 'Product must be an active catalog product.');

    const expiryErrors = validateExpiryRequirement(product, normalized.data.expires_on);
    if (expiryErrors.length) return validationResult(expiryErrors);

    const calculation = calculateRepackPlan({
      orderedSupplierPackQuantity: normalized.data.ordered_supplier_pack_quantity,
      supplierPackUnits: product.supplier_pack_units,
      minOutboundUnits: product.min_outbound_units,
      baseUnit: product.base_unit,
    });
    if (calculation.errors.length) return validationResult(calculation.errors);
    const { ordered_quantity: orderedQuantity, required_rfid_count: requiredRfidCount } = calculation.data;
    const item = await PoSessionItem.create({
      po_session_id: session.id,
      product_id: product.id,
      sku_snapshot: product.sku,
      product_name_snapshot: product.name,
      base_unit_snapshot: product.base_unit,
      ordered_supplier_pack_quantity: normalized.data.ordered_supplier_pack_quantity,
      supplier_pack_units_snapshot: product.supplier_pack_units,
      supplier_pack_label_snapshot: product.supplier_pack_label,
      ordered_quantity: orderedQuantity,
      units_per_rfid_pack: product.min_outbound_units,
      min_outbound_units: product.min_outbound_units,
      expires_on: normalized.data.expires_on,
      required_rfid_count: requiredRfidCount,
      notes: normalized.data.notes,
    }, { transaction });

    await PoPackPlan.bulkCreate(Array.from({ length: requiredRfidCount }, (_, index) => ({
      po_session_item_id: item.id,
      sequence_number: index + 1,
      units: product.min_outbound_units,
      label_code: labelCode(),
    })), { transaction });
    return {
      status: 201,
      body: {
        success: true,
        data: item,
        required_rfid_count: requiredRfidCount,
        message: `${requiredRfidCount} RFID pack plans were created.`,
      },
    };
  });
}

async function updateItem(itemId, input) {
  const normalized = normalizePoSessionItem(input);
  if (normalized.errors.length) return validationResult(normalized.errors);

  return sequelize.transaction(async (transaction) => {
    const item = await PoSessionItem.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!item) return failure(404, 'PO session item not found.');
    const session = await PoSession.findByPk(item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.status !== 'active') {
      return failure(409, 'An item can only be changed in an active PO session.');
    }
    const printedLabelCount = await PoPackPlan.count({
      where: {
        po_session_item_id: item.id,
        [Op.or]: [{ label_printed_at: { [Op.not]: null } }, { status: 'label_printed' }],
      },
      transaction,
    });
    if (printedLabelCount) return failure(409, 'Labels have already been printed for this item. A printed item cannot be changed.');
    const assignedCount = await PoPackPlan.count({ where: { po_session_item_id: item.id, rfid_tag_id: { [Op.not]: null } }, transaction });
    if (assignedCount) return failure(409, 'Remove RFID assignments before changing this item.');

    const product = await Product.findByPk(normalized.data.product_id, { transaction });
    if (!product || product.status !== 'active') return failure(400, 'Product must be an active catalog product.');
    const expiryErrors = validateExpiryRequirement(product, normalized.data.expires_on);
    if (expiryErrors.length) return validationResult(expiryErrors);
    const calculation = calculateRepackPlan({
      orderedSupplierPackQuantity: normalized.data.ordered_supplier_pack_quantity,
      supplierPackUnits: product.supplier_pack_units,
      minOutboundUnits: product.min_outbound_units,
      baseUnit: product.base_unit,
    });
    if (calculation.errors.length) return validationResult(calculation.errors);
    const { ordered_quantity: orderedQuantity, required_rfid_count: requiredRfidCount } = calculation.data;

    await PoPackPlan.destroy({ where: { po_session_item_id: item.id }, transaction });
    await item.update({
      product_id: product.id,
      sku_snapshot: product.sku,
      product_name_snapshot: product.name,
      base_unit_snapshot: product.base_unit,
      ordered_supplier_pack_quantity: normalized.data.ordered_supplier_pack_quantity,
      supplier_pack_units_snapshot: product.supplier_pack_units,
      supplier_pack_label_snapshot: product.supplier_pack_label,
      ordered_quantity: orderedQuantity,
      units_per_rfid_pack: product.min_outbound_units,
      min_outbound_units: product.min_outbound_units,
      expires_on: normalized.data.expires_on,
      required_rfid_count: requiredRfidCount,
      notes: normalized.data.notes,
    }, { transaction });
    await PoPackPlan.bulkCreate(Array.from({ length: requiredRfidCount }, (_, index) => ({
      po_session_item_id: item.id,
      sequence_number: index + 1,
      units: product.min_outbound_units,
      label_code: labelCode(),
    })), { transaction });
    return { status: 200, body: { success: true, data: item, required_rfid_count: requiredRfidCount } };
  });
}

async function deleteItem(itemId) {
  return sequelize.transaction(async (transaction) => {
    const item = await PoSessionItem.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!item) return failure(404, 'PO session item not found.');
    const session = await PoSession.findByPk(item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.status !== 'active') {
      return failure(409, 'An item can only be deleted from an active PO session.');
    }
    const printedLabelCount = await PoPackPlan.count({
      where: {
        po_session_item_id: item.id,
        [Op.or]: [{ label_printed_at: { [Op.not]: null } }, { status: 'label_printed' }],
      },
      transaction,
    });
    if (printedLabelCount) return failure(409, 'Labels have already been printed for this item. A printed item cannot be deleted.');
    const assignedCount = await PoPackPlan.count({ where: { po_session_item_id: item.id, rfid_tag_id: { [Op.not]: null } }, transaction });
    if (assignedCount) return failure(409, 'Remove RFID assignments before deleting this item.');
    await PoPackPlan.destroy({ where: { po_session_item_id: item.id }, transaction });
    await item.destroy({ transaction });
    return { status: 200, body: { success: true, message: 'PO session item deleted successfully.' } };
  });
}

async function scanRfidTags(itemId, rfidTags, externalTransaction = null) {
  const normalized = normalizeRfidTags(rfidTags);
  if (normalized.error) return failure(400, normalized.error);
  const duplicateErrors = normalized.errors.filter((error) => error.code === 'duplicate_in_request');

  const execute = async (transaction) => {
    const item = await PoSessionItem.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!item) return failure(404, 'PO session item not found.');
    const session = await PoSession.findByPk(item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.status !== 'active' || ['printed', 'cancelled'].includes(item.status)) {
      return failure(409, 'RFID cannot be scanned for this PO session item.');
    }

    const allPlans = await PoPackPlan.findAll({
      where: { po_session_item_id: item.id },
      order: [['sequence_number', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const itemSummary = summarizePackPlans(allPlans);
    // The labels-first flow requires labels before the first scan. A partially
    // scanned legacy item is still allowed to continue so in-flight sessions do
    // not get stuck after this deployment.
    if (!itemSummary.all_labeled && itemSummary.assigned === 0) {
      return failure(409, "Print this item's labels before scanning RFID.", [{
        field: 'rfid_tags',
        code: 'LABELS_NOT_PRINTED',
        message: 'Labels must be printed before the first RFID scan for this item.',
      }]);
    }

    const plans = allPlans.filter((plan) => plan.status === 'pending_tag');
    const availablePlans = [...plans];
    const results = [];
    const errors = normalized.errors.filter((error) => error.code !== 'duplicate_in_request');
    let ignoredDuplicates = duplicateErrors.length;

    for (const scannedTag of normalized.tags) {
      let tag = await RfidTag.findOne({
        where: { rfid_number: scannedTag.rfid_number },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      let registeredNow = false;
      let existingPlan = tag ? await PoPackPlan.findOne({
        where: { rfid_tag_id: tag.id },
        include: [{
          model: PoSessionItem,
          as: 'item',
          attributes: ['id', 'po_session_id', 'product_name_snapshot'],
          include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number', 'status'] }],
        }],
        transaction,
        lock: transaction.LOCK.UPDATE,
      }) : null;
      let latestMovement = tag ? await InventoryMovement.findOne({
        where: { rfid_tag_id: tag.id },
        include: [{
          model: PoPackPlan,
          as: 'packPlan',
          attributes: ['id', 'po_session_item_id', 'placement_status'],
          include: [{
            model: PoSessionItem,
            as: 'item',
            attributes: ['id', 'po_session_id', 'product_name_snapshot'],
            include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number', 'status'] }],
          }],
        }],
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
        transaction,
      }) : null;

      // A reader can report the same tag again after the five-second gateway
      // debounce window. If it is already assigned to this exact item, treat
      // the event as a silent no-op instead of showing a failure to the admin.
      if (existingPlan && existingPlan.po_session_item_id === item.id) {
        ignoredDuplicates += 1;
        continue;
      }

      if (!availablePlans.length) {
        errors.push({ ...scannedTag, code: 'no_remaining_pack', message: 'This item already has all required RFID tags.' });
        continue;
      }

      if (!tag) {
        [tag, registeredNow] = await RfidTag.findOrCreate({
          where: { rfid_number: scannedTag.rfid_number },
          defaults: { status: 'available' },
          transaction,
        });
        await tag.reload({ transaction, lock: transaction.LOCK.UPDATE });
        if (registeredNow) {
          await recordRfidLifecycleEvent({
            rfid_tag_id: tag.id,
            event_type: 'registered',
            po_session_id: session.id,
            source: 'admin',
          }, { transaction });
        }
        if (!registeredNow) {
          existingPlan = await PoPackPlan.findOne({
            where: { rfid_tag_id: tag.id },
            include: [{
              model: PoSessionItem,
              as: 'item',
              attributes: ['id', 'po_session_id', 'product_name_snapshot'],
              include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number', 'status'] }],
            }],
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
          latestMovement = await InventoryMovement.findOne({
            where: { rfid_tag_id: tag.id },
            include: [{
              model: PoPackPlan,
              as: 'packPlan',
              attributes: ['id', 'po_session_item_id', 'placement_status'],
              include: [{
                model: PoSessionItem,
                as: 'item',
                attributes: ['id', 'po_session_id', 'product_name_snapshot'],
                include: [{ model: PoSession, as: 'session', attributes: ['id', 'session_number', 'status'] }],
              }],
            }],
            order: [['createdAt', 'DESC'], ['id', 'DESC']],
            transaction,
          });
          if (existingPlan && existingPlan.po_session_item_id === item.id) {
            ignoredDuplicates += 1;
            continue;
          }
        }
      }

      const eligibility = evaluateRfidEligibility({
        tag,
        existingPlan,
        latestMovement,
        targetItemId: item.id,
        targetSessionId: session.id,
      });
      if (!eligibility.eligible) {
        errors.push({ ...scannedTag, ...eligibility });
        continue;
      }

      const plan = availablePlans.shift();

      try {
        await tag.update({ status: 'assigned_to_po' }, { transaction });
      } catch (error) {
        if (!(error instanceof UniqueConstraintError)) throw error;
        availablePlans.unshift(plan);
        errors.push({ ...scannedTag, code: 'RFID_ALREADY_ASSIGNED_TO_PO', message: 'RFID sudah dipakai oleh request lain. Silakan scan ulang dengan UID lain.' });
        continue;
      }

      const labelWasPrinted = planHasPrintedLabel(plan);
      await plan.update({
        rfid_tag_id: tag.id,
        // In the labels-first flow the label already exists when the tag is
        // scanned, so the pack moves directly to `label_printed`. The legacy
        // scan-first flow still uses `tag_assigned` until the print job is done.
        status: labelWasPrinted ? 'label_printed' : 'tag_assigned',
        assigned_at: new Date(),
      }, { transaction });
      await recordRfidLifecycleEvent({
        rfid_tag_id: tag.id,
        event_type: 'assigned_to_pack',
        po_pack_plan_id: plan.id,
        po_session_id: session.id,
        source: 'admin',
      }, { transaction });
      if (labelWasPrinted) {
        await recordRfidLifecycleEvent({
          rfid_tag_id: tag.id,
          event_type: 'label_printed',
          po_pack_plan_id: plan.id,
          po_session_id: session.id,
          source: 'admin',
        }, { transaction });
      }
      results.push({
        ...scannedTag,
        id: tag.id,
        pack_plan_id: plan.id,
        pack_number: plan.sequence_number,
        label_code: plan.label_code,
        registered_now: registeredNow,
        code: registeredNow ? 'RFID_REGISTERED_AND_ASSIGNED' : 'RFID_ASSIGNED',
      });
    }

    const refreshedPlans = await PoPackPlan.findAll({ where: { po_session_item_id: item.id }, transaction });
    const refreshedSummary = summarizePackPlans(refreshedPlans);
    const pendingCount = refreshedPlans.filter((plan) => plan.status === 'pending_tag').length;
    const itemStatus = deriveItemStatus({ itemStatus: item.status, plans: refreshedPlans });
    if (itemStatus !== item.status) await item.update({ status: itemStatus }, { transaction });
    const status = results.length > 0 ? 201 : errors.length > 0 ? 409 : ignoredDuplicates > 0 ? 200 : 400;
    return {
      status,
      body: {
        success: results.length > 0 || ignoredDuplicates > 0,
        total_requested: Array.isArray(rfidTags) ? rfidTags.length : 0,
        total_assigned: results.length,
        total_errors: errors.length,
        ignored_duplicates: ignoredDuplicates,
        remaining_rfid_count: pendingCount,
        labels_printed: refreshedSummary.all_labeled,
        item_status: itemStatus,
        results,
        errors,
      },
    };
  };

  return externalTransaction ? execute(externalTransaction) : sequelize.transaction(execute);
}

async function getRfidProgress(itemId) {
  const item = await PoSessionItem.findByPk(itemId);
  if (!item) return null;
  const plans = await PoPackPlan.findAll({ where: { po_session_item_id: item.id } });
  const summary = summarizePackPlans(plans);
  return {
    po_session_item_id: item.id,
    required_rfid_count: item.required_rfid_count,
    assigned_rfid_count: summary.assigned,
    remaining_rfid_count: Math.max(item.required_rfid_count - summary.assigned, 0),
    label_printed_count: summary.labeled,
    all_labels_printed: summary.all_labeled,
    status: item.status,
  };
}

async function releaseRfid(planId) {
  return sequelize.transaction(async (transaction) => {
    const plan = await PoPackPlan.findByPk(planId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!plan) return failure(404, 'PO pack plan not found.');
    if (!plan.rfid_tag_id) return failure(400, 'This pack plan has no RFID assignment.');
    const item = await PoSessionItem.findByPk(plan.po_session_item_id, { transaction });
    const session = await PoSession.findByPk(item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.status !== 'active') return failure(409, 'RFID can only be released from an active PO session.');

    const tag = await RfidTag.findByPk(plan.rfid_tag_id, { transaction, lock: transaction.LOCK.UPDATE });
    await tag.update({ status: 'available' }, { transaction });
    // Labels are generic and stay attached to the pack plan. Releasing a tag
    // therefore only clears the RFID assignment; the item remains label-ready
    // (or returns to pending labels when nothing was printed yet).
    await plan.update({ rfid_tag_id: null, status: 'pending_tag', assigned_at: null }, { transaction });
    await refreshItemStatus(plan.po_session_item_id, transaction);

    const printItems = await LabelPrintItem.findAll({ where: { po_pack_plan_id: plan.id }, attributes: ['label_print_job_id'], transaction });
    if (printItems.length) {
      await LabelPrintJob.update({ status: 'cancelled' }, {
        where: { id: { [Op.in]: printItems.map((printItem) => printItem.label_print_job_id) }, status: 'generated' },
        transaction,
      });
    }
    return { status: 200, body: { success: true, message: 'RFID assignment released successfully.' } };
  });
}

async function createSessionPrintJob(sessionId, input) {
  const format = normalizePrintFormat(input && input.format);
  if (format.errors.length) return validationResult(format.errors);
  return sequelize.transaction(async (transaction) => {
    const session = await PoSession.findByPk(sessionId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) return failure(404, 'PO session not found.');
    if (session.status !== 'active') return failure(409, 'Labels can only be generated for an active PO session.');

    const plans = await PoPackPlan.findAll({
      where: {
        // Only pack plans whose labels have not been printed yet. Items added
        // after a first batch are picked up by the next batch automatically.
        label_printed_at: null,
        status: { [Op.ne]: 'cancelled' },
      },
      include: [
        {
          model: PoSessionItem,
          as: 'item',
          where: { po_session_id: session.id },
          required: true,
        },
        { model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number'] },
      ],
      transaction,
    });
    if (!plans.length) {
      return failure(409, 'All labels for this PO session have already been printed.');
    }

    // Print labels in a stable item-then-pack order so the physical stack is
    // easy to separate before the admin pastes the labels onto RFID tags.
    // Group by product/SKU first so all labels for one product stay together.
    plans.sort((left, right) => (
      String(left.item.product_name_snapshot || '').localeCompare(String(right.item.product_name_snapshot || ''))
      || String(left.item.sku_snapshot || '').localeCompare(String(right.item.sku_snapshot || ''))
      || String(left.item.createdAt).localeCompare(String(right.item.createdAt))
      || left.po_session_item_id.localeCompare(right.po_session_item_id)
      || left.sequence_number - right.sequence_number
    ));

    const job = await createPrintJobForPlans({
      session,
      plans,
      format: format.data,
      jobType: 'initial',
      poSessionItemId: null,
      transaction,
    });

    // A single session batch supersedes older unprinted item jobs so the admin
    // cannot accidentally print the same generic labels twice.
    await LabelPrintJob.update({ status: 'cancelled' }, {
      where: {
        po_session_id: session.id,
        status: 'generated',
        id: { [Op.ne]: job.id },
      },
      transaction,
    });
    return { status: 201, body: { success: true, data: job, label_count: plans.length } };
  });
}

async function createPrintJob(itemId, input) {
  const format = normalizePrintFormat(input && input.format);
  if (format.errors.length) return validationResult(format.errors);
  return sequelize.transaction(async (transaction) => {
    const item = await PoSessionItem.findByPk(itemId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!item) return failure(404, 'PO session item not found.');
    const session = await PoSession.findByPk(item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (session.status !== 'active') return failure(409, 'Labels can only be generated for an active PO session.');
    const plans = await PoPackPlan.findAll({
      where: { po_session_item_id: item.id, status: { [Op.ne]: 'cancelled' } },
      include: [
        { model: PoSessionItem, as: 'item' },
        { model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number'] },
      ],
      order: [['sequence_number', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!plans.length) return failure(409, 'This PO session item has no pack plans.');

    // Creating the initial job is idempotent for an item. The item row is
    // locked above, so concurrent requests are serialized and cannot create
    // duplicate initial jobs. Reprints intentionally use a separate endpoint
    // and continue to create a new job with job_type="reprint".
    const existingInitialJob = await LabelPrintJob.findOne({
      where: {
        po_session_item_id: item.id,
        job_type: 'initial',
        status: { [Op.in]: ['generated', 'printed'] },
      },
      order: [['createdAt', 'DESC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (existingInitialJob) {
      const existingJob = await getPrintJobInTransaction(existingInitialJob.id, transaction);
      return {
        status: 200,
        body: {
          success: true,
          data: existingJob,
          reused: true,
          message: 'The existing initial print job was returned.',
        },
      };
    }

    const unprintedPlans = plans.filter((plan) => !planHasPrintedLabel(plan));
    if (!unprintedPlans.length) {
      return failure(409, 'All labels for this item have already been printed.');
    }

    const job = await createPrintJobForPlans({
      session,
      plans: unprintedPlans,
      format: format.data,
      jobType: 'initial',
      poSessionItemId: item.id,
      transaction,
    });
    return { status: 201, body: { success: true, data: job } };
  });
}

async function reprintLabel(planId, input) {
  const format = normalizePrintFormat(input && input.format);
  if (format.errors.length) return validationResult(format.errors);
  return sequelize.transaction(async (transaction) => {
    const plan = await PoPackPlan.findByPk(planId, {
      include: [
        { model: PoSessionItem, as: 'item' },
        { model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number'] },
      ],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!plan) return failure(404, 'PO pack plan not found.');
    if (!planHasPrintedLabel(plan)) return failure(409, 'A label must be printed before it can be reprinted.');
    const session = await PoSession.findByPk(plan.item.po_session_id, { transaction, lock: transaction.LOCK.UPDATE });
    const job = await createPrintJobForPlans({
      session,
      plans: [plan],
      format: format.data,
      jobType: 'reprint',
      poSessionItemId: plan.po_session_item_id,
      transaction,
    });
    return { status: 201, body: { success: true, data: job } };
  });
}

async function getPrintJob(jobId) {
  return LabelPrintJob.findByPk(jobId, {
    include: [{
      model: LabelPrintItem,
      as: 'items',
      include: [{
        model: PoPackPlan,
        as: 'packPlan',
        include: [{ model: RfidTag, as: 'rfidTag', attributes: ['id', 'rfid_number'] }],
      }],
    }],
    order: [[{ model: LabelPrintItem, as: 'items' }, 'sort_order', 'ASC'], [{ model: LabelPrintItem, as: 'items' }, 'id', 'ASC']],
  });
}

async function markPrintJobPrinted(jobId) {
  return sequelize.transaction(async (transaction) => {
    const job = await LabelPrintJob.findByPk(jobId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!job) return failure(404, 'Label print job not found.');
    if (job.status === 'cancelled' || job.status === 'failed') return failure(409, 'This label print job cannot be marked as printed.');
    if (job.status === 'printed') return { status: 200, body: { success: true, data: job } };

    const printItems = await LabelPrintItem.findAll({
      where: { label_print_job_id: job.id },
      order: [['sort_order', 'ASC'], ['id', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const planIds = printItems.map((printItem) => printItem.po_pack_plan_id);
    const plans = await PoPackPlan.findAll({ where: { id: { [Op.in]: planIds } }, transaction, lock: transaction.LOCK.UPDATE });
    const printedAt = new Date();
    for (const plan of plans) {
      if (plan.status === 'cancelled') continue;
      const labelWasPrinted = planHasPrintedLabel(plan);
      await plan.update({
        // The label now exists. Only a pack that already has an RFID can move
        // all the way to `label_printed`; untagged packs stay pending until scan.
        label_printed_at: plan.label_printed_at || printedAt,
        status: plan.rfid_tag_id ? 'label_printed' : plan.status,
      }, { transaction });
      if (plan.rfid_tag_id && !labelWasPrinted) {
        await recordRfidLifecycleEvent({
          rfid_tag_id: plan.rfid_tag_id,
          event_type: 'label_printed',
          po_pack_plan_id: plan.id,
          po_session_id: job.po_session_id,
          source: 'admin',
        }, { transaction });
      }
    }
    await job.update({ status: 'printed', printed_at: printedAt }, { transaction });

    const itemIds = [...new Set(plans.map((plan) => plan.po_session_item_id))];
    for (const itemId of itemIds) await refreshItemStatus(itemId, transaction);
    return { status: 200, body: { success: true, data: job } };
  });
}

async function cancelSession(sessionId) {
  const result = await sequelize.transaction(async (transaction) => {
    const session = await PoSession.findByPk(sessionId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) return failure(404, 'PO session not found.');
    if (session.status === 'cancelled') return { status: 200, body: { success: true, data: session } };
    if (session.status === 'completed') return failure(409, 'A completed PO session cannot be cancelled.');
    const printed = await PoPackPlan.count({
      include: [{ model: PoSessionItem, as: 'item', where: { po_session_id: session.id }, attributes: [] }],
      where: {
        [Op.or]: [
          { status: 'label_printed' },
          { label_printed_at: { [Op.not]: null } },
        ],
      },
      transaction,
    });
    if (printed) return failure(409, 'A session with printed labels cannot be cancelled automatically.');

    const sessionItems = await PoSessionItem.findAll({ where: { po_session_id: session.id }, attributes: ['id'], transaction });
    const sessionItemIds = sessionItems.map((item) => item.id);
    const activeScanSessions = await RfidScanSession.findAll({
      where: { po_session_item_id: { [Op.in]: sessionItemIds }, status: { [Op.in]: ['starting', 'active'] } },
      attributes: ['id', 'reader_code'],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const plans = await PoPackPlan.findAll({
      include: [{ model: PoSessionItem, as: 'item', where: { po_session_id: session.id }, attributes: [] }],
      where: { rfid_tag_id: { [Op.not]: null } },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const tagIds = plans.map((plan) => plan.rfid_tag_id);
    if (tagIds.length) await RfidTag.update({ status: 'available' }, { where: { id: { [Op.in]: tagIds } }, transaction });
    await PoPackPlan.update({ rfid_tag_id: null, status: 'cancelled', assigned_at: null }, {
      where: { po_session_item_id: { [Op.in]: sessionItemIds } },
      transaction,
    });
    await RfidScanSession.update({ status: 'stopped', stopped_at: new Date() }, {
      where: { po_session_item_id: { [Op.in]: sessionItemIds }, status: { [Op.in]: ['starting', 'active'] } },
      transaction,
    });
    await PoSessionItem.update({ status: 'cancelled' }, { where: { id: { [Op.in]: sessionItemIds } }, transaction });
    await LabelPrintJob.update({ status: 'cancelled' }, { where: { po_session_id: session.id, status: 'generated' }, transaction });
    await session.update({ status: 'cancelled' }, { transaction });
    return {
      status: 200,
      body: { success: true, data: session },
      stopCommands: activeScanSessions.map((scanSession) => ({ readerCode: scanSession.reader_code, scanSessionId: scanSession.id })),
    };
  });
  if (result.stopCommands && result.stopCommands.length) {
    const { sendToReader } = require('./readerSocketService');
    for (const command of result.stopCommands) sendToReader(command.readerCode, { type: 'reader.stop', scan_session_id: command.scanSessionId });
  }
  return { status: result.status, body: result.body };
}

async function completeSession(sessionId) {
  return sequelize.transaction(async (transaction) => {
    const session = await PoSession.findByPk(sessionId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) return failure(404, 'PO session not found.');
    if (session.status === 'completed') return { status: 200, body: { success: true, data: session } };
    if (session.status === 'cancelled') return failure(409, 'A cancelled PO session cannot be completed.');

    const items = await PoSessionItem.findAll({
      where: { po_session_id: session.id, status: { [Op.ne]: 'cancelled' } },
      attributes: ['id', 'status', 'product_name_snapshot'],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!items.length) {
      return failure(409, 'A PO session must have at least one item before it can be completed.');
    }
    const plans = await PoPackPlan.findAll({
      include: [{ model: PoSessionItem, as: 'item', where: { po_session_id: session.id }, attributes: ['id'] }],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const plansByItem = new Map();
    for (const plan of plans) {
      if (!plansByItem.has(plan.po_session_item_id)) plansByItem.set(plan.po_session_item_id, []);
      plansByItem.get(plan.po_session_item_id).push(plan);
    }

    const incomplete = [];
    for (const item of items) {
      const itemPlans = (plansByItem.get(item.id) || []).filter((plan) => plan.status !== 'cancelled');
      const summary = summarizePackPlans(itemPlans);
      const derivedStatus = deriveItemStatus({ itemStatus: item.status, plans: itemPlans });
      const missing = [];
      if (!summary.total) missing.push('no_pack_plans');
      if (!summary.all_labeled) missing.push('labels_not_printed');
      if (!summary.all_assigned) missing.push('rfid_not_assigned');
      if (itemPlans.length && !itemPlans.every(packPlanIsComplete)) missing.push('pack_plan_not_ready');
      if (derivedStatus !== 'printed') missing.push('item_not_printed');

      if (missing.length) {
        incomplete.push({
          po_session_item_id: item.id,
          product_name: item.product_name_snapshot,
          code: 'PO_ITEM_NOT_READY',
          missing_steps: missing,
        });
      } else if (derivedStatus !== item.status) {
        await item.update({ status: derivedStatus }, { transaction });
      }
    }
    if (incomplete.length) {
      return failure(409, 'All labels must be printed and all RFID must be assigned before the PO session can be completed.', incomplete);
    }

    await session.update({ status: 'completed' }, { transaction });
    for (const plan of plans) {
      if (!plan.rfid_tag_id || plan.status === 'cancelled') continue;
      await recordRfidLifecycleEvent({
        rfid_tag_id: plan.rfid_tag_id,
        event_type: 'po_completed',
        po_pack_plan_id: plan.id,
        po_session_id: session.id,
        source: 'admin',
      }, { transaction });
    }
    return { status: 200, body: { success: true, data: session } };
  });
}

async function createPrintJobForPlans({ session, plans, format, jobType, poSessionItemId = null, transaction }) {
  if (!plans.length) throw new Error('A label print job requires at least one pack plan.');
  const job = await LabelPrintJob.create({
    po_session_id: session.id,
    // Session-wide batch jobs deliberately have no item id; per-item initial
    // and reprint jobs keep their item reference for traceability.
    po_session_item_id: poSessionItemId,
    job_type: jobType,
    format,
    label_count: plans.length,
  }, { transaction });
  const items = [];
  for (const plan of plans) {
    const item = plan.item;
    if (!item) throw new Error('Pack plan is missing its PO session item.');
    const printVersion = (await LabelPrintItem.count({ where: { po_pack_plan_id: plan.id }, transaction })) + 1;
    items.push({
      label_print_job_id: job.id,
      po_pack_plan_id: plan.id,
      print_version: printVersion,
      // The caller sorts `plans`; persist that position so the API and the
      // browser print page always render the same order.
      sort_order: items.length + 1,
      label_snapshot: {
        session_number: session.session_number,
        sku: item.sku_snapshot,
        product_name: item.product_name_snapshot,
        base_unit: item.base_unit_snapshot,
        units: plan.units,
        pack_number: plan.sequence_number,
        expiry_date: item.expires_on,
        // Labels are generic: RFID may not exist yet when labels are printed
        // before the scan phase.
        rfid_uid: plan.rfidTag ? plan.rfidTag.rfid_number : null,
        label_code: plan.label_code,
      },
    });
  }
  await LabelPrintItem.bulkCreate(items, { transaction });
  return getPrintJobInTransaction(job.id, transaction);
}

function getPrintJobInTransaction(jobId, transaction) {
  return LabelPrintJob.findByPk(jobId, {
    include: [{ model: LabelPrintItem, as: 'items' }],
    order: [[{ model: LabelPrintItem, as: 'items' }, 'sort_order', 'ASC'], [{ model: LabelPrintItem, as: 'items' }, 'id', 'ASC']],
    transaction,
  });
}

module.exports = {
  addItem,
  cancelSession,
  completeSession,
  createPrintJob,
  createSession,
  createSessionPrintJob,
  deleteItem,
  getPrintJob,
  getRfidProgress,
  getSessionById,
  listSessions,
  markPrintJobPrinted,
  releaseRfid,
  reprintLabel,
  scanRfidTags,
  updateItem,
  updateSession,
};
