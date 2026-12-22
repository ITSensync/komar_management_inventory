"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Edit3, Plus, Printer, ScanLine, Trash2, Unlink } from "lucide-react";
import { api, type ApiEnvelope, type LabelPrintJob, type PackPlan, type PoSession, type PoSessionItem, type Product, getRepackRequirement, messageFromError } from "@/lib/api";
import { Alert, ConfirmDialog, ErrorList, Field, PageState, StatusBadge, useToast } from "@/components/ui";
import { RealtimeRfidScanner } from "@/components/rfid-realtime-scanner";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";
const input = "ui-input";
const Scanner = RealtimeRfidScanner;
type ItemForm = { product_id: string; ordered_supplier_pack_quantity: string; expires_on: string; notes: string };
const emptyItem = (): ItemForm => ({ product_id: "", ordered_supplier_pack_quantity: "", expires_on: "", notes: "" });

const planHasLabel = (plan: PackPlan) => Boolean(plan.label_printed_at || plan.status === "label_printed");

export function SessionDetailPage({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const toast = useToast();
  const expiryInputRef = useRef<HTMLInputElement>(null);
  const [session, setSession] = useState<PoSession | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState(false);
  const [itemForm, setItemForm] = useState<ItemForm>(emptyItem());
  const [editingItem, setEditingItem] = useState<PoSessionItem | null>(null);
  const [scanItem, setScanItem] = useState<PoSessionItem | null>(null);
  const [metadata, setMetadata] = useState({ reference_number: "", notes: "" });
  const [confirm, setConfirm] = useState<{ title: string; description: string; label: string; tone?: "danger" | "primary"; success?: string; action: () => Promise<void> } | null>(null);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    try {
      const [detail, catalog] = await Promise.all([
        api<ApiEnvelope<PoSession>>(`/api/po-sessions/${sessionId}`),
        api<ApiEnvelope<Product[]>>("/api/products"),
      ]);
      setSession(detail.data);
      setMetadata({ reference_number: detail.data.reference_number ?? "", notes: detail.data.notes ?? "" });
      setProducts(catalog.data);
      setError("");
    } catch (loadError) {
      setError(messageFromError(loadError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [sessionId]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
  };

  useEffect(() => { void load(true); }, [load]);

  const active = session?.status === "active";
  const updateItem = <K extends keyof ItemForm>(key: K, value: ItemForm[K]) => setItemForm((current) => ({ ...current, [key]: value }));
  const selectedProduct = products.find((product) => product.id === itemForm.product_id);
  const requirement = selectedProduct ? getRepackRequirement(Number(itemForm.ordered_supplier_pack_quantity), selectedProduct.supplier_pack_units, selectedProduct.min_outbound_units) : null;
  const expiryRequired = Boolean(selectedProduct?.expiry_required);
  const expiryMissing = expiryRequired && !itemForm.expires_on;
  const startAdd = () => { setEditingItem(null); setItemForm(emptyItem()); };
  const startEdit = (item: PoSessionItem) => {
    setEditingItem(item);
    setItemForm({
      product_id: item.product_id ?? "",
      ordered_supplier_pack_quantity: String(item.ordered_supplier_pack_quantity),
      expires_on: item.expires_on ?? "",
      notes: item.notes ?? "",
    });
  };

  const saveMetadata = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setPending(true);
    try {
      await api(`/api/po-sessions/${session.id}`, { method: "PATCH", body: JSON.stringify({ reference_number: metadata.reference_number.trim() || null, notes: metadata.notes.trim() || null }) });
      await load();
      toast.success("Metadata session berhasil disimpan.");
    } catch (saveError) {
      setError(messageFromError(saveError));
    } finally {
      setPending(false);
    }
  };

  const saveItem = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || !selectedProduct) {
      setError("Pilih produk terlebih dahulu sebelum menambahkan item.");
      return;
    }
    if (expiryMissing) {
      setError(`Produk ${selectedProduct.name} mewajibkan tanggal expiry. Isi tanggal kedaluwarsa sebelum menambahkan produk ini.`);
      expiryInputRef.current?.focus();
      return;
    }
    if (requirement === null) {
      setError("Jumlah pack supplier × isi kemasan harus habis dibagi ukuran repack produk.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const payload = { product_id: itemForm.product_id, ordered_supplier_pack_quantity: Number(itemForm.ordered_supplier_pack_quantity), expires_on: itemForm.expires_on || null, notes: itemForm.notes.trim() || null };
      await api(editingItem ? `/api/po-session-items/${editingItem.id}` : `/api/po-sessions/${session.id}/items`, { method: editingItem ? "PATCH" : "POST", body: JSON.stringify(payload) });
      toast.success(editingItem ? "Perubahan item berhasil disimpan." : "Item berhasil ditambahkan ke session.");
      startAdd();
      await load();
    } catch (saveError) {
      setError(messageFromError(saveError));
    } finally {
      setPending(false);
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    const successMessage = confirm.success ?? "Aksi berhasil diproses.";
    setPending(true);
    try {
      await confirm.action();
      setConfirm(null);
      await load();
      toast.success(successMessage);
    } catch (actionError) {
      const message = messageFromError(actionError);
      setError(message);
      toast.error(message);
      setConfirm(null);
    } finally {
      setPending(false);
    }
  };

  const openPrintJob = (job: LabelPrintJob) => router.push(`/app/admin/print-jobs/${job.id}?sessionId=${sessionId}`);

  const createSessionPrintJob = async () => {
    setPending(true);
    try {
      const result = await api<ApiEnvelope<LabelPrintJob>>(`/api/po-sessions/${sessionId}/print-jobs`, { method: "POST", body: JSON.stringify({ format: "pdf" }) });
      toast.success("Print job label berhasil dibuat.");
      openPrintJob(result.data);
    } catch (printError) {
      const message = messageFromError(printError);
      setError(message);
      toast.error(message);
      setPending(false);
    }
  };

  const createItemPrintJob = async (item: PoSessionItem) => {
    setPending(true);
    try {
      const result = await api<ApiEnvelope<LabelPrintJob>>(`/api/po-session-items/${item.id}/print-jobs`, { method: "POST", body: JSON.stringify({ format: "pdf" }) });
      toast.success("Print job label berhasil dibuat.");
      openPrintJob(result.data);
    } catch (printError) {
      const message = messageFromError(printError);
      setError(message);
      toast.error(message);
      setPending(false);
    }
  };

  const reprint = async (plan: PackPlan) => {
    setPending(true);
    try {
      const result = await api<ApiEnvelope<LabelPrintJob>>(`/api/po-pack-plans/${plan.id}/reprint`, { method: "POST", body: JSON.stringify({ format: "pdf" }) });
      toast.success("Print job cetak ulang berhasil dibuat.");
      openPrintJob(result.data);
    } catch (printError) {
      const message = messageFromError(printError);
      setError(message);
      toast.error(message);
      setPending(false);
    }
  };

  const items = useMemo(() => session?.items ?? [], [session?.items]);
  const stats = useMemo(() => {
    const plans = items.flatMap((item) => item.packPlans ?? []).filter((plan) => plan.status !== "cancelled");
    return {
      plans: plans.length,
      labeled: plans.filter(planHasLabel).length,
      assigned: plans.filter((plan) => Boolean(plan.rfidTag)).length,
      unprinted: plans.filter((plan) => !planHasLabel(plan)).length,
    };
  }, [items]);
  const allPrinted = items.length > 0 && items.every((item) => item.status === "printed");

  if (loading) return <PageState>Memuat detail session dari API…</PageState>;
  if (!session) return <><ErrorList messages={[error || "Session tidak ditemukan."]} /><Link href="/app/admin/purchase-orders" className="mt-4 inline-flex min-h-11 items-center text-sm font-bold text-teal-300">Kembali ke daftar session</Link></>;

  return <>
    <Link href="/app/admin/purchase-orders" className="mb-5 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-teal-300"><ArrowLeft size={16} /> Kembali ke session</Link>
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-bold tracking-[.14em] text-teal-300">SESSION PO</p>
        <h1 className="mt-1 break-all font-mono text-2xl font-black md:text-3xl">{session.session_number}</h1>
        <p className="mt-2 text-sm text-slate-400">{session.reference_number || "Tanpa nomor referensi"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge value={session.status} />
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>
    </header>
    <ErrorList messages={error ? [error] : []} />

    <section className={`${card} mt-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">Urutan kerja wajib</h2>
          <p className="mt-1 text-sm text-slate-400">Tambah semua item → cetak semua label → tempel ke RFID → scan per item → selesaikan session.</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center sm:gap-3">
          <div className="min-w-0 rounded-lg bg-slate-800 px-2 py-2 sm:px-3"><p className="text-lg font-black text-teal-200">{stats.labeled}/{stats.plans}</p><p className="text-xs text-slate-400">Label</p></div>
          <div className="min-w-0 rounded-lg bg-slate-800 px-2 py-2 sm:px-3"><p className="text-lg font-black text-teal-200">{stats.assigned}/{stats.plans}</p><p className="text-xs text-slate-400">RFID</p></div>
          <div className="min-w-0 rounded-lg bg-slate-800 px-2 py-2 sm:px-3"><p className="text-lg font-black text-teal-200">{items.filter((item) => item.status === "printed").length}/{items.length}</p><p className="text-xs text-slate-400">Item selesai</p></div>
        </div>
      </div>
      <div className="mt-4 rounded-lg border border-slate-700 bg-slate-950/35 p-4 text-sm">
        {session.status === "completed" && <p className="font-semibold text-teal-100">Session selesai. Item sudah siap untuk placement, relocation, opname, outbound, dan trash.</p>}
        {session.status === "cancelled" && <p className="font-semibold text-red-100">Session dibatalkan.</p>}
        {active && allPrinted && <p className="font-semibold text-teal-100">Semua item sudah lengkap. Selesaikan session untuk membuka langkah placement, relocation, opname, outbound, dan trash.</p>}
        {active && !allPrinted && <p className="font-semibold text-amber-100">Belum siap ke langkah berikutnya. {stats.unprinted > 0 ? `${stats.unprinted} label belum dicetak. ` : ""}{stats.unprinted === 0 ? "Tempel label ke RFID lalu scan setiap item. " : ""}Semua item harus printed dan session harus completed.</p>}
      </div>
    </section>

    <div className="mt-5 grid gap-5 xl:grid-cols-[.74fr_1.26fr]">
      <section className={card}>
        <h2 className="font-bold">Metadata session</h2>
        <form onSubmit={saveMetadata} className="mt-4 space-y-4">
          <Field label="Nomor referensi" hint="Nomor dokumen PO dari supplier atau sistem internal untuk session ini. Boleh dikosongkan bila belum ada.">
            <input disabled={!active} value={metadata.reference_number} onChange={(event) => setMetadata({ ...metadata, reference_number: event.target.value })} placeholder="Contoh: PR-2026-0142" className={input} />
          </Field>
          <Field label="Catatan" hint="Catatan untuk seluruh session, misalnya barang datang bertahap atau instruksi pengecekan khusus. Boleh dikosongkan.">
            <textarea disabled={!active} value={metadata.notes} onChange={(event) => setMetadata({ ...metadata, notes: event.target.value })} placeholder="Contoh: Barang datang bertahap, cek fisik sebelum scan." className={`${input} min-h-24`} />
          </Field>
          {active && <button disabled={pending} className="min-h-11 w-full rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200 disabled:opacity-50 sm:w-auto">Simpan metadata</button>}
        </form>
        <div className="mt-7 border-t border-slate-700 pt-5">
          <h3 className="font-bold">Aksi session</h3>
          <p className="mt-1 text-sm text-slate-400">Label dicetak massal dulu, lalu scan per item. Session hanya ditutup manual setelah seluruh item printed.</p>
          {active && <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
            <button
              disabled={pending || stats.unprinted === 0}
              onClick={() => void createSessionPrintJob()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
            >
              <Printer size={16} /> Cetak semua label{stats.unprinted > 0 ? ` (${stats.unprinted})` : ""}
            </button>
            <button
              disabled={!allPrinted || pending}
              onClick={() => setConfirm({ title: "Selesaikan session?", description: "Session selesai bersifat read-only. Pastikan semua label sudah dicetak dan seluruh RFID sudah discan.", label: "Selesaikan session", tone: "primary", success: "Session berhasil diselesaikan.", action: () => api(`/api/po-sessions/${session.id}/complete`, { method: "POST" }) })}
              className="min-h-11 w-full rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
            >
              Selesaikan session
            </button>
            <button
              disabled={pending}
              onClick={() => setConfirm({ title: "Batalkan session?", description: "Session yang sudah memiliki label tercetak tidak dapat dibatalkan otomatis oleh server.", label: "Batalkan session", success: "Session berhasil dibatalkan.", action: () => api(`/api/po-sessions/${session.id}/cancel`, { method: "POST" }) })}
              className="min-h-11 w-full rounded-lg border border-red-300/50 px-4 py-2 text-sm font-bold text-red-100 disabled:opacity-50 sm:w-auto"
            >
              Batalkan session
            </button>
          </div>}
          {!allPrinted && active && <Alert variant="warning" className="mt-3">Belum dapat diselesaikan: semua item harus printed.</Alert>}
        </div>
      </section>

      <section className={card}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-bold">{editingItem ? "Ubah item" : "Tambah barang"}</h2>
            <p className="mt-1 text-sm text-slate-400">Item baru boleh ditambahkan kapan saja selama session aktif, lalu cetak labelnya sebelum scan.</p>
          </div>
          {editingItem && <button onClick={startAdd} className="inline-flex min-h-11 items-center text-sm font-bold text-teal-300">Batal edit</button>}
        </div>
        {active ? <form onSubmit={saveItem} className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Produk" required hint="Pilih produk aktif dari katalog. Saat dipilih, ukuran repack otomatis terisi mengikuti pengaturan produk.">
            <select required value={itemForm.product_id} onChange={(event) => updateItem("product_id", event.target.value)} className={input}>
              <option value="">Pilih produk aktif</option>
              {products.filter((product) => product.status === "active" || product.id === itemForm.product_id).map((product) => <option key={product.id} value={product.id}>{product.sku} — {product.name}{product.expiry_required ? " · expiry wajib" : ""}</option>)}
            </select>
          </Field>
          <Field label="Jumlah pack supplier" required hint="Jumlah kemasan yang dipesan dari supplier, bukan jumlah pcs. Total pcs dihitung otomatis dari isi kemasan supplier.">
            <input required type="number" min="1" value={itemForm.ordered_supplier_pack_quantity} onChange={(event) => updateItem("ordered_supplier_pack_quantity", event.target.value)} placeholder="Contoh: 50" className={input} />
          </Field>
          <div className="rounded-lg bg-slate-800 p-3 text-sm">
            <p className="text-xs text-slate-400">Isi kemasan supplier</p>
            <p className="mt-1 font-bold text-teal-100">{selectedProduct ? `${selectedProduct.supplier_pack_units} ${selectedProduct.base_unit} / ${selectedProduct.supplier_pack_label || "pack"}` : "Pilih produk terlebih dahulu"}</p>
          </div>
          <Field
            label={expiryRequired ? "Expiry (wajib)" : "Expiry (opsional)"}
            required={expiryRequired}
            invalid={expiryMissing}
            hint={expiryRequired
              ? "Produk ini mewajibkan tanggal kedaluwarsa batch. Item tidak dapat ditambahkan sebelum tanggal diisi."
              : "Tanggal kedaluwarsa batch ini. Boleh dikosongkan bila produk tidak mewajibkan expiry."}
          >
            <input
              ref={expiryInputRef}
              type="date"
              required={expiryRequired}
              aria-invalid={expiryMissing}
              value={itemForm.expires_on}
              onChange={(event) => updateItem("expires_on", event.target.value)}
              placeholder="dd/mm/yyyy"
              className={`${input} ${expiryMissing ? "border-red-500 ring-2 ring-red-200" : ""}`}
            />
          </Field>
          <Field label="Catatan item" className="block text-sm font-semibold md:col-span-2" hint="Catatan khusus untuk item ini, misalnya nomor batch atau lokasi rak. Boleh dikosongkan.">
            <input value={itemForm.notes} onChange={(event) => updateItem("notes", event.target.value)} placeholder="Contoh: Batch A, simpan di rak dingin" className={input} />
          </Field>
          <div className="rounded-lg bg-slate-800 p-3 text-sm md:col-span-2">
            {requirement && selectedProduct ? <div className="space-y-1 text-teal-100">
              <p>{itemForm.ordered_supplier_pack_quantity} {selectedProduct.supplier_pack_label || "pack"} × {selectedProduct.supplier_pack_units} {selectedProduct.base_unit} = <strong>{requirement.totalPcs} {selectedProduct.base_unit}</strong> total</p>
              <p>{requirement.totalPcs} {selectedProduct.base_unit} ÷ {selectedProduct.min_outbound_units} {selectedProduct.base_unit} per repack = <strong>{requirement.requiredRfid} RFID diperlukan</strong></p>
            </div> : <Alert variant="warning">Jumlah pack supplier × isi kemasan harus habis dibagi ukuran repack.</Alert>}
          </div>
          <div className="md:col-span-2">
            {expiryMissing && <Alert variant="warning" className="mb-3">Tanggal expiry wajib diisi untuk produk <strong>{selectedProduct?.name}</strong>. Item belum bisa ditambahkan sebelum tanggal diisi.</Alert>}
            <button disabled={pending || requirement === null} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50 sm:w-auto">
              <Plus size={16} />{editingItem ? "Simpan item" : "Tambah barang"}
            </button>
          </div>
        </form> : <p className="mt-4 text-sm text-slate-500">Session tidak aktif; data bersifat read-only.</p>}
      </section>
    </div>

    <section className={`${card} mt-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">Item dan progres RFID</h2>
          <p className="mt-1 text-sm text-slate-400">Setelah label dicetak, scan langsung memindahkan paket ke label_printed sampai semua RFID lengkap.</p>
        </div>
        <span className="text-sm text-slate-400">{items.length} item</span>
      </div>
      <div className="mt-5 space-y-5">
        {items.map((item) => <ItemCard
          key={item.id}
          item={item}
          active={active}
          pending={pending}
          onEdit={() => startEdit(item)}
          onDelete={() => setConfirm({ title: "Hapus item?", description: "Item yang belum memiliki RFID dan label akan dihapus beserta pack plan kosongnya.", label: "Hapus item", success: "Item berhasil dihapus.", action: () => api(`/api/po-session-items/${item.id}`, { method: "DELETE" }) })}
          onScan={() => setScanItem(item)}
          onPrint={() => void createItemPrintJob(item)}
          onRelease={(plan) => setConfirm({ title: "Lepas RFID?", description: `UID ${plan.rfidTag?.rfid_number ?? "—"} pada paket ${plan.sequence_number} akan kembali available. Label yang sudah tercetak tetap menempel pada paket dan perlu dipindahkan ke tag pengganti.`, label: "Lepas RFID", success: "RFID berhasil dilepas dari paket.", action: () => api(`/api/po-pack-plans/${plan.id}/rfid`, { method: "DELETE" }) })}
          onReprint={(plan) => void reprint(plan)}
        />)}
        {!items.length && <p className="text-sm text-slate-500">Belum ada item. Tambahkan barang selama session masih aktif.</p>}
      </div>
    </section>
    {scanItem && <Scanner item={scanItem} onClose={() => setScanItem(null)} onSaved={load} />}
    {confirm && <ConfirmDialog title={confirm.title} description={confirm.description} confirmLabel={confirm.label} tone={confirm.tone} onClose={() => setConfirm(null)} onConfirm={() => void runConfirm()} pending={pending} />}
  </>;
}

function ItemCard({ item, active, pending, onEdit, onDelete, onScan, onPrint, onRelease, onReprint }: {
  item: PoSessionItem;
  active: boolean;
  pending: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onScan: () => void;
  onPrint: () => void;
  onRelease: (plan: PackPlan) => void;
  onReprint: (plan: PackPlan) => void;
}) {
  const plans = (item.packPlans ?? []).filter((plan) => plan.status !== "cancelled");
  const assigned = plans.filter((plan) => Boolean(plan.rfidTag)).length;
  const labeled = plans.filter(planHasLabel).length;
  const remaining = Math.max(item.required_rfid_count - assigned, 0);
  const hasAssignments = assigned > 0;
  const hasPrintedLabels = labeled > 0;
  const unit = item.base_unit_snapshot ?? item.base_unit ?? "pcs";
  const supplierLabel = item.supplier_pack_label_snapshot || "pack";
  const canScan = active && remaining > 0 && (item.status === "labels_printed" || (item.status === "pending_tags" && hasAssignments));
  const canPrintItem = active && item.status === "ready_to_print";

  return <article className="rounded-xl border border-slate-700 bg-slate-950/35 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-bold">{item.product_name_snapshot}</h3>
        <p className="mt-1 text-sm text-slate-400">Order supplier: {item.ordered_supplier_pack_quantity} {supplierLabel} × {item.supplier_pack_units_snapshot} {unit}</p>
        <p className="mt-1 text-sm text-slate-400">Total repack: {item.ordered_quantity} {unit} · {item.min_outbound_units} {unit} per pack · expiry {item.expires_on ?? "—"}</p>
      </div>
      <StatusBadge value={item.status} />
    </div>

    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Label tercetak</p><p className="mt-1 text-xl font-black">{labeled} / {item.required_rfid_count}</p></div>
      <div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">RFID terpasang</p><p className="mt-1 text-xl font-black">{assigned} / {item.required_rfid_count}</p></div>
      <div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Tersisa</p><p className="mt-1 text-xl font-black">{remaining}</p></div>
      <div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Isi repack</p><p className="mt-1 text-xl font-black">{item.min_outbound_units} {unit}</p></div>
    </div>

    {active && <div className="mt-4 flex flex-wrap gap-2 sm:gap-3">
      {!hasAssignments && !hasPrintedLabels && <>
        <button disabled={pending} onClick={onEdit} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-600 px-3 py-2 text-sm font-bold hover:border-teal-300"><Edit3 size={15} /> Ubah</button>
        <button disabled={pending} onClick={onDelete} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-red-300/40 px-3 py-2 text-sm font-bold text-red-100"><Trash2 size={15} /> Hapus</button>
      </>}
      {canScan && <button disabled={pending} onClick={onScan} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-teal-300 px-3 py-2 text-sm font-bold text-slate-950"><ScanLine size={16} /> Scan RFID</button>}
      {canPrintItem && <button disabled={pending} onClick={onPrint} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-teal-300 px-3 py-2 text-sm font-bold text-slate-950"><Printer size={16} /> Buat Label</button>}
      {item.status === "pending_tags" && labeled === 0 && !hasAssignments && <span className="inline-flex items-center rounded-lg border border-amber-300/40 px-3 py-2 text-xs font-semibold text-amber-100">Cetak label lebih dulu melalui tombol “Cetak semua label”.</span>}
    </div>}

    {plans.length > 0 && <div className="mt-5 overflow-x-auto">
      <table className="responsive-table w-full min-w-[720px] text-left text-xs">
        <thead className="border-b border-slate-700 text-slate-400"><tr><th className="py-2">Paket</th><th className="py-2">Unit</th><th className="py-2">UID RFID</th><th className="py-2">Label</th><th className="py-2">Status</th><th className="py-2 text-right">Aksi</th></tr></thead>
        <tbody>{plans.map((plan) => <tr key={plan.id} className="border-b border-slate-800">
          <td className="py-3" data-label="Paket">#{plan.sequence_number}</td>
          <td className="py-3" data-label="Unit">{plan.units} {unit}</td>
          <td className="py-3 font-mono text-teal-100" data-label="UID RFID">{plan.rfidTag?.rfid_number ?? "—"}</td>
          <td className="py-3" data-label="Label">{planHasLabel(plan) ? <span className="font-semibold text-teal-200">Tercetak</span> : <span className="text-slate-500">Belum</span>}</td>
          <td className="py-3" data-label="Status"><StatusBadge value={plan.status} /></td>
          <td className="py-3 text-right" data-label="Aksi">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {active && plan.rfidTag && <button disabled={pending} onClick={() => onRelease(plan)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-amber-300/40 px-2.5 font-bold text-amber-200"><Unlink size={13} /> Lepas</button>}
              {planHasLabel(plan) && <button disabled={pending} onClick={() => onReprint(plan)} className="inline-flex min-h-10 items-center rounded-lg border border-teal-300/50 px-2.5 font-bold text-teal-300">Cetak ulang</button>}
            </div>
          </td>
        </tr>)}</tbody>
      </table>
    </div>}
  </article>;
}
