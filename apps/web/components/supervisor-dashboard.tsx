"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  Copy,
  History,
  ListChecks,
  MessageCircle,
  PackageCheck,
  ShieldCheck,
  Tags,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, type ApiEnvelope, type SupervisorActivity, type SupervisorAttentionGroup, type SupervisorMonitoring } from "@/lib/api";
import { ErrorList, PageState, useToast } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";
import { copyText, reminderText, whatsappUrl } from "@/lib/supervisor-reminders";

const card = "ui-card";

const timeFormat = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" });
const shortDateFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });

function formatDate(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatTime(value?: string | null) {
  if (!value) return "—";
  return timeFormat.format(new Date(value));
}

function formatDay(value?: string | null) {
  if (!value) return "—";
  return shortDateFormat.format(new Date(value));
}

function shortUid(value?: string | null) {
  if (!value) return "—";
  return value.length > 10 ? `…${value.slice(-6)}` : value;
}

function relativeSince(value: string | null | undefined, now: number) {
  if (!value) return "baru saja";
  const moment = new Date(value).getTime();
  if (!Number.isFinite(moment)) return "baru saja";
  const seconds = Math.max(0, Math.round((now - moment) / 1000));
  if (seconds < 60) return `${seconds} detik lalu`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  return `${Math.round(hours / 24)} hari lalu`;
}

function daysSince(value?: string | null) {
  if (!value) return null;
  const then = new Date(value);
  if (Number.isNaN(then.getTime())) return null;
  const start = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime();
  const today = new Date();
  const current = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.max(0, Math.round((current - start) / 86400000));
}

function attentionDetails(item: SupervisorAttentionGroup["items"][number]) {
  return [
    item.sku ? `Kode produk ${item.sku}` : "",
    item.pack_number !== null ? `Paket #${item.pack_number}` : "",
    item.units !== null ? `${item.units} ${item.base_unit || "pcs"}` : "",
    item.label_code ? `Label ${item.label_code}` : "",
    item.rfid_number ? `RFID ${item.rfid_number.length > 10 ? `...${item.rfid_number.slice(-6)}` : item.rfid_number}` : "",
    item.session_number ? `Sesi ${item.session_number}` : "",
    item.rack_code ? `Rak ${item.rack_code}` : "",
    item.age_days !== null ? `${item.age_days} hari` : "",
  ].filter(Boolean);
}

// Istilah teknis di API diterjemahkan ke bahasa gudang sehari-hari.
const stageLabel: Record<string, string> = {
  expired: "Sudah kedaluwarsa",
  "1_month": "Kurang dari 1 bulan",
  "2_month": "1–2 bulan lagi",
  "3_month": "2–3 bulan lagi",
  "4_month": "3–4 bulan lagi",
  "5_month": "4–5 bulan lagi",
};

const stageOrder = ["expired", "1_month", "2_month", "3_month", "4_month", "5_month"] as const;

const lifecycleLabel: Record<string, string> = {
  registered: "Nomor RFID didaftarkan",
  assigned_to_pack: "RFID dipasang ke paket",
  label_printed: "Label dicetak",
  po_completed: "Pesanan selesai",
  placed: "Paket masuk rak",
  relocated: "Paket pindah rak",
  stocktake_seen: "Terbaca saat opname",
  stocktake_submitted: "Opname selesai (final)",
  outbound: "Paket keluar gudang",
  trash: "Paket dibuang",
  available_for_reuse: "RFID siap dipakai lagi",
  retired: "RFID dipensiunkan",
};

const movementLabel: Record<string, string> = {
  placement: "Paket masuk rak",
  relocation: "Paket pindah rak",
  outbound: "Paket keluar gudang",
  trash: "Paket dibuang",
};

const eventLabels: Record<string, string> = {
  registered: "Nomor RFID didaftarkan",
  assigned_to_pack: "Dipakai pada paket",
  label_printed: "Label dicetak",
  po_completed: "Pesanan selesai",
  placed: "Masuk rak",
  relocated: "Pindah rak",
  stocktake_seen: "Terbaca saat opname",
  stocktake_submitted: "Opname selesai (final)",
  outbound: "Keluar gudang",
  trash: "Dibuang",
  available_for_reuse: "RFID siap dipakai lagi",
  retired: "RFID dipensiunkan",
};

function activityLabel(item: SupervisorActivity) {
  if (item.type === "movement") return movementLabel[item.movement_type || ""] || "Pergerakan barang";
  if (item.type === "stocktake") return item.title;
  return lifecycleLabel[item.event_type || ""] || item.title;
}

function activityDetail(item: SupervisorActivity) {
  if (!item.description) return "";
  const uid = item.rfid_number;
  const shortened = uid && item.description.includes(uid) ? item.description.replace(uid, shortUid(uid)) : item.description;
  return shortened.replace("— →", "luar rak →").replace("→ —", "→ keluar");
}

function scoreToneClass(value: number) {
  if (value >= 85) return { text: "text-emerald-300", bar: "bg-emerald-500" };
  if (value >= 70) return { text: "text-teal-200", bar: "bg-teal-300" };
  if (value >= 50) return { text: "text-amber-200", bar: "bg-amber-400" };
  return { text: "text-red-200", bar: "bg-red-500" };
}

type ScoreCheck = {
  key: string;
  label: string;
  value: number;
  hint: string;
  fix: string | null;
  impact: number;
  href: string;
};

function ScoreRow({ check }: { check: ScoreCheck }) {
  const tone = scoreToneClass(check.value);
  const safe = Math.max(0, Math.min(100, Math.round(check.value)));
  const body = <>
    <div className="flex items-baseline justify-between gap-3">
      <p className="text-sm font-semibold text-slate-100">{check.label}</p>
      <p className={`text-sm font-black ${tone.text}`}>{safe}%</p>
    </div>
    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={check.label} aria-valuenow={safe} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${safe}%` }}/>
    </div>
    <p className="mt-1 text-xs text-slate-500">{check.hint}</p>
    {check.fix && (
      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-bold text-teal-200">
        {check.fix}
        {check.impact > 0 && <span className="rounded-full bg-teal-300/10 px-2 py-0.5 text-teal-200">bisa naik +{check.impact} poin</span>}
        <span aria-hidden="true">→</span>
      </p>
    )}
  </>;
  if (!check.fix) return <div>{body}</div>;
  return <Link href={check.href} className="-mx-1.5 block rounded-lg p-1.5 transition hover:bg-slate-800/60">{body}</Link>;
}

const severityStyle: Record<string, { wrap: string; text: string; chip: string }> = {
  danger: { wrap: "border-red-300/40 bg-red-300/10", text: "text-red-200", chip: "bg-red-300/10 text-red-200 border-red-300/40" },
  warning: { wrap: "border-amber-300/40 bg-amber-300/10", text: "text-amber-200", chip: "bg-amber-300/10 text-amber-200 border-amber-300/40" },
  info: { wrap: "border-blue-300/30 bg-blue-300/10", text: "text-blue-200", chip: "bg-blue-300/10 text-blue-200 border-blue-300/40" },
};

const categoryLabel: Record<string, string> = {
  risk: "Stok berisiko",
  blocked: "Proses tertahan",
  data: "Data belum lengkap",
};

/**
 * Satu "case" kerja: judul, penjelasan singkat, daftar barang, lalu tombol
 * pengingat WhatsApp + salin teks. Semua case tampil supaya kepala gudang
 * tidak perlu mencari ke menu lain.
 */
function CaseCard({ group, defaultOpen }: { group: SupervisorAttentionGroup; defaultOpen: boolean }) {
  const tone = severityStyle[group.severity] || severityStyle.info;
  const toast = useToast();
  const shown = group.items.slice(0, 5);
  const rest = group.total - shown.length;

  const handleCopy = async () => {
    const ok = await copyText(reminderText(group));
    if (ok) toast.success("Teks pengingat disalin. Tinggal tempel di WhatsApp.");
    else toast.error("Teks gagal disalin. Buka WhatsApp lalu ketik manual.");
  };

  return <details open={defaultOpen} className={`group rounded-xl border ${tone.wrap}`}>
    <summary className="flex cursor-pointer list-none items-start justify-between gap-3 p-3.5">
      <div className="min-w-0">
        <p className={`text-sm font-bold ${tone.text}`}>{group.title}</p>
        <p className="mt-0.5 text-xs text-slate-500">{group.explanation}</p>
      </div>
      <span className="flex shrink-0 items-center gap-2">
        <span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${tone.chip}`}>{categoryLabel[group.category] || "Perlu dicek"}</span>
        <ChevronDown size={18} className="text-slate-400 transition group-open:rotate-180" aria-hidden="true"/>
      </span>
    </summary>
    <div className="border-t border-slate-700/60 p-3.5 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2.5 py-1 text-xs font-black ${tone.chip}`}>{group.total} tugas aktif</span>
        <span className="rounded-full border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs font-bold text-slate-400">Detail ada di Daftar tugas</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={group.href} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-teal-300/50 px-3 py-2 text-xs font-bold text-teal-200 hover:bg-teal-300/10">
          <ListChecks size={15} aria-hidden="true"/> Lihat detail & selesaikan
        </Link>
        <a href={whatsappUrl(reminderText(group))} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500">
          <MessageCircle size={15} aria-hidden="true"/> WA ringkas
        </a>
        <button onClick={() => void handleCopy()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 hover:border-teal-300">
          <Copy size={15} aria-hidden="true"/> Salin ringkas
        </button>
      </div>
    </div>
    <div className="hidden border-t border-slate-700/60 p-3.5 pt-3">
      {shown.length
        ? <ul className="space-y-2">
            {shown.map((item) => <li key={item.id} className="rounded-lg border border-slate-700 bg-white p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-slate-100">{item.product_name || item.title}</p>
                  <p className="mt-0.5 break-words text-xs text-slate-500">{attentionDetails(item).join(" · ") || item.subtitle}</p>
                </div>
                {item.badge && <span className="shrink-0 rounded-full border border-slate-600 px-2 py-0.5 text-xs font-bold text-slate-300">{item.badge}</span>}
              </div>
              {item.meta.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5">
                {item.meta.map((meta) => <li key={meta} className="rounded-md bg-slate-800/60 px-2 py-0.5 text-xs text-slate-400">{meta}</li>)}
                {item.expires_on && <li className="rounded-md bg-slate-800/60 px-2 py-0.5 text-xs text-amber-200">Kedaluwarsa {formatDay(item.expires_on)}</li>}
              </ul>}
              <div className="mt-2 flex flex-wrap gap-2">
                {item.href && <Link href={item.href} className="inline-flex min-h-11 items-center text-xs font-bold text-teal-200 hover:text-teal-300">Riwayat / detail</Link>}
                <a href={whatsappUrl(reminderText({ ...group, total: 1, items: [item] }))} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-emerald-300/40 px-2.5 text-xs font-bold text-emerald-200"><MessageCircle size={14}/> WA</a>
                <button onClick={() => void copyText(reminderText({ ...group, total: 1, items: [item] }))} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-600 px-2.5 text-xs font-bold text-slate-300"><Copy size={14}/> Salin</button>
              </div>
              {item.href && <Link href={item.href} className="mt-2 inline-block text-xs font-bold text-teal-200 hover:text-teal-300">Buka halaman terkait →</Link>}
            </li>)}
          </ul>
        : <p className="text-sm text-slate-500">Rincian barang belum tersedia untuk case ini.</p>}
      {rest > 0 && <p className="mt-2 text-xs font-semibold text-slate-500">… dan {rest} lainnya. Pesan pengingat hanya memuat 5 barang pertama.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <a href={whatsappUrl(reminderText(group))} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500">
          <MessageCircle size={15} aria-hidden="true"/> Kirim WhatsApp
        </a>
        <button onClick={() => void handleCopy()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 hover:border-teal-300">
          <Copy size={15} aria-hidden="true"/> Salin teks
        </button>
        <Link href={group.href} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 hover:border-teal-300">
          <ListChecks size={15} aria-hidden="true"/> Lihat semua ({group.total})
        </Link>
      </div>
    </div>
  </details>;
}

function CountCard({ title, value, detail, href, icon: Icon, tone = "teal" }: { title: string; value: number; detail: string; href: string; icon: LucideIcon; tone?: "teal" | "amber" | "blue" }) {
  const tones = {
    teal: "border-teal-300/30 bg-teal-300/10 text-teal-200",
    amber: "border-amber-300/30 bg-amber-300/10 text-amber-200",
    blue: "border-blue-300/30 bg-blue-300/10 text-blue-200",
  };
  const displayDetail = title === "Total paket"
    ? detail.replace("di rak", "sudah ditempatkan").replace("belum ditempatkan", "menunggu Placement")
    : detail;
  const displayValue = title === "Rak"
    ? value + Number(detail.match(/(\d+) tidak aktif/)?.[1] || 0)
    : value;
  return <Link href={href} className={`flex min-h-[118px] flex-col justify-between rounded-xl border p-3 transition hover:-translate-y-0.5 hover:border-teal-200 ${tones[tone]}`}>
    <div className="flex items-start justify-between gap-2"><p className="text-xs font-black uppercase tracking-wide">{title}</p><Icon size={17} aria-hidden="true"/></div>
    <div><p className="text-3xl font-black text-slate-100">{displayValue}</p><p className="mt-0.5 text-xs font-semibold text-slate-400">{displayDetail}</p></div>
  </Link>;
}

export function SupervisorDashboardPage() {
  const [data, setData] = useState<SupervisorMonitoring | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const toast = useToast();

  const load = async () => {
    setError("");
    try {
      const response = await api<ApiEnvelope<SupervisorMonitoring>>("/api/supervisor/monitoring");
      setData(response.data);
      setNow(Date.now());
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Data gudang gagal dimuat.";
      setError(message);
    }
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
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => { void load(); }, 60000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  if (!data && !error) return <PageState>Memuat kondisi gudang…</PageState>;
  if (!data) return <><ErrorList messages={[error]}/><button onClick={() => void load()} className="mt-4 min-h-11 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200">Coba lagi</button></>;

  const { summary } = data;
  const packs = summary.packs;
  const unplaced = packs.unplaced;
  const rackStock = data.stock_by_rack;
  const maxRackPacks = Math.max(1, ...rackStock.map((item) => item.packs));

  const discrepancySessions = data.exceptions.filter((item) => item.kind === "stocktake_discrepancy");
  const rejectedScans = data.exceptions.filter((item) => item.kind === "scan_rejected");
  const attentionGroups = data.attention ?? [];
  const groupHref = (kind: string, fallback = "/app/supervisor/tasks") => attentionGroups.find((group) => group.kind === kind)?.href ?? fallback;

  // Skor kesiapan: gabungan 3 pemeriksaan yang dapat diverifikasi sistem.
  const placementBase = packs.placed + unplaced;
  const placementScore = placementBase ? Math.round((packs.placed / placementBase) * 100) : 100;
  const expiryScore = packs.total ? Math.max(0, Math.round((1 - data.expiry_notifications.length / packs.total) * 100)) : 100;
  const accuracyScore = Math.max(0, 100 - discrepancySessions.length * 20);
  const score = Math.round(placementScore * 0.5 + expiryScore * 0.25 + accuracyScore * 0.25);
  const scoreLabel = score >= 85 ? "Sehat" : score >= 70 ? "Cukup" : score >= 50 ? "Perlu perhatian" : "Perlu tindakan";
  const overallTone = scoreToneClass(score);

  // Tiap pemeriksaan diberi "cara memperbaiki" + dampak poin, jadi kalau
  // angkanya belum 100 kepala gudang tahu harus ke mana.
  const checks: ScoreCheck[] = [
    {
      key: "placement",
      label: "Placement awal selesai",
      value: placementScore,
      hint: `${packs.placed} dari ${placementBase} paket dalam alur rak sudah ditempatkan. ${packs.outbound + packs.trash} paket sudah keluar atau dibuang.`,
      fix: unplaced > 0 ? `${unplaced} paket belum punya rak. Buka daftar proses tertahan` : null,
      impact: Math.round((100 - placementScore) * 0.5),
      href: "/app/supervisor/tasks?filter=blocked",
    },
    {
      key: "expiry",
      label: "Tanggal kedaluwarsa aman",
      value: expiryScore,
      hint: `${data.expiry_notifications.length} dari ${packs.total} paket masuk daftar pengingat.`,
      fix: data.expiry_notifications.length > 0 ? `${data.expiry_notifications.length} paket perlu diperiksa tanggalnya. Buka daftarnya` : null,
      impact: Math.round((100 - expiryScore) * 0.25),
      href: groupHref("expiry_expired", groupHref("expiry_soon", groupHref("expiry_missing"))),
    },
    {
      key: "stocktake",
      label: "Hasil opname final bersih",
      value: accuracyScore,
      hint: `${discrepancySessions.length} laporan masih berselisih${rejectedScans.length ? ` · ${rejectedScans.length} scan gagal` : ""}.`,
      fix: discrepancySessions.length > 0 ? `${discrepancySessions.length} laporan final perlu ditindaklanjuti. Buka daftarnya` : null,
      impact: Math.round((100 - accuracyScore) * 0.25),
      href: groupHref("stocktake_discrepancy"),
    },
  ];

  checks[2].hint = `${discrepancySessions.length} laporan final memiliki selisih${rejectedScans.length ? `; ${rejectedScans.length} RFID ditolak saat scan` : ""}. Barang yang tidak terbaca perlu dicek fisik di rak; RFID yang ditolak perlu dicek kodenya.`;

  const repairs = checks.filter((check) => check.fix && check.impact > 0).sort((a, b) => b.impact - a.impact);
  const priority = repairs[0];
  const primaryCase = attentionGroups[0];

  const todayKey = new Date().toDateString();
  const todayActivities = data.activities.filter((item) => item.occurred_at && new Date(item.occurred_at).toDateString() === todayKey);
  const countToday = (predicate: (item: SupervisorActivity) => boolean) => todayActivities.filter(predicate).length;
  const todayIn = countToday((item) => item.event_type === "placed" || item.movement_type === "placement");
  const todayOut = countToday((item) => item.event_type === "outbound" || item.movement_type === "outbound");
  const todayMove = countToday((item) => item.event_type === "relocated" || item.movement_type === "relocation");
  const todayTrash = countToday((item) => item.event_type === "trash" || item.movement_type === "trash");
  const todayStocktake = countToday((item) => item.type === "stocktake");
  const narrativeParts = [
    todayIn ? `${todayIn} paket masuk rak` : "",
    todayOut ? `${todayOut} paket keluar` : "",
    todayMove ? `${todayMove} pindah rak` : "",
    todayTrash ? `${todayTrash} paket dibuang` : "",
    todayStocktake ? `${todayStocktake} aktivitas opname` : "",
  ].filter(Boolean);
  const narrative = narrativeParts.length ? `tercatat ${narrativeParts.join(", ")}.` : "belum ada pergerakan barang yang tercatat.";

  const lastStocktake = data.activities.find((item) => item.type === "stocktake" && item.status === "submitted");
  const lastStocktakeDays = daysSince(lastStocktake?.occurred_at);

  const expiryBuckets = stageOrder.map((stage) => {
    const items = data.expiry_notifications.filter((item) => item.stage === stage);
    const nearest = items.map((item) => item.expires_on).sort()[0];
    return { stage, label: stageLabel[stage], count: items.length, nearest };
  });
  const maxExpiryCount = Math.max(1, ...expiryBuckets.map((bucket) => bucket.count));

  return <>
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="mb-1.5 text-xs font-black uppercase tracking-[.18em] text-teal-200">Gudang · ringkasan</p>
        <h1 className="text-2xl font-black md:text-3xl">Kondisi gudang hari ini</h1>
        <p className="mt-1.5 text-sm text-slate-500">Data per {formatTime(data.generated_at)} · diperbarui {relativeSince(data.generated_at, now)}.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300">
          <input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} className="size-4 accent-teal-600"/>
          Perbarui otomatis
        </label>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>
    </header>

    <section className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-300/30 bg-teal-300/10 px-4 py-3">
      <p className="flex items-start gap-2.5 text-sm font-semibold text-slate-200"><CheckCircle2 size={18} className="mt-0.5 shrink-0 text-teal-200" aria-hidden="true"/>Hari ini {narrative}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-slate-500">
        {primaryCase && <p>Paling mendesak: <span className="text-amber-200">{primaryCase.title.toLowerCase()}</span></p>}
        <p>{lastStocktakeDays === null ? "Belum pernah ada opname yang dikirim" : `Opname terakhir ${lastStocktakeDays} hari lalu`}</p>
      </div>
    </section>

    <section aria-label="Ringkasan jumlah gudang" className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
      <CountCard title="Rak" value={data.summary.rack_summary.active} detail={`${data.summary.rack_summary.active} aktif · ${data.summary.rack_summary.inactive} tidak aktif`} href="#rak" icon={Warehouse}/>
      <CountCard title="Katalog produk" value={data.summary.catalog.total} detail={`${data.summary.catalog.active} aktif · ${data.summary.catalog.inactive} tidak aktif`} href="/app/supervisor/products" icon={Tags} tone="blue"/>
      <CountCard title="Total paket" value={packs.total} detail={`${packs.placed} di rak · ${packs.unplaced} belum ditempatkan · ${packs.outbound} keluar · ${packs.trash} dibuang`} href="/app/supervisor/racks" icon={PackageCheck}/>
      <CountCard title="Opname" value={summary.stocktakes.submitted + (summary.stocktakes.draft || 0)} detail={`${summary.stocktakes.draft || 0} draft · ${summary.stocktakes.submitted} selesai`} href="/app/supervisor/history" icon={History}/>
    </section>

    <p className="-mt-2 mb-5 text-xs text-slate-500">Catatan paket: <span className="font-semibold text-slate-300">{placementBase} paket dalam alur rak</span> = {packs.placed} sudah ditempatkan + {packs.unplaced} menunggu Placement. {packs.outbound + packs.trash} paket sudah keluar atau dibuang, sehingga total tercatat tetap {packs.total}.</p>

    <div className="mb-5 grid items-stretch gap-4 xl:grid-cols-[.85fr_1.15fr]">
      <section className={`${card} supervisor-panel supervisor-panel--primary flex h-full flex-col`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100">Kesiapan gudang</h2>
            <p className="text-xs text-slate-500">3 pemeriksaan: Placement, kedaluwarsa, dan opname</p>
          </div>
          <ShieldCheck size={22} className="text-teal-200" aria-hidden="true"/>
        </div>
        <p className={`mt-3 text-5xl font-black ${overallTone.text}`}>{score}<span className="text-xl font-bold text-slate-500">/100</span></p>
        <p className={`mt-1 text-sm font-bold ${overallTone.text}`}>{scoreLabel}</p>
        <p className="mt-1 text-sm text-slate-500">{priority ? `Prioritas utama: ${priority.label.toLowerCase()}.` : "Semua pemeriksaan penuh. Pertahankan kebiasaan ini."}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
          <span className="rounded-full border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-slate-300">{packs.placed} paket sudah ditempatkan</span>
        </div>
        <details className="mt-4 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
          <summary className="cursor-pointer text-xs font-black text-teal-200">Dari mana angka ini? (klik untuk lihat cara memperbaiki)</summary>
          <div className="mt-3 space-y-3.5">
            {checks.map((check) => <ScoreRow key={check.key} check={check}/>)}
          </div>
        </details>
        {repairs.length > 0 && <div className="mt-3 rounded-xl border border-teal-300/30 bg-slate-800/60 p-3">
          <p className="text-xs font-black text-teal-200">Langkah perbaikan (mulai dari poin terbesar)</p>
          <ol className="mt-2 space-y-2">
            {repairs.map((check, index) => <li key={check.key}>
              <Link href={check.href} className="flex items-start justify-between gap-2 rounded-lg border border-slate-700 bg-white p-2.5 text-xs hover:border-teal-300">
                <span className="font-bold text-slate-200">{index + 1}. {check.fix}</span>
                <span className="shrink-0 font-black text-teal-200">+{check.impact} poin</span>
              </Link>
            </li>)}
          </ol>
          <p className="mt-2 text-xs text-slate-500">Bobot penilaian: penempatan 40, tag RFID 20, tanggal kedaluwarsa 20, hasil opname 20.</p>
        </div>}
        <details className="mt-3 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
          <summary className="cursor-pointer text-xs font-black text-teal-200">Cara membaca aktivitas dari mobile</summary>
          <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-400">
            <li><span className="font-bold text-slate-200">Placement:</span> penempatan awal paket ber-RFID ke rak aktif. Jika belum berhasil, paket tetap berstatus belum ditempatkan.</li>
            <li><span className="font-bold text-slate-200">Relokasi:</span> memindahkan paket yang sudah ditempatkan dari rak asal ke rak aktif tujuan. Jumlah paket tidak bertambah; lokasinya yang berubah.</li>
            <li><span className="font-bold text-slate-200">Opname:</span> membuat sesi dari paket yang sudah ditempatkan, scan isi rak, lalu submit. Draft masih bisa dikerjakan; selesai/final tidak bisa diedit lagi.</li>
          </ul>
        </details>
      </section>

      <section id="tugas" className={`${card} supervisor-panel supervisor-panel--primary flex h-full flex-col`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100">Perlu dikerjakan</h2>
            <p className="text-xs text-slate-500">Semua pekerjaan yang masih menggantung, dari yang paling mendesak.</p>
          </div>
          <span className="rounded-full border border-amber-300/40 bg-amber-300/10 px-2.5 py-1 text-xs font-black text-amber-200">{attentionGroups.length} jenis pekerjaan</span>
        </div>
        {attentionGroups.length
          ? <div className="mt-3 space-y-2.5">
              {attentionGroups.map((group, index) => <CaseCard key={group.kind} group={group} defaultOpen={index === 0}/>)}
            </div>
          : <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-300/40 bg-emerald-300/10 p-4">
              <CheckCircle2 size={22} className="text-emerald-300" aria-hidden="true"/>
              <div><p className="font-bold text-emerald-300">Semua beres</p><p className="text-sm text-slate-500">Tidak ada yang perlu dikerjakan sekarang.</p></div>
            </div>}
        {attentionGroups.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
          <p className="text-xs text-slate-500">Butuh daftar penuh, pencarian, dan filter?</p>
          <Link href="/app/supervisor/tasks" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-teal-300/50 px-3 py-2 text-xs font-bold text-teal-200 hover:bg-teal-300/10">
            <ListChecks size={15} aria-hidden="true"/> Buka daftar tugas
          </Link>
        </div>}
      </section>
    </div>

    <div className="mb-5 grid gap-4 xl:grid-cols-2">
      <section id="rak" className={`${card} supervisor-panel supervisor-panel--short`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-100"><Warehouse size={18} className="text-teal-200" aria-hidden="true"/> Isi rak sekarang</h2>
            <p className="text-xs text-slate-500">Jumlah paket yang saat ini berstatus ditempatkan. Relokasi hanya mengubah lokasinya.</p>
          </div>
          <span className="text-xs font-bold text-slate-500">{packs.placed} paket sudah ditempatkan</span>
        </div>
        {rackStock.length
          ? <div className="rack-status-only mt-4 space-y-3.5">
              {rackStock.map((item) => <div key={item.rack.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-bold text-slate-100">{item.packs} paket</p>
                  <p className="text-sm font-bold text-slate-100">{item.rack.code}{item.rack.name && item.rack.name !== item.rack.code ? <span className="font-normal text-slate-500"> · {item.rack.name}</span> : null}</p>
                  <p className="text-xs font-bold text-slate-500">{item.packs} paket · {item.units} pcs</p>
                </div>
                <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={`Isi ${item.rack.code}`} aria-valuenow={item.packs} aria-valuemin={0} aria-valuemax={maxRackPacks}>
                  <div className="h-full rounded-full bg-teal-300" style={{ width: `${Math.max(4, Math.round((item.packs / maxRackPacks) * 100))}%` }}/>
                </div>
              </div>)}
            </div>
          : <div className="mt-4 rounded-xl border border-amber-300/40 bg-amber-300/10 p-4">
              <p className="flex items-center gap-2 font-bold text-amber-200"><AlertTriangle size={18} aria-hidden="true"/> Belum ada barang di rak</p>
              <p className="mt-1 text-sm text-slate-500">{unplaced ? `Masih ada ${unplaced} paket berlabel yang menunggu ditempatkan.` : "Semua paket sudah diproses."} Minta petugas melakukan <b>Placement</b> dari aplikasi handheld: scan RFID paket, lalu scan rak tujuan.</p>
            </div>}
      </section>

      <section id="kedaluwarsa" className={`${card} supervisor-panel supervisor-panel--short`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-100"><BellRing size={18} className="text-amber-200" aria-hidden="true"/> Yang mendekati kedaluwarsa</h2>
            <p className="text-xs text-slate-500">Dihitung per paket. Dahulukan yang paling dekat tanggalnya.</p>
          </div>
          <span className="text-xs font-bold text-slate-500">{data.expiry_notifications.length ? `${data.expiry_notifications.length} paket` : "Tidak ada"}</span>
        </div>
        {data.expiry_notifications.length
          ? <div className="mt-4 space-y-2.5">
              {expiryBuckets.map((bucket) => {
                const danger = bucket.stage === "expired";
                return <div key={bucket.stage} className={`rounded-xl border p-3 ${bucket.count ? (danger ? "border-red-300/40 bg-red-300/10" : "border-amber-300/40 bg-amber-300/10") : "border-slate-700 bg-slate-800/60"}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className={`text-sm font-bold ${bucket.count ? (danger ? "text-red-200" : "text-amber-200") : "text-slate-300"}`}>{bucket.label}</p>
                    <p className={`text-xs font-bold ${bucket.count ? "text-slate-200" : "text-slate-500"}`}>{bucket.count ? `${bucket.count} paket` : "Aman"}</p>
                  </div>
                  {bucket.count > 0 && <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={bucket.label} aria-valuenow={bucket.count} aria-valuemin={0} aria-valuemax={maxExpiryCount}>
                    <div className={`h-full rounded-full ${danger ? "bg-red-500" : "bg-amber-400"}`} style={{ width: `${Math.max(6, Math.round((bucket.count / maxExpiryCount) * 100))}%` }}/>
                  </div>}
                  {bucket.count > 0 && <p className="mt-1.5 text-xs text-slate-500">Tanggal terdekat: {formatDay(bucket.nearest)}</p>}
                </div>;
              })}
            </div>
          : <p className="mt-4 rounded-xl border border-emerald-300/40 bg-emerald-300/10 p-3 text-sm font-semibold text-emerald-300">Tidak ada barang yang mendekati kedaluwarsa.</p>}
      </section>
    </div>

  </>;
}
