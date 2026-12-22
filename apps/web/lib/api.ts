export type FieldError = { field?: string; message: string; code?: string; index?: number; rfid_number?: string };

export class ApiError extends Error {
  status: number;
  errors: FieldError[];
  body: unknown;
  code?: string;

  constructor(message: string, status: number, errors: FieldError[] = [], body: unknown = null, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errors = errors;
    this.body = body;
    this.code = code;
  }
}

export type ApiEnvelope<T> = { success: true; data: T; message?: string };

// Browser hanya berbicara ke BFF same-origin di Next.js. BFF yang menyimpan token
// pada cookie HttpOnly dan meneruskan request ke API internal dengan Bearer token.
const bffBaseUrl = "/bff";

function toBffUrl(path: string): string {
  if (path.startsWith("/bff/")) return path;
  if (path.startsWith("/api/")) return `${bffBaseUrl}${path}`;
  return `${bffBaseUrl}/api${path.startsWith("/") ? path : `/${path}`}`;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(toBffUrl(path), {
      ...options,
      headers,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Tidak dapat terhubung ke server API. Periksa konfigurasi URL dan koneksi Anda.", 0);
  }

  const body: unknown = await response.json().catch(() => ({}));
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (!response.ok || record.success === false) {
    if (response.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      const next = `${window.location.pathname}${window.location.search}`;
      window.location.replace(`/login?next=${encodeURIComponent(next)}`);
    }
    throw new ApiError(
      typeof record.message === "string" ? record.message : "Permintaan ke server gagal.",
      response.status,
      Array.isArray(record.errors) ? record.errors as FieldError[] : [],
      body,
      typeof record.code === "string" ? record.code : undefined,
    );
  }
  return body as T;
}

export const messageFromError = (error: unknown) => {
  if (!(error instanceof ApiError)) return "Terjadi kesalahan tak terduga.";
  const details = error.errors.map((item) => `${item.field ? `${item.field}: ` : ""}${item.message}`).filter((message) => message !== error.message);
  return [error.message, ...details].join(" ");
};
export const fieldErrors = (error: unknown) => error instanceof ApiError ? error.errors : [];

export function getRepackRequirement(supplierPackQuantity: number, supplierPackUnits: number, minOutboundUnits: number): { totalPcs: number; requiredRfid: number } | null {
  if (![supplierPackQuantity, supplierPackUnits, minOutboundUnits].every(Number.isInteger)) return null;
  if (supplierPackQuantity < 1 || supplierPackUnits < 1 || minOutboundUnits < 1) return null;
  const totalPcs = supplierPackQuantity * supplierPackUnits;
  if (totalPcs % minOutboundUnits !== 0) return null;
  return { totalPcs, requiredRfid: totalPcs / minOutboundUnits };
}

export function normalizeUids(raw: string): string[] {
  return raw.split(/[\n,\t ]+/).map((uid) => uid.trim().toUpperCase()).filter(Boolean);
}

export type Product = {
  id: string;
  sku: string;
  name: string;
  base_unit: string;
  supplier_pack_units: number;
  supplier_pack_label?: string | null;
  min_outbound_units: number;
  expiry_required: boolean;
  status: "active" | "inactive" | string;
};

export type RfidTag = { id: number; rfid_number: string; status: string; created_at?: string };
export type Rack = { id: string; code: string; name: string; description?: string | null; status: "active" | "inactive" | string; created_at?: string; updated_at?: string };
export type PlacementItem = {
  rfid_number: string;
  rfid_tag_id: number;
  pack_plan_id: string;
  pack_number: number;
  label_code?: string;
  product_id: string;
  sku: string;
  product_name: string;
  units: number;
  base_unit: string;
  expires_on?: string | null;
  placement_status: string;
  current_rack?: Rack | null;
};
export type TerminalMovementType = "outbound" | "trash";
export type TerminalScanSession = {
  id: string;
  reader_code: string;
  scan_type: "terminal_movement";
  movement_type: TerminalMovementType;
  status: string;
  expires_at: string;
};
export type TerminalPreviewItem = PlacementItem & {
  eligible: boolean;
  error_code?: string;
  message?: string;
};
export type TerminalPreview = {
  movement_type: TerminalMovementType;
  eligible: boolean;
  total_requested: number;
  total_eligible: number;
  items: TerminalPreviewItem[];
};
export type InventoryMovementResponse = {
  client_request_id: string;
  movement_type: TerminalMovementType;
  total_processed: number;
  processed_at: string;
  items: PlacementItem[];
};
export type PlacementResponse = {
  client_request_id: string;
  rack: Rack;
  total_placed: number;
  placed_at: string;
  items: PlacementItem[];
};
export type PackPlan = {
  id: string;
  sequence_number: number;
  units: number;
  status: "pending_tag" | "tag_assigned" | "label_printed" | "cancelled" | string;
  placement_status?: "unplaced" | "placed" | "outbound" | "trash" | string;
  currentRack?: Rack | null;
  label_code?: string;
  label_printed_at?: string | null;
  rfidTag?: RfidTag | null;
};
export type PoSessionItem = {
  id: string;
  product_id?: string;
  product_name_snapshot: string;
  product_sku_snapshot?: string;
  base_unit?: string;
  base_unit_snapshot?: string;
  ordered_supplier_pack_quantity: number;
  supplier_pack_units_snapshot: number;
  supplier_pack_label_snapshot?: string | null;
  ordered_quantity: number;
  min_outbound_units: number;
  expires_on?: string | null;
  notes?: string | null;
  required_rfid_count: number;
  status: "pending_tags" | "labels_printed" | "ready_to_print" | "printed" | "cancelled" | string;
  packPlans?: PackPlan[];
};
export type LabelPrintJob = {
  id: string;
  status: "generated" | "printed" | "failed" | "cancelled" | string;
  format?: "pdf" | "zpl";
  job_type?: "initial" | "reprint" | string;
  po_session_item_id?: string | null;
  label_count?: number;
  printed_at?: string | null;
  created_at?: string;
};
export type PoSession = {
  id: string;
  session_number: string;
  reference_number?: string | null;
  notes?: string | null;
  status: "active" | "completed" | "cancelled" | string;
  created_at?: string;
  items?: PoSessionItem[];
  labelPrintJobs?: LabelPrintJob[];
};
export type RfidProgress = {
  po_session_item_id: string;
  required_rfid_count: number;
  assigned_rfid_count: number;
  remaining_rfid_count: number;
  label_printed_count?: number;
  all_labels_printed?: boolean;
  status: string;
};
export type AdminReadiness = {
  eligible: boolean;
  assigned: boolean;
  labels_printed: boolean;
  item_printed: boolean;
  session_completed: boolean;
  missing_steps: string[];
};
export type ScanResult = { index?: number; rfid_number: string; id?: number; rfid_tag_id?: number; pack_plan_id?: string; pack_number?: number; label_code?: string; registered_now?: boolean; code?: string; eligible?: boolean; product_id?: string; sku?: string; product_name?: string; units?: number; base_unit?: string; expires_on?: string | null; placement_status?: string; current_rack?: Rack | null };
export type ScanError = { index?: number; rfid_number?: string; code: string; message: string; session_number?: string; po_session_item_id?: string; product_name?: string; placement_status?: string; missing_steps?: string[] };
export type ScanResponse = { success: boolean; total_requested: number; total_assigned: number; total_errors: number; remaining_rfid_count: number; labels_printed?: boolean; item_status?: string; results: ScanResult[]; errors: ScanError[] };
export type LabelSnapshot = { session_number: string; sku: string; product_name: string; base_unit: string; units: number; pack_number: number; expiry_date?: string | null; rfid_uid: string | null; label_code: string };
export type PrintJobDetail = LabelPrintJob & { items: Array<{ id?: string; label_snapshot: LabelSnapshot }> };

export type SupervisorActivity = {
  id: string;
  type: string;
  title: string;
  description: string;
  occurred_at: string;
  event_type?: string;
  movement_type?: string;
  rfid_number?: string;
  product_name?: string | null;
  sku?: string | null;
  pack_number?: number | null;
  label_code?: string | null;
  from_rack?: string | null;
  to_rack?: string | null;
  stocktake_result?: string | null;
  source?: string;
  status?: string;
  session_number?: string;
};

export type SupervisorException = {
  id: string;
  kind: string;
  title: string;
  description: string;
  severity: "high" | "medium" | "low";
  status: string;
  occurred_at: string;
  reference_id?: string | null;
  session_number?: string;
  counts?: { missing: number; changed: number; rejected: number };
};

export type SupervisorAttentionItem = {
  id: string;
  product_name: string | null;
  sku: string | null;
  pack_number: number | null;
  units: number | null;
  base_unit: string | null;
  label_code: string | null;
  rfid_number: string | null;
  session_number: string | null;
  rack_code: string | null;
  title: string;
  subtitle: string;
  meta: string[];
  badge: string | null;
  age_days: number | null;
  expires_on: string | null;
  href: string | null;
};

export type SupervisorAttentionGroup = {
  kind: string;
  category: "risk" | "blocked" | "data";
  severity: "danger" | "warning" | "info";
  order: number;
  title: string;
  explanation: string;
  total: number;
  items: SupervisorAttentionItem[];
  href: string;
};

export type SupervisorMonitoring = {
  summary: {
    sessions: { active: number; completed: number };
    items: number;
    packs: { total: number; placed: number; unplaced: number; outbound: number; trash: number; active_units: number };
    rfid: Record<string, number>;
    stocktakes: { submitted: number; draft?: number };
    racks: number;
    rack_summary: { total: number; active: number; inactive: number; occupied: number; empty: number };
    catalog: { total: number; active: number; inactive: number; with_stock: number };
  };
  sku_status: Array<{
    id: string;
    sku: string;
    name: string;
    status: string;
    expiry_required: boolean;
  }>;
  placed_inventory: Array<{
    pack_plan_id: string;
    pack_number: number;
    units: number;
    placement_status: string;
    expires_on?: string | null;
    rfid: { id: number; number: string; status: string; registered_at?: string } | null;
    product: { id: string; sku: string; name: string; base_unit: string; catalog_status?: string | null; expiry_required?: boolean } | null;
    rack: { id: string; code: string; name: string } | null;
  }>;
  expiry_notifications: Array<{
    id: string;
    stage: string;
    severity: string;
    expires_on: string;
    days_until_expiry: number;
    rfid_number?: string | null;
    sku?: string | null;
    product_name?: string | null;
    rack: { id: string; code: string; name: string } | null;
    placement_status: string;
  }>;
  exceptions: SupervisorException[];
  activities: SupervisorActivity[];
  stock_by_rack: Array<{ rack: { id: string; code: string; name: string; status?: string }; packs: number; units: number }>;
  attention: SupervisorAttentionGroup[];
  history: {
    placement: SupervisorHistoryGroup;
    relocation: SupervisorHistoryGroup;
    stocktake: SupervisorHistoryGroup;
  };
  generated_at: string;
};

export type SupervisorHistoryItem = {
  id: string;
  pack_plan_id: string | null;
  product_name: string | null;
  sku: string | null;
  pack_number: number | null;
  units: number;
  base_unit: string | null;
  rfid_number: string | null;
  from_rack?: string | null;
  to_rack?: string | null;
  session_status?: string | null;
  session_number?: string | null;
  stocktake_result?: string | null;
  expected_rack?: string | null;
  observed_rack?: string | null;
  occurred_at: string;
};

export type SupervisorHistoryGroup = {
  total_packs: number;
  total_units: number;
  by_sku: Array<{
    sku: string | null;
    product_name: string | null;
    base_unit: string | null;
    packs: number;
    units: number;
  }>;
  items: SupervisorHistoryItem[];
};
