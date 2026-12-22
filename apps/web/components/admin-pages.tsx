"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { api, type ApiEnvelope, type PoSession, type Product, type RfidTag, messageFromError } from "@/lib/api";
import { ConfirmDialog, ErrorList, Field, InfoHint, PageState, StatusBadge, WorkflowSteps, useToast } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";
const input = "ui-input";

function Header({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
<div>
<h1 className="text-2xl font-black md:text-3xl">{title}</h1>
<p className="mt-2 text-sm text-slate-400">{description}</p>
</div>{action}</header>;
}

export function DashboardPage() {
  const [data, setData] = useState<{ sessions: PoSession[]; products: Product[]; tags: RfidTag[] } | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const load = async () => {
    setError("");
    try {
      const [sessions, products, tags] = await Promise.all([
        api<ApiEnvelope<PoSession[]>>("/api/po-sessions"),
        api<ApiEnvelope<Product[]>>("/api/products"),
        api<ApiEnvelope<RfidTag[]>>("/api/rfid"),
      ]);
      setData({ sessions: sessions.data, products: products.data, tags: tags.data });
    } catch (loadError) { setError(messageFromError(loadError)); }
  };
  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => { void load(); }, []);
  if (!data && !error) return <PageState>Memuat ringkasan dari API…</PageState>;
  if (!data) return <>
<ErrorList messages={[error]}/>
<button onClick={() => void load()} className="mt-4 min-h-11 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200">Coba lagi</button>
</>;
  const active = data.sessions.filter((session) => session.status === "active");
  const activeItems = active.flatMap((session) => session.items ?? []);
  const rows = [
    ["Session aktif", active.length, "Masih dapat menerima item baru"],
    ["Perlu scan RFID", activeItems.filter((item) => item.status === "pending_tags" || item.status === "labels_printed").length, "Cetak label dulu, lalu scan per item"],
    ["Siap cetak label", activeItems.filter((item) => item.status === "ready_to_print").length, "RFID lengkap, label belum dicetak"],
    ["RFID tersedia", data.tags.filter((tag) => tag.status === "available").length, ""],
  ];
  return <>
<Header title="Pusat kendali PO & RFID" description="Ikuti alur di bawah untuk menyiapkan paket, RFID, dan label." action={<RefreshButton onClick={refresh} loading={refreshing} />}/>
<section className={`${card} mb-5`}>
<WorkflowSteps current={2}/>
<p className="mt-4 text-sm text-slate-500">Mulai dari katalog produk, buat Session PO, cetak semua label, tempel ke RFID, scan per item, lalu selesaikan session.</p>
</section>
<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{rows.map(([label, value, hint]) => <section key={label as string} className={card}>
<p className="text-3xl font-black text-teal-200">{value}</p>
<p className="mt-2 font-semibold">{label}</p>{hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}</section>)}</div>
<section className={`${card} mt-5`}>
<div className="flex flex-wrap items-start justify-between gap-3">
<div className="min-w-0">
<h2 className="font-bold">Session aktif terbaru</h2>
<p className="mt-1 text-sm text-slate-400">Pilih session untuk melanjutkan item, RFID, dan label.</p>
</div>
<Link href="/app/admin/purchase-orders" className="inline-flex min-h-11 items-center text-sm font-bold text-teal-300">Lihat semua</Link>
</div>
<div className="mt-4 divide-y divide-slate-800">{active.slice(0, 5).map((session) => <Link key={session.id} href={`/app/admin/purchase-orders/${session.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 hover:text-teal-100">
<span className="min-w-0">
<strong className="font-mono">{session.session_number}</strong>
<span className="ml-3 text-sm text-slate-500">{session.reference_number || "Tanpa referensi"}</span>
</span>
<StatusBadge value={session.status}/>
</Link>)}{!active.length && <p className="py-4 text-sm text-slate-500">Belum ada session aktif. Buat session pertama untuk memulai.</p>}</div>
</section>
</>;
}

type ProductForm = { sku: string; name: string; base_unit: string; supplier_pack_units: string; supplier_pack_label: string; min_outbound_units: string; expiry_required: boolean; status: string };
const blankProduct = (): ProductForm => ({ sku: "", name: "", base_unit: "pcs", supplier_pack_units: "", supplier_pack_label: "pack", min_outbound_units: "", expiry_required: false, status: "active" });

export function CatalogPage() {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState<ProductForm>(blankProduct()); const [editing, setEditing] = useState<Product | null>(null); const [saving, setSaving] = useState(false); const [deleting, setDeleting] = useState<Product | null>(null);
  const load = async () => { setError(""); try { setProducts((await api<ApiEnvelope<Product[]>>("/api/products")).data); } catch (loadError) { setError(messageFromError(loadError)); } finally { setLoading(false); setRefreshing(false); } };
  const refresh = async () => { setRefreshing(true); await load(); };
  useEffect(() => { void load(); }, []);
  const update = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const reset = () => { setEditing(null); setForm(blankProduct()); setError(""); };
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError("");
    const payload = { sku: form.sku.trim(), name: form.name.trim(), base_unit: form.base_unit.trim(), supplier_pack_units: Number(form.supplier_pack_units), supplier_pack_label: form.supplier_pack_label.trim() || "pack", min_outbound_units: Number(form.min_outbound_units), expiry_required: form.expiry_required, ...(editing ? { status: form.status } : {}) };
    try { await api(editing ? `/api/products/${editing.id}` : "/api/products", { method: editing ? "PUT" : "POST", body: JSON.stringify(payload) }); toast.success(editing ? "Produk berhasil diperbarui." : "Produk berhasil ditambahkan."); reset(); await load(); } catch (saveError) { const message = messageFromError(saveError); setError(message); toast.error(message); } finally { setSaving(false); }
  };
  const edit = (product: Product) => { setEditing(product); setForm({ sku: product.sku, name: product.name, base_unit: product.base_unit, supplier_pack_units: String(product.supplier_pack_units), supplier_pack_label: product.supplier_pack_label || "pack", min_outbound_units: String(product.min_outbound_units), expiry_required: product.expiry_required, status: product.status }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const remove = async () => { if (!deleting) return; setSaving(true); try { await api(`/api/products/${deleting.id}`, { method: "DELETE" }); toast.success("Produk berhasil dihapus."); setDeleting(null); await load(); } catch (removeError) { const message = messageFromError(removeError); setError(message); toast.error(message); setDeleting(null); } finally { setSaving(false); } };
  return <>
<Header title="Katalog produk" description="Konfigurasikan kemasan supplier dan ukuran repack gudang secara terpisah." action={<RefreshButton onClick={refresh} loading={refreshing} />}/>
<div className="grid gap-5 xl:grid-cols-[.72fr_1.28fr]">
<section className={card}>
<h2 className="font-bold">{editing ? "Ubah produk" : "Tambah produk"}</h2>
<form onSubmit={submit} className="mt-5 space-y-4">
<Field label="SKU" required hint="Kode unik produk di katalog. Gunakan huruf kapital dan tanda hubung, misalnya SUSU-250-PCS. SKU tidak boleh sama dengan produk lain.">
<input required value={form.sku} onChange={(event) => update("sku", event.target.value)} placeholder="Contoh: SUSU-250-PCS" className={input}/>
</Field>
<Field label="Nama produk" required hint="Nama yang tampil di dashboard dan label cetak. Tulis lengkap dengan ukuran, misalnya Susu UHT 250 ml.">
<input required value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Contoh: Susu UHT 250 ml" className={input}/>
</Field>
<div className="grid gap-4 sm:grid-cols-2">
<Field label="Satuan dasar" required hint="Satuan fisik paling kecil yang dihitung sistem. Contoh: pcs, botol, atau sachet. Semua perhitungan repack memakai satuan ini.">
<input required value={form.base_unit} onChange={(event) => update("base_unit", event.target.value)} placeholder="Contoh: pcs" className={input}/>
</Field>
<Field label="Isi kemasan supplier" required hint="Jumlah satuan dasar dalam satu kemasan dari supplier. Contoh: 1 pack berisi 12 pcs, maka isi 12.">
<input required type="number" min="1" value={form.supplier_pack_units} onChange={(event) => update("supplier_pack_units", event.target.value)} placeholder="Contoh: 12" className={input}/>
</Field>
</div>
<Field label="Nama kemasan supplier" required hint="Sebutan kemasan dari supplier yang dipakai pada perhitungan order, misalnya pack, dus, atau karton.">
<input required value={form.supplier_pack_label} onChange={(event) => update("supplier_pack_label", event.target.value)} placeholder="Contoh: pack" className={input}/>
</Field>
<Field label="Ukuran repack / minimum outbound" required hint="Jumlah satuan dasar untuk satu pack hasil repack gudang. Setiap pack ini nantinya mendapat 1 RFID dan 1 label. Contoh: 5 pcs.">
<input required type="number" min="1" value={form.min_outbound_units} onChange={(event) => update("min_outbound_units", event.target.value)} placeholder="Contoh: 5" className={input}/>
</Field>
<p className="rounded-lg bg-slate-800 p-3 text-xs leading-5 text-slate-400">Contoh yang valid: supplier 12 pcs per pack dan repack 5 pcs. Kedua angka tidak harus saling kelipatan.</p>
<div className="flex items-center gap-2">
<input id="product-expiry-required" type="checkbox" checked={form.expiry_required} onChange={(event) => update("expiry_required", event.target.checked)} className="size-5 accent-teal-600"/>
<label htmlFor="product-expiry-required" className="text-sm font-semibold">Expiry wajib</label>
<InfoHint text="Aktifkan bila setiap item produk ini harus mengisi tanggal kedaluwarsa saat masuk session PO. Cocok untuk produk makanan atau minuman."/>
</div>{editing && <Field label="Status produk" hint="Active berarti produk dapat dipilih saat membuat item PO. Inactive menyembunyikan produk dari pilihan baru tanpa menghapus riwayatnya.">
<select value={form.status} onChange={(event) => update("status", event.target.value)} className={input}>
<option value="active">Aktif</option>
<option value="inactive">Nonaktif</option>
</select>
</Field>}<ErrorList messages={error ? [error] : []}/>
<div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
<button disabled={saving} className="min-h-11 rounded-lg bg-teal-300 px-4 py-2 font-bold text-slate-950 disabled:opacity-50">{saving ? "Menyimpan…" : editing ? "Simpan perubahan" : "Tambah produk"}</button>{editing && <button type="button" onClick={reset} className="min-h-11 rounded-lg border border-slate-600 px-4 py-2 font-semibold">Batal</button>}</div>
</form>
</section>
<section className={`${card} overflow-hidden p-0`}>
<div className="p-5">
<h2 className="font-bold">Daftar produk</h2>
<p className="mt-1 text-sm text-slate-400">Produk inactive tidak tersedia untuk item baru.</p>
</div>{loading ? <p className="px-5 pb-5 text-sm text-slate-400">Memuat katalog…</p> : <div className="relative overflow-x-auto">
<table className="responsive-table w-full min-w-[760px] text-left text-sm">
<thead className="border-y border-slate-700 bg-slate-800/60 text-xs uppercase text-slate-400">
<tr>
<th className="p-4">SKU</th>
<th className="p-4">Produk</th>
<th className="p-4">Kemasan supplier</th>
<th className="p-4">Repack</th>
<th className="p-4">Status</th>
<th className="p-4 text-right">Aksi</th>
</tr>
</thead>
<tbody>{products.map((product) => <tr key={product.id} className="border-b border-slate-800">
<td className="p-4 font-mono text-teal-100" data-label="SKU">{product.sku}</td>
<td className="p-4 font-semibold" data-label="Produk">{product.name}<p className="mt-1 text-xs font-normal text-slate-500">{product.base_unit} · expiry {product.expiry_required ? "wajib" : "opsional"}</p>
</td>
<td className="p-4" data-label="Kemasan supplier">{product.supplier_pack_units} {product.base_unit} / {product.supplier_pack_label || "pack"}</td>
<td className="p-4" data-label="Repack">{product.min_outbound_units} {product.base_unit}</td>
<td className="p-4" data-label="Status">
<StatusBadge value={product.status}/>
</td>
<td className="p-4" data-label="Aksi">
<div className="flex flex-wrap items-center justify-end gap-2">
<button onClick={() => edit(product)} className="inline-flex min-h-10 items-center rounded-lg border border-slate-600 px-2.5 text-xs font-bold text-teal-300">Ubah</button>
<button onClick={() => setDeleting(product)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-red-300/40 px-2.5 text-xs font-bold text-red-200">
<Trash2 size={14}/>Hapus
</button>
</div>
</td>
</tr>)}{!products.length && <tr>
<td colSpan={6} className="p-5 text-slate-500" data-label="">Belum ada produk.</td>
</tr>}</tbody>
</table>
</div>}</section>
</div>{deleting && <ConfirmDialog title="Hapus produk?" description={`Produk ${deleting.name} akan dihapus. Produk yang telah dipakai inventori sebaiknya dibuat inactive.`} confirmLabel="Hapus produk" onClose={() => setDeleting(null)} onConfirm={() => void remove()} pending={saving}/>}</>;
}

export function SessionListPage() {
  const router = useRouter();
  const toast = useToast();
  const [sessions, setSessions] = useState<PoSession[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [refreshing, setRefreshing] = useState(false); const [query, setQuery] = useState(""); const [status, setStatus] = useState("all"); const [open, setOpen] = useState(false); const [saving, setSaving] = useState(false); const [form, setForm] = useState({ session_number: "", reference_number: "", notes: "" });
  const load = async () => { setError(""); try { setSessions((await api<ApiEnvelope<PoSession[]>>("/api/po-sessions")).data); } catch (loadError) { setError(messageFromError(loadError)); } finally { setLoading(false); setRefreshing(false); } };
  const refresh = async () => { setRefreshing(true); await load(); };
  useEffect(() => { void load(); }, []);
  const filtered = useMemo(() => sessions.filter((session) => (status === "all" || session.status === status) && `${session.session_number} ${session.reference_number ?? ""}`.toLowerCase().includes(query.toLowerCase())), [sessions, status, query]);
  const submit = async (event: FormEvent) => { event.preventDefault(); setSaving(true); setError(""); try { const result = await api<ApiEnvelope<PoSession>>("/api/po-sessions", { method: "POST", body: JSON.stringify({ session_number: form.session_number.trim(), reference_number: form.reference_number.trim() || undefined, notes: form.notes.trim() || undefined }) }); toast.success("Session PO berhasil dibuat."); router.push(`/app/admin/purchase-orders/${result.data.id}`); } catch (saveError) { const message = messageFromError(saveError); setError(message); toast.error(message); } finally { setSaving(false); } };
  return <>
<Header title="Session PO" description="Buat satu session untuk banyak item supplier, repack, RFID, dan label." action={<div className="flex flex-wrap items-center gap-2">
<RefreshButton onClick={refresh} loading={refreshing}/>
<button onClick={() => setOpen((value) => !value)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950">
<Plus size={17}/> Buat session</button>
</div>}/>{open && <section className={`${card} mb-5`}>
<h2 className="font-bold">Session PO baru</h2>
<form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
<Field label="Nomor session" required hint="Nomor unik untuk satu pekerjaan PO. Gunakan format tahun dan urutan agar mudah dicari, misalnya PO-2026-001.">
<input required value={form.session_number} onChange={(event) => setForm({ ...form, session_number: event.target.value })} placeholder="Contoh: PO-2026-001" className={input}/>
</Field>
<Field label="Nomor referensi" hint="Nomor dokumen PO dari supplier atau sistem internal. Boleh dikosongkan bila belum ada.">
<input value={form.reference_number} onChange={(event) => setForm({ ...form, reference_number: event.target.value })} placeholder="Contoh: PR-2026-0142" className={input}/>
</Field>
<Field label="Catatan" hint="Catatan singkat untuk petugas gudang, misalnya jadwal pengiriman atau prioritas rak. Boleh dikosongkan.">
<input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Contoh: Kirim pagi, prioritas rak A" className={input}/>
</Field>
<div className="sm:col-span-2 lg:col-span-3">
<ErrorList messages={error ? [error] : []}/>
<button disabled={saving} className="mt-3 min-h-11 w-full rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50 sm:w-auto">{saving ? "Membuat…" : "Buat dan buka session"}</button>
</div>
</form>
</section>}<section className={`${card} p-0`}>
<div className="flex flex-col gap-3 border-b border-slate-700 p-5 md:flex-row">
<div className="relative flex flex-1 items-center">
<label className="relative flex-1">
<Search size={16} className="pointer-events-none absolute left-3 top-3 text-slate-500"/>
<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari nomor session atau referensi…" aria-label="Cari session" className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-950 py-2 pl-9 pr-10 outline-none focus:border-teal-300"/>
</label>
<span className="absolute right-2 top-2">
<InfoHint align="right" text="Ketik sebagian nomor session atau nomor referensi. Pencarian tidak membedakan huruf besar dan kecil."/>
</span>
</div>
<div className="flex items-center gap-2">
<select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter status session" className="min-h-11 flex-1 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 md:flex-none">
<option value="all">Semua status</option>
<option value="active">Aktif</option>
<option value="completed">Selesai</option>
<option value="cancelled">Dibatalkan</option>
</select>
<InfoHint text="Filter daftar berdasarkan status: active masih berjalan, completed selesai, cancelled dibatalkan."/>
</div>
</div>{loading ? <p className="p-5 text-sm text-slate-400">Memuat session…</p> : <div className="overflow-x-auto">
<table className="responsive-table w-full min-w-[680px] text-left text-sm">
<thead className="bg-slate-800/60 text-xs uppercase text-slate-400">
<tr>
<th className="p-4">Session</th>
<th className="p-4">Referensi</th>
<th className="p-4">Item</th>
<th className="p-4">Status</th>
<th className="p-4 text-right">Aksi</th>
</tr>
</thead>
<tbody>{filtered.map((session) => <tr key={session.id} className="border-t border-slate-800">
<td className="p-4 font-mono font-bold text-teal-100" data-label="Session">{session.session_number}</td>
<td className="p-4 text-slate-300" data-label="Referensi">{session.reference_number || "—"}</td>
<td className="p-4" data-label="Item">{session.items?.length ?? 0}</td>
<td className="p-4" data-label="Status">
<StatusBadge value={session.status}/>
</td>
<td className="p-4 text-right" data-label="Aksi">
<Link href={`/app/admin/purchase-orders/${session.id}`} className="inline-flex min-h-10 items-center rounded-lg border border-slate-600 px-2.5 text-xs font-bold text-teal-300">Buka detail</Link>
</td>
</tr>)}{!filtered.length && <tr>
<td colSpan={5} className="p-5 text-slate-500" data-label="">Session tidak ditemukan.</td>
</tr>}</tbody>
</table>
</div>}</section>{!open && <ErrorList messages={error ? [error] : []}/>}</>;
}
