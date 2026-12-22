"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { History, PackageCheck, Search, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { api, type ApiEnvelope, type SupervisorMonitoring } from "@/lib/api";
import { ErrorList, PageState, useToast } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";

type PlacedInventoryItem = SupervisorMonitoring["placed_inventory"][number];

function productKey(item: PlacedInventoryItem) {
  return item.product?.sku?.trim() || item.product?.id || "__tanpa_sku__";
}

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

type TagHistory = {
  tag: { id: number; rfid_number: string; status: string };
  events: Array<{
    id: string;
    cycle_number: number;
    event_type: string;
    from_rack?: { code: string } | null;
    to_rack?: { code: string } | null;
    source?: string;
    created_at?: string;
  }>;
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function shortUid(value?: string | null) {
  if (!value) return "—";
  return value.length > 10 ? `…${value.slice(-6)}` : value;
}

export function SupervisorRacksPage() {
  const [data, setData] = useState<SupervisorMonitoring | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [rackFilter, setRackFilter] = useState("all");
  const [skuFilter, setSkuFilter] = useState("all");
  const [history, setHistory] = useState<TagHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const toast = useToast();

  const load = async () => {
    setError("");
    try {
      const response = await api<ApiEnvelope<SupervisorMonitoring>>(
        "/api/supervisor/monitoring",
      );
      setData(response.data);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Data barang di rak gagal dimuat.",
      );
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

  useEffect(() => {
    void load();
  }, []);

  const placedInventory = data?.placed_inventory;
  const searchIndex = useMemo(
    () =>
      (placedInventory ?? []).map((item) => ({
        item,
        haystack: [
          item.product?.name,
          item.product?.sku,
          item.product?.base_unit,
          item.rfid?.number,
          item.rack?.code,
          item.rack?.name,
          item.pack_number !== null && item.pack_number !== undefined
            ? `paket ${item.pack_number}`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase(),
      })),
    [placedInventory],
  );
  const racks = useMemo(
    () => [
      ...new Map(
        (placedInventory ?? [])
          .filter((item) => item.rack)
          .map((item) => [item.rack!.id, item.rack!]),
      ).values(),
    ],
    [placedInventory],
  );
  const deferredQuery = useDeferredValue(query);
  const queryTokens = useMemo(
    () =>
      deferredQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [deferredQuery],
  );
  const summaryBaseItems = useMemo(
    () =>
      searchIndex
        .filter(
          ({ item, haystack }) =>
            (rackFilter === "all" || item.rack?.id === rackFilter) &&
            queryTokens.every((token) => haystack.includes(token)),
        )
        .map(({ item }) => item),
    [searchIndex, rackFilter, queryTokens],
  );
  const rackSummary = useMemo(() => {
    const uniquePacks = new Map<string, PlacedInventoryItem>();
    for (const item of summaryBaseItems) {
      if (!uniquePacks.has(item.pack_plan_id)) {
        uniquePacks.set(item.pack_plan_id, item);
      }
    }
    const byProduct = new Map<
      string,
      {
        key: string;
        sku: string | null;
        product_name: string | null;
        base_unit: string | null;
        packs: number;
        units: number;
      }
    >();
    let totalPacks = 0;
    for (const item of uniquePacks.values()) {
      const key = productKey(item);
      const units = Number(item.units || 0);
      totalPacks += 1;
      const row = byProduct.get(key) || {
        key,
        sku: item.product?.sku || null,
        product_name: item.product?.name || null,
        base_unit: item.product?.base_unit || null,
        packs: 0,
        units: 0,
      };
      row.packs += 1;
      row.units += units;
      if (!row.product_name && item.product?.name) {
        row.product_name = item.product.name;
      }
      if (!row.base_unit && item.product?.base_unit) {
        row.base_unit = item.product.base_unit;
      }
      byProduct.set(key, row);
    }
    return {
      totalPacks,
      rows: [...byProduct.values()].sort((a, b) =>
        (a.sku || a.product_name || "").localeCompare(
          b.sku || b.product_name || "",
          "id",
        ),
      ),
    };
  }, [summaryBaseItems]);
  const filteredInventory = useMemo(() => {
    return searchIndex
      .filter(
        ({ item, haystack }) =>
          (rackFilter === "all" || item.rack?.id === rackFilter) &&
          (skuFilter === "all" || productKey(item) === skuFilter) &&
          queryTokens.every((token) => haystack.includes(token)),
      )
      .map(({ item }) => item);
  }, [searchIndex, rackFilter, skuFilter, queryTokens]);
  const hasActiveFilters =
    query.trim() !== "" || rackFilter !== "all" || skuFilter !== "all";

  const loadHistory = async (rfidId: number) => {
    setHistoryLoading(true);
    try {
      setHistory(
        (await api<ApiEnvelope<TagHistory>>(`/api/rfid/${rfidId}/history`))
          .data,
      );
    } catch (loadError) {
      toast.error(
        loadError instanceof Error
          ? loadError.message
          : "Riwayat RFID gagal dimuat.",
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  if (!data && !error) return <PageState>Memuat barang di rak…</PageState>;
  if (!data)
    return (
      <>
        <ErrorList messages={[error]} />
        <button
          onClick={() => void load()}
          className="mt-4 min-h-11 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200"
        >
          Coba lagi
        </button>
      </>
    );

  const unplaced = data.summary.packs.unplaced;

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-1.5 text-xs font-black uppercase tracking-[.18em] text-teal-200">
            Gudang · barang di rak
          </p>
          <h1 className="text-2xl font-black md:text-3xl">Barang di rak</h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Cari pakai nama produk, kode produk, nomor RFID, atau nama rak.
          </p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </header>

      <section className={`${card} mb-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <PackageCheck
                size={18}
                className="text-teal-200"
                aria-hidden="true"
              />{" "}
              Daftar barang
            </h2>
            <p className="text-xs text-slate-500">
              Semua paket yang sudah ditempatkan ke rak.
            </p>
          </div>
          <span className="rounded-full border border-teal-300/30 bg-teal-300/10 px-2.5 py-1 text-xs font-bold text-teal-200">
            {filteredInventory.length} dari {data.placed_inventory.length} paket
          </span>
        </div>
        <div
          className={`mt-4 grid gap-3 ${
            hasActiveFilters
              ? "md:grid-cols-[1fr_220px_auto]"
              : "md:grid-cols-[1fr_220px]"
          }`}
        >
          <label className="relative">
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSkuFilter("all");
              }}
              placeholder="Contoh: kopi, atau tempel scan RFID…"
              aria-label="Cari barang di rak"
              autoComplete="off"
              className="ui-input pl-9 pr-9"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSkuFilter("all");
                }}
                aria-label="Hapus pencarian"
                className="absolute right-1 top-1 inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </label>
          <select
            value={rackFilter}
            onChange={(event) => {
              setRackFilter(event.target.value);
              setSkuFilter("all");
            }}
            aria-label="Filter rak"
            className="ui-input"
          >
            <option value="all">Semua rak</option>
            {racks.map((rack) => (
              <option key={rack.id} value={rack.id}>
                {rack.name && rack.name !== rack.code
                  ? `${rack.code} · ${rack.name}`
                  : rack.code}
              </option>
            ))}
          </select>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setRackFilter("all");
                setSkuFilter("all");
              }}
              className="mt-1.5 inline-flex h-[42px] items-center justify-center rounded-lg border border-slate-600 px-3 text-xs font-bold text-slate-200 transition hover:border-teal-300 md:self-start"
            >
              Reset filter
            </button>
          )}
        </div>
        <div className="mt-4 rounded-xl border border-teal-300/20 bg-teal-300/5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-black uppercase tracking-wide text-teal-200">
                Ringkasan barang di rak
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Klik kartu produk untuk memfilter daftar.
              </p>
            </div>
            <span className="text-xs font-bold text-slate-400">
              Total barang: {rackSummary.totalPacks} paket
            </span>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {rackSummary.rows.map((row) => {
              const active = skuFilter === row.key;
              return (
                <button
                  type="button"
                  key={row.key}
                  onClick={() => setSkuFilter(active ? "all" : row.key)}
                  aria-pressed={active}
                  className={`rounded-lg border px-3 py-2 text-left transition ${
                    active
                      ? "border-teal-300 bg-teal-300/10"
                      : "border-slate-700 bg-slate-800/60 hover:border-teal-300"
                  }`}
                >
                  <p
                    className="truncate text-xs font-black text-slate-200"
                    title={row.product_name || row.sku || "Tanpa kode produk"}
                  >
                    {row.product_name || row.sku || "Tanpa kode produk"}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {row.sku || "Tanpa kode produk"}
                  </p>
                  <p className="mt-1 text-sm font-black text-teal-200">
                    {row.packs} paket · {row.units}{" "}
                    {row.base_unit || "unit"}
                  </p>
                </button>
              );
            })}
            {!rackSummary.rows.length && (
              <p className="text-xs text-slate-500">
                Belum ada data untuk filter ini.
              </p>
            )}
          </div>
        </div>
        {filteredInventory.length ? (
          <ul className="mt-4 grid gap-2.5 md:grid-cols-2">
            {filteredInventory.map((item) => (
              <li
                key={item.pack_plan_id}
                className="rounded-xl border border-slate-700 bg-slate-800/60 p-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-100">
                      {item.product?.name || "Produk tidak ditemukan"}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Paket #{item.pack_number} · {item.units}{" "}
                      {item.product?.base_unit || "unit"} ·{" "}
                      {item.product?.sku || "kode tidak ada"}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-teal-300/30 bg-teal-300/10 px-2.5 py-1 text-xs font-black text-teal-200">
                    {item.rack?.code || "tanpa rak"}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="font-bold text-slate-500">Nomor RFID</dt>
                    <dd className="mt-0.5 font-mono text-slate-200">
                      {shortUid(item.rfid?.number)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-bold text-slate-500">Kedaluwarsa</dt>
                    <dd className="mt-0.5 text-slate-200">
                      {item.expires_on
                        ? formatDay(item.expires_on)
                        : "Tidak wajib"}
                    </dd>
                  </div>
                </dl>
                {item.rfid && (
                  <button
                    onClick={() => void loadHistory(item.rfid!.id)}
                    className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-600 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:border-teal-300"
                  >
                    <History size={14} /> Riwayat barang
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-4 rounded-xl border border-slate-700 bg-slate-800/60 p-4">
            <p className="font-bold text-slate-200">
              Belum ada barang yang bisa ditampilkan
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {data.placed_inventory.length === 0 && unplaced > 0
                ? `${unplaced} paket sudah berlabel tetapi belum ditempatkan ke rak. Setelah petugas melakukan Placement, barang akan muncul di sini.`
                : skuFilter !== "all"
                  ? "Tidak ada barang untuk produk ini pada filter saat ini. Klik kartu produk aktif untuk membatalkan filter atau gunakan Reset filter."
                  : "Coba hapus kata kunci pencarian atau pilih rak lain."}
            </p>
          </div>
        )}
        {historyLoading && (
          <p className="mt-4 text-sm text-slate-500">Memuat riwayat barang…</p>
        )}
        {history && (
          <div className="mt-4 rounded-xl border border-teal-300/30 bg-slate-800/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono font-bold text-slate-100">
                  {history.tag.rfid_number}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Status sekarang: {history.tag.status} ·{" "}
                  {history.events.length} kejadian
                </p>
              </div>
              <button
                onClick={() => setHistory(null)}
                aria-label="Tutup riwayat"
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <ol className="mt-4 space-y-2.5">
              {history.events.map((event) => (
                <li
                  key={event.id}
                  className="flex gap-3 rounded-lg border border-slate-700 bg-white p-3"
                >
                  <span
                    className="mt-1 size-2 shrink-0 rounded-full bg-teal-500"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-200">
                      {eventLabels[event.event_type] || event.event_type}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatDate(event.created_at || "")} · siklus{" "}
                      {event.cycle_number}
                      {event.from_rack?.code || event.to_rack?.code
                        ? ` · ${event.from_rack?.code || "—"} → ${event.to_rack?.code || "—"}`
                        : ""}
                    </p>
                  </div>
                </li>
              ))}
              {!history.events.length && (
                <li className="text-sm text-slate-500">
                  Belum ada kejadian untuk nomor RFID ini.
                </li>
              )}
            </ol>
          </div>
        )}
      </section>
    </>
  );
}
