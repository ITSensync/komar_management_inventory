"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { ClipboardCheck, Clock3, History as HistoryIcon, PackageSearch } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type ApiEnvelope, type SupervisorHistoryItem, type SupervisorMonitoring } from "@/lib/api";
import { ErrorList, PageState } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";

function formatDate(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function shortUid(value?: string | null) {
  if (!value) return "—";
  return value.length > 10 ? `…${value.slice(-6)}` : value;
}

function localDateKey(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const stocktakeResultLabel: Record<string, string> = {
  pending: "Menunggu scan",
  matched: "Sesuai",
  missing: "Tidak terbaca",
  lifecycle_changed: "Beda rak/status",
};

function historyItemDescription(item: SupervisorHistoryItem, kind: "placement" | "relocation" | "stocktake") {
  const parts = [
    item.sku || "",
    item.pack_number !== null && item.pack_number !== undefined ? `Paket #${item.pack_number}` : "",
    `${item.units} ${item.base_unit || "unit"}`,
    item.rfid_number ? `RFID ${shortUid(item.rfid_number)}` : "",
  ];
  if (kind === "stocktake") {
    parts.push(item.session_number ? `Sesi ${item.session_number}` : "");
    parts.push(item.stocktake_result ? `Hasil: ${stocktakeResultLabel[item.stocktake_result] || item.stocktake_result}` : "");
    if (item.observed_rack && item.expected_rack && item.observed_rack !== item.expected_rack) {
      parts.push(`Rak ${item.expected_rack} → ${item.observed_rack}`);
    } else if (item.observed_rack || item.expected_rack) {
      parts.push(`Rak ${item.observed_rack || item.expected_rack}`);
    }
  } else if (kind === "relocation") {
    if (item.from_rack || item.to_rack) parts.push(`Rak ${item.from_rack || "luar"} → ${item.to_rack || "luar"}`);
  } else if (item.to_rack) {
    parts.push(`Rak ${item.to_rack}`);
  }
  return parts.filter(Boolean).join(" · ");
}

function ActivityGlyph({ type }: { type: string }) {
  const Icon = type === "stocktake" ? ClipboardCheck : type === "movement" ? PackageSearch : HistoryIcon;
  const tone = type === "stocktake"
    ? "bg-teal-300/10 text-teal-200"
    : type === "movement"
      ? "bg-amber-300/10 text-amber-200"
      : "bg-slate-800 text-slate-400";
  return <span className={`grid size-9 shrink-0 place-items-center rounded-full ${tone}`} aria-hidden="true"><Icon size={16}/></span>;
}

export function SupervisorHistoryPage() {
  const [data, setData] = useState<SupervisorMonitoring | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"placement" | "relocation" | "stocktake">("placement");
  const [historyDate, setHistoryDate] = useState("");
  const [historySku, setHistorySku] = useState("all");
  const [stocktakeStatus, setStocktakeStatus] = useState<"all" | "draft" | "submitted">("all");

  const load = async () => {
    setError("");
    try {
      const response = await api<ApiEnvelope<SupervisorMonitoring>>("/api/supervisor/monitoring");
      setData(response.data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Riwayat gagal dimuat.");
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

  const historyGroup = data?.history?.[historyFilter];
  const historyBaseItems = useMemo(() => (historyGroup?.items ?? []).filter((item) => (
    (!historyDate || localDateKey(item.occurred_at) === historyDate) &&
    (historyFilter !== "stocktake" || stocktakeStatus === "all" || item.session_status === stocktakeStatus)
  )), [historyGroup, historyDate, historyFilter, stocktakeStatus]);
  const historySkuSummary = useMemo(() => {
    const uniquePacks = new Map<string, SupervisorHistoryItem>();
    for (const item of historyBaseItems) {
      const key = item.pack_plan_id || item.id;
      if (!uniquePacks.has(key)) uniquePacks.set(key, item);
    }
    const bySku = new Map<string, { sku: string | null; product_name: string | null; base_unit: string | null; packs: number; units: number }>();
    let totalPacks = 0;
    for (const item of uniquePacks.values()) {
      const units = Number(item.units || 0);
      totalPacks += 1;
      const key = item.sku || "";
      const current = bySku.get(key) || {
        sku: item.sku || null,
        product_name: item.product_name || null,
        base_unit: item.base_unit || null,
        packs: 0,
        units: 0,
      };
      current.packs += 1;
      current.units += units;
      if (!current.product_name && item.product_name) current.product_name = item.product_name;
      if (!current.base_unit && item.base_unit) current.base_unit = item.base_unit;
      bySku.set(key, current);
    }
    return {
      totalPacks,
      rows: [...bySku.values()].sort((a, b) => (a.sku || "").localeCompare(b.sku || "", "id")),
    };
  }, [historyBaseItems]);
  const filteredHistoryItems = useMemo(() => historyBaseItems
    .filter((item) => historySku === "all" || (item.sku || "") === historySku)
    .sort((a, b) => (a.sku || "").localeCompare(b.sku || "", "id") || new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime()), [historyBaseItems, historySku]);

  if (!data && !error) return <PageState>Memuat riwayat…</PageState>;
  if (!data) return <><ErrorList messages={[error]}/><button onClick={() => void load()} className="mt-4 min-h-11 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200">Coba lagi</button></>;

  return <>
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="mb-1.5 text-xs font-black uppercase tracking-[.18em] text-teal-200">Gudang · riwayat</p>
        <h1 className="flex items-center gap-2 text-2xl font-black md:text-3xl"><Clock3 size={24} className="shrink-0 text-teal-200" aria-hidden="true"/> Riwayat</h1>
        <p className="mt-1.5 text-sm text-slate-500">Riwayat Placement, Relocation, dan Opname beserta produk dan RFID.</p>
      </div>
      <RefreshButton onClick={refresh} loading={refreshing} />
    </header>

    <section className={`${card} mb-5`}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-full min-w-0 flex-col gap-1 text-xs font-bold text-slate-400 sm:w-auto sm:min-w-[150px]">
          Aktivitas
          <select value={historyFilter} onChange={(event) => { setHistoryFilter(event.target.value as typeof historyFilter); setHistorySku("all"); setStocktakeStatus("all"); }} className="ui-input" aria-label="Pilih aktivitas riwayat">
            <option value="placement">Placement</option>
            <option value="relocation">Relocation</option>
            <option value="stocktake">Opname</option>
          </select>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 text-xs font-bold text-slate-400 sm:w-auto sm:min-w-[190px]">
          Kode produk
          <select value={historySku} onChange={(event) => setHistorySku(event.target.value)} className="ui-input" aria-label="Filter kode produk riwayat">
            <option value="all">Semua kode produk</option>
            {historySkuSummary.rows.map((row) => (
              <option key={row.sku || "__tanpa_kode__"} value={row.sku || ""}>
                {row.sku ? `${row.sku} · ${row.product_name || "Tanpa nama"}` : "Tanpa kode produk"}
              </option>
            ))}
          </select>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 text-xs font-bold text-slate-400 sm:w-auto sm:min-w-[150px]">
          Tanggal
          <input type="date" value={historyDate} onChange={(event) => setHistoryDate(event.target.value)} className="ui-input" aria-label="Pilih tanggal riwayat" />
        </label>
        {historyFilter === "stocktake" && (
          <div className="flex flex-col gap-1 text-xs font-bold text-slate-400">
            Status opname
            <div className="flex flex-wrap gap-2">
              {([["all", "Semua"], ["draft", "Draft"], ["submitted", "Selesai"]] as const).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  onClick={() => setStocktakeStatus(value)}
                  aria-pressed={stocktakeStatus === value}
                  className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-bold ${stocktakeStatus === value ? "border-teal-300 bg-teal-300/10 text-teal-200" : "border-slate-600 bg-slate-800/60 text-slate-300 hover:border-teal-300"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <button type="button" onClick={() => { setHistorySku("all"); setHistoryDate(""); setStocktakeStatus("all"); }} className="min-h-11 w-full justify-center rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 hover:border-teal-300 sm:w-auto">Reset filter</button>
      </div>

      <div className="mt-4 rounded-xl border border-teal-300/20 bg-teal-300/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-black uppercase tracking-wide text-teal-200">Ringkasan {historyFilter === "placement" ? "Placement" : historyFilter === "relocation" ? "Relocation" : "Opname"}</p>
          <span className="text-xs font-bold text-slate-400">Total barang: {historySkuSummary.totalPacks} paket</span>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {historySkuSummary.rows.map((row) => {
            const value = row.sku || "";
            const active = historySku === value;
            return (
              <button type="button" key={row.sku || "__tanpa_kode__"} onClick={() => setHistorySku(active ? "all" : value)} className={`min-h-11 rounded-lg border px-3 py-2 text-left ${active ? "border-teal-300 bg-teal-300/10" : "border-slate-700 bg-slate-800/60"}`}>
                <p className="truncate text-xs font-black text-slate-200">{row.product_name || row.sku || "Tanpa kode produk"}</p>
                <p className="truncate text-[11px] text-slate-500">{row.sku || "Tanpa kode produk"}</p>
                <p className="mt-1 text-sm font-black text-teal-200">{row.packs} paket · {row.units} {row.base_unit || "unit"}</p>
              </button>
            );
          })}
          {!historySkuSummary.rows.length && <p className="text-xs text-slate-500">Belum ada data untuk filter ini.</p>}
        </div>
      </div>

      <ol className="mt-4 space-y-2">
        {filteredHistoryItems.map((item) => <li key={`${historyFilter}-${item.id}`} className="flex gap-3 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
          <ActivityGlyph type={historyFilter === "stocktake" ? "stocktake" : "movement"}/>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-slate-100">{item.product_name || item.sku || "Produk tidak diketahui"}</p>
                {historyFilter === "stocktake" && <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${item.session_status === "submitted" ? "border-teal-300/40 bg-teal-300/10 text-teal-200" : "border-amber-300/40 bg-amber-300/10 text-amber-200"}`}>{item.session_status === "submitted" ? "Selesai" : item.session_status === "draft" ? "Draft" : item.session_status || "—"}</span>}
              </div>
              <time className="shrink-0 text-xs text-slate-500">{formatDate(item.occurred_at)}</time>
            </div>
            <p className="mt-0.5 break-words text-sm text-slate-500">{historyItemDescription(item, historyFilter)}</p>
          </div>
        </li>)}
        {!filteredHistoryItems.length && <li className="text-sm text-slate-500">Tidak ada riwayat sesuai filter.</li>}
      </ol>
    </section>
  </>;
}
