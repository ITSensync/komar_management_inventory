const { sequelize, RfidTag, InventoryMovement, RfidLifecycleEvent, LabelPrintItem, SupervisorTaskResolution, User, RefreshToken, AuthAuditLog } = require('../models');
const { DataTypes } = require('sequelize');

const alter = process.argv.includes('--alter');

async function syncDatabase() {
  try {
    await sequelize.authenticate();
    if (alter) await migratePoSessionStatuses();
    // Add `label_print_items.sort_order` before sync/index creation so an
    // existing installation can create the new model index safely.
    await migrateLabelPrintItemOrderSchema();
    await sequelize.sync({ alter });
    await migratePoLabelFlowSchema();
    await migrateRfidScanSessionSchema();
    await migratePlacementSchema();
    await migrateRfidLifecycleHistory();
    await migrateSupervisorTaskResolutionSchema();
    await migrateAuthSchema();
    if (alter) await migrateLegacyPoRepackFields();
    console.log(`Database schema ${alter ? 'updated' : 'created'} successfully.`);
  } catch (error) {
    console.error('Database schema sync failed:', error.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

async function migrateSupervisorTaskResolutionSchema() {
  // Keep this explicit because existing deployments use a non-altering sync;
  // the table must still be created when task resolution is introduced later.
  await SupervisorTaskResolution.sync();
}

async function migrateAuthSchema() {
  // Tabel auth baru; aman dijalankan berulang dengan sync non-alter.
  await User.sync();
  await RefreshToken.sync();
  await AuthAuditLog.sync();
}

async function migrateRfidLifecycleHistory() {
  // Existing installations already have movement history but no lifecycle
  // events. Seed only tags without events so this remains safe on every run.
  const tags = await RfidTag.findAll();
  for (const tag of tags) {
    const existingEvent = await RfidLifecycleEvent.findOne({ where: { rfid_tag_id: tag.id } });
    if (existingEvent) continue;

    await RfidLifecycleEvent.create({
      rfid_tag_id: tag.id,
      cycle_number: 1,
      event_type: 'registered',
      source: 'legacy_backfill',
      createdAt: tag.createdAt,
      updatedAt: tag.updatedAt,
      metadata: { reason: 'backfilled_from_existing_rfid_tag' },
    });

    const movements = await InventoryMovement.findAll({
      where: { rfid_tag_id: tag.id },
      order: [['createdAt', 'ASC'], ['id', 'ASC']],
    });
    let cycle = 1;
    for (const movement of movements) {
      const eventType = movement.movement_type === 'placement' ? 'placed'
        : movement.movement_type === 'relocation' ? 'relocated' : movement.movement_type;
      await RfidLifecycleEvent.create({
        rfid_tag_id: tag.id,
        cycle_number: cycle,
        event_type: eventType,
        po_pack_plan_id: movement.po_pack_plan_id,
        from_rack_id: movement.from_rack_id,
        to_rack_id: movement.to_rack_id,
        source: 'legacy_backfill',
        createdAt: movement.createdAt,
        updatedAt: movement.updatedAt,
        metadata: { legacy_movement_id: movement.id },
      });
      if (['outbound', 'trash'].includes(movement.movement_type)) {
        await RfidLifecycleEvent.create({
          rfid_tag_id: tag.id,
          cycle_number: cycle,
          event_type: 'available_for_reuse',
          po_pack_plan_id: movement.po_pack_plan_id,
          source: 'legacy_backfill',
          createdAt: movement.createdAt,
          updatedAt: movement.updatedAt,
          metadata: { legacy_movement_id: movement.id },
        });
        cycle += 1;
      }
    }
  }
}

async function migratePoLabelFlowSchema() {
  // Labels are now printed before RFID scanning, so the pack plan needs its own
  // label timestamp and the item needs an intermediate `labels_printed` status.
  // Keep this idempotent because `npm run db:sync` runs on every deployment and
  // `sequelize.sync({ alter: false })` does not add columns or enum values.
  const queryInterface = sequelize.getQueryInterface();
  let columns;
  try {
    columns = await queryInterface.describeTable('po_pack_plans');
  } catch (error) {
    if (error.original && error.original.code === 'ER_NO_SUCH_TABLE') return;
    throw error;
  }

  if (!columns.label_printed_at) {
    await queryInterface.addColumn('po_pack_plans', 'label_printed_at', {
      type: DataTypes.DATE,
      allowNull: true,
    });
  }

  const indexes = await queryInterface.showIndex('po_pack_plans');
  if (!indexes.some((index) => index.name === 'po_pack_plans_label_printed_at_idx')) {
    await queryInterface.addIndex('po_pack_plans', ['label_printed_at'], { name: 'po_pack_plans_label_printed_at_idx' });
  }

  try {
    await sequelize.query(`
      ALTER TABLE po_session_items
      MODIFY COLUMN status ENUM('pending_tags', 'labels_printed', 'ready_to_print', 'printed', 'cancelled')
      NOT NULL DEFAULT 'pending_tags'
    `);
  } catch (error) {
    if (error.original && error.original.code === 'ER_NO_SUCH_TABLE') return;
    throw error;
  }

  // Backfill the new timestamp from the legacy pack status. The extra fallbacks
  // make this safe for rows whose timestamps were normalized by old migrations.
  await sequelize.query(`
    UPDATE po_pack_plans
    SET label_printed_at = COALESCE(assigned_at, updated_at, created_at)
    WHERE status = 'label_printed' AND label_printed_at IS NULL
  `);

  // Re-derive only items that already have at least one printed label. Items
  // from the old scan-first flow remain `ready_to_print` until their labels are
  // actually printed; completed/cancelled rows are deliberately untouched.
  await sequelize.query(`
    UPDATE po_session_items i
    SET status = CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM po_pack_plans p
        WHERE p.po_session_item_id = i.id AND p.status <> 'cancelled' AND p.label_printed_at IS NULL
      ) THEN CASE
        WHEN NOT EXISTS (
          SELECT 1 FROM po_pack_plans p
          WHERE p.po_session_item_id = i.id AND p.status <> 'cancelled' AND p.rfid_tag_id IS NULL
        ) THEN 'printed'
        ELSE 'labels_printed'
      END
      ELSE i.status
    END
    WHERE i.status IN ('pending_tags', 'labels_printed', 'ready_to_print')
      AND EXISTS (
        SELECT 1 FROM po_pack_plans p
        WHERE p.po_session_item_id = i.id AND p.status <> 'cancelled' AND p.label_printed_at IS NOT NULL
      )
  `);
}

async function migrateLabelPrintItemOrderSchema() {
  // Labels are printed in a persisted order so a batch print stays grouped per
  // product across page reloads. `createdAt` cannot be used because bulk inserts
  // share one timestamp and MySQL may return the tied rows in any order.
  const queryInterface = sequelize.getQueryInterface();
  let columns;
  try {
    columns = await queryInterface.describeTable('label_print_items');
  } catch (error) {
    // Sequelize throws "No description found for ... table" when the table does
    // not exist yet, without setting error.original.code. On a fresh database
    // this function runs before sequelize.sync(), so skip it and let sync()
    // create the table (including sort_order and its index).
    const code = (error.original && error.original.code)
      || (error.parent && error.parent.code);
    const missingTable = code === 'ER_NO_SUCH_TABLE'
      || /No description found for "label_print_items" table/i.test(error.message || '');
    if (missingTable) return;
    throw error;
  }

  if (!columns.sort_order) {
    await queryInterface.addColumn('label_print_items', 'sort_order', {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    });
  }

  const indexes = await queryInterface.showIndex('label_print_items');
  const hasOrderIndex = indexes.some((index) => (
    index.name === 'label_print_items_job_sort_idx'
    || (index.fields
      && index.fields.length === 2
      && index.fields[0].attribute === 'label_print_job_id'
      && index.fields[1].attribute === 'sort_order')
  ));
  if (!hasOrderIndex) {
    await queryInterface.addIndex('label_print_items', ['label_print_job_id', 'sort_order'], {
      name: 'label_print_items_job_sort_idx',
    });
  }

  // Backfill existing jobs by product name, SKU, then pack number. Only jobs
  // that still have an unset row are touched so repeated runs are cheap.
  const [jobs] = await sequelize.query(`
    SELECT DISTINCT label_print_job_id
    FROM label_print_items
    WHERE sort_order IS NULL
  `);
  for (const job of jobs) {
    const items = await LabelPrintItem.findAll({ where: { label_print_job_id: job.label_print_job_id } });
    items.sort((left, right) => {
      const leftLabel = left.label_snapshot || {};
      const rightLabel = right.label_snapshot || {};
      return String(leftLabel.product_name || '').localeCompare(String(rightLabel.product_name || ''))
        || String(leftLabel.sku || '').localeCompare(String(rightLabel.sku || ''))
        || (Number(leftLabel.pack_number) || 0) - (Number(rightLabel.pack_number) || 0)
        || String(left.id).localeCompare(String(right.id));
    });
    for (let index = 0; index < items.length; index += 1) {
      await items[index].update({ sort_order: index + 1 });
    }
  }
}

async function migrateRfidScanSessionSchema() {
  const queryInterface = sequelize.getQueryInterface();
  const columns = await queryInterface.describeTable('rfid_scan_sessions');

  if (columns.po_session_item_id) {
    await queryInterface.changeColumn('rfid_scan_sessions', 'po_session_item_id', {
      type: DataTypes.UUID,
      allowNull: true,
    });
  } else {
    await queryInterface.addColumn('rfid_scan_sessions', 'po_session_item_id', {
      type: DataTypes.UUID,
      allowNull: true,
    });
  }

  if (!columns.scan_type) {
    await queryInterface.addColumn('rfid_scan_sessions', 'scan_type', {
      type: DataTypes.ENUM('po_assignment', 'terminal_movement'),
      allowNull: false,
      defaultValue: 'po_assignment',
    });
  }
  if (!columns.movement_type) {
    await queryInterface.addColumn('rfid_scan_sessions', 'movement_type', {
      type: DataTypes.ENUM('outbound', 'trash'),
      allowNull: true,
    });
  }

  const indexes = await queryInterface.showIndex('rfid_scan_sessions');
  const hasIndex = (field) => indexes.some((index) => index.fields && index.fields.length === 1 && index.fields[0].attribute === field);
  if (!hasIndex('scan_type')) await queryInterface.addIndex('rfid_scan_sessions', ['scan_type'], { name: 'rfid_scan_sessions_scan_type_idx' });
  if (!hasIndex('movement_type')) await queryInterface.addIndex('rfid_scan_sessions', ['movement_type'], { name: 'rfid_scan_sessions_movement_type_idx' });
}

async function migratePlacementSchema() {
  // `sequelize.sync()` creates the new tables on a fresh database, but the
  // normal non-alter startup must also be able to add these columns to an
  // existing PO database without rewriting unrelated tables.
  const queryInterface = sequelize.getQueryInterface();
  const columns = await queryInterface.describeTable('po_pack_plans');

  if (!columns.placement_status) {
    await queryInterface.addColumn('po_pack_plans', 'placement_status', {
      type: DataTypes.ENUM('unplaced', 'placed', 'outbound', 'trash'),
      allowNull: false,
      defaultValue: 'unplaced',
    });
  }
  if (!columns.current_rack_id) {
    await queryInterface.addColumn('po_pack_plans', 'current_rack_id', {
      type: DataTypes.UUID,
      allowNull: true,
    });
  }

  const indexes = await queryInterface.showIndex('po_pack_plans');
  const hasIndex = (field) => indexes.some((index) => index.fields && index.fields.length === 1 && index.fields[0].attribute === field);
  if (!hasIndex('placement_status')) await queryInterface.addIndex('po_pack_plans', ['placement_status'], { name: 'po_pack_plans_placement_status_idx' });
  if (!hasIndex('current_rack_id')) await queryInterface.addIndex('po_pack_plans', ['current_rack_id'], { name: 'po_pack_plans_current_rack_idx' });

  const [constraints] = await sequelize.query(`
    SELECT CONSTRAINT_NAME
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'po_pack_plans'
      AND COLUMN_NAME = 'current_rack_id'
      AND REFERENCED_TABLE_NAME = 'racks'
  `);
  if (!constraints.length) {
    await queryInterface.addConstraint('po_pack_plans', {
      fields: ['current_rack_id'],
      type: 'foreign key',
      name: 'po_pack_plans_current_rack_fk',
      references: { table: 'racks', field: 'id' },
      onUpdate: 'CASCADE',
      onDelete: 'SET NULL',
    });
  }
}

async function migratePoSessionStatuses() {
  try {
    // Keep existing preparation sessions usable while the model is changed from
    // automatic print states to an explicitly closed session.
    await sequelize.query(`
      ALTER TABLE po_sessions
      MODIFY COLUMN status ENUM('active', 'completed', 'cancelled', 'draft', 'tagging', 'ready_to_print', 'printed')
      NOT NULL DEFAULT 'active'
    `);
    await sequelize.query(`
      UPDATE po_sessions
      SET status = 'active'
      WHERE status IN ('draft', 'tagging', 'ready_to_print', 'printed')
    `);
  } catch (error) {
    if (error.original && error.original.code === 'ER_NO_SUCH_TABLE') return;
    throw error;
  }
}

async function migrateLegacyPoRepackFields() {
  // Historical session items were created from a base-unit input. Preserve their
  // existing totals and pack plans by treating the old quantity as loose units.
  // Product supplier_pack_units is deliberately not inferred from units_per_pack:
  // that legacy field may have represented a warehouse repack size instead.
  await sequelize.query(`
    UPDATE po_session_items
    SET
      ordered_supplier_pack_quantity = COALESCE(ordered_supplier_pack_quantity, ordered_quantity),
      supplier_pack_units_snapshot = COALESCE(supplier_pack_units_snapshot, 1)
    WHERE ordered_supplier_pack_quantity IS NULL OR supplier_pack_units_snapshot IS NULL
  `);

  const [rows] = await sequelize.query(`
    SELECT COUNT(*) AS missing_supplier_pack_units
    FROM products
    WHERE supplier_pack_units IS NULL
  `);
  const missingCount = Number(rows[0].missing_supplier_pack_units);
  if (missingCount > 0) {
    console.warn(`! ${missingCount} legacy product(s) need supplier_pack_units before they can be used in a new PO session.`);
  }
}

syncDatabase();
