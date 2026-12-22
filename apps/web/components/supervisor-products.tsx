"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { Tags } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type ApiEnvelope, type SupervisorMonitoring } from "@/lib/api";
import { ErrorList, PageState } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";
const productPageSize = 6;

export function SupervisorProductsPage() {
  const [data, setData] = useState<SupervisorMonitoring | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [productPage, setProductPage] = useState(1);

  const load = async () => {
    setError("");
    try {
      const response = await api<ApiEnvelope<SupervisorMonitoring>>("/api/supervisor/monitoring");
      setData(response.data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Daftar produk gagal dimuat.");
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

  const sortedProducts = useMemo(() => [...(data?.sku_status ?? [])].sort((a, b) => a.sku.localeCompare(b.sku, "id")), [data?.sku_status]);
  const productTotalPages = Math.max(1, Math.ceil(sortedProducts.length / productPageSize));
  const safeProductPage = Math.min(productPage, productTotalPages);
  const pagedProducts = sortedProducts.slice((safeProductPage - 1) * productPageSize, safeProductPage * productPageSize);

  if (!data && !error) return <PageState>Memuat daftar produk…</PageState>;
  if (!data) return <><ErrorList messages={[error]}/><button onClick={() => void load()} className="mt-4 min-h-11 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200">Coba lagi</button></>;

  const activeSku = data.sku_status.filter((item) => item.status === "active").length;
  const inactiveSku = data.sku_status.length - activeSku;

  return <>
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="mb-1.5 text-xs font-black uppercase tracking-[.18em] text-teal-200">Gudang · produk</p>
        <h1 className="flex items-center gap-2 text-2xl font-black md:text-3xl"><Tags size={24} className="text-teal-200" aria-hidden="true"/> Produk terdaftar</h1>
        <p className="mt-1.5 text-sm text-slate-500">{activeSku} aktif · {inactiveSku} tidak aktif</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/app/admin/katalog" className="inline-flex min-h-11 items-center text-xs font-bold text-teal-200 hover:text-teal-300">Buka katalog →</Link>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>
    </header>

    <section className={card}>
      <p className="text-xs font-black text-teal-200">Daftar produk halaman {safeProductPage} dari {productTotalPages}</p>
      <ul className="mt-3 divide-y divide-slate-700">
        {pagedProducts.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-100">{item.name}</p>
            <p className="text-xs text-slate-500">{item.sku}{item.expiry_required ? " · wajib tanggal kedaluwarsa" : ""}</p>
          </div>
          <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${item.status === "active" ? "border-teal-300/30 bg-teal-300/10 text-teal-200" : "border-slate-600 bg-slate-800 text-slate-300"}`}>{item.status === "active" ? "Aktif" : "Tidak aktif"}</span>
        </li>)}
        {!data.sku_status.length && <li className="py-3 text-sm text-slate-500">Belum ada produk. Tambahkan dulu di menu Katalog.</li>}
      </ul>
      {productTotalPages > 1 && <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-700 pt-3">
        <button type="button" onClick={() => setProductPage(Math.max(1, safeProductPage - 1))} disabled={safeProductPage === 1} className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 disabled:cursor-not-allowed disabled:opacity-40">Sebelumnya</button>
        <span className="text-xs font-semibold text-slate-500">{safeProductPage} / {productTotalPages}</span>
        <button type="button" onClick={() => setProductPage(Math.min(productTotalPages, safeProductPage + 1))} disabled={safeProductPage === productTotalPages} className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 disabled:cursor-not-allowed disabled:opacity-40">Berikutnya</button>
      </div>}
    </section>
  </>;
}
