"use client";
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type ApiEnvelope } from "@/lib/api";
import { ErrorList, PageState } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";

function formatDate(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

type StocktakeReport = {
  session: {
    id: string;
    session_number: string;
    session_date: string;
    status: string;
    notes?: string | null;
    submitted_at?: string | null;
  };
  summary: {
    expected_count: number;
    scanned_count: number;
    missing_count: number;
    changed_count: number;
    rejected_count: number;
    total_units_expected: number;
    total_units_scanned: number;
  };
  racks: Array<{
    rack: { id: string; code: string; name: string };
    expected_count: number;
    scanned_count: number;
    missing_count: number;
    changed_count: number;
  }>;
  rejected_scans: Array<{
    id: string;
    rfid_number: string;
    error_code?: string;
    observed_at: string;
  }>;
};

export function SupervisorStocktakeDetailPage({ id }: { id: string }) {
  const [report, setReport] = useState<StocktakeReport | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = async () => {
    setError("");
    try {
      const response = await api<ApiEnvelope<StocktakeReport>>(
        `/api/mobile/stocktakes/${id}`,
      );
      setReport(response.data);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Detail opname gagal dimuat.",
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
  }, [id]);

  if (!report && !error) return <PageState>Memuat detail opname…</PageState>;
  if (!report)
    return (
      <>
        <ErrorList messages={[error]} />
        <Link
          href="/app/supervisor/dashboard"
          className="mt-4 inline-flex text-sm font-bold text-teal-300"
        >
          Kembali ke monitoring
        </Link>
      </>
    );

  const { summary } = report;
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/app/supervisor/dashboard#exceptions"
            className="text-sm font-bold text-teal-300"
          >
            ← Kembali ke pengecualian
          </Link>
          <h1 className="mt-3 text-2xl font-black md:text-3xl">
            Review {report.session.session_number}
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Dibuat {report.session.session_date} · dikirim{" "}
            {formatDate(report.session.submitted_at)}
          </p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </header>
      <section className={`${card} mb-5`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ["Ekspektasi", summary.expected_count],
            ["Terbaca", summary.scanned_count],
            ["Hilang", summary.missing_count],
            ["Beda lokasi", summary.changed_count],
            ["Scan ditolak", summary.rejected_count],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-slate-800 p-3">
              <p className="text-2xl font-black text-teal-200">{value}</p>
              <p className="mt-1 text-xs text-slate-400">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-slate-400">
          Unit: {summary.total_units_scanned} terbaca dari{" "}
          {summary.total_units_expected} yang diharapkan. Pada tahap ini data
          bersifat review-only; persetujuan adjustment akan ditambahkan bersama
          autentikasi supervisor.
        </p>
      </section>
      <div className="grid gap-5 xl:grid-cols-[1fr_.8fr]">
        <section className={card}>
          <h2 className="font-bold">Ringkasan per rak</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="responsive-table w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-700 text-xs uppercase text-slate-500">
                <tr>
                  <th className="pb-2">Rak</th>
                  <th className="pb-2 text-right">Ekspektasi</th>
                  <th className="pb-2 text-right">Terbaca</th>
                  <th className="pb-2 text-right">Selisih</th>
                </tr>
              </thead>
              <tbody>
                {report.racks.map((item) => (
                  <tr key={item.rack.id} className="border-b border-slate-800">
                    <td className="py-3" data-label="Rak">
                      <p className="font-bold text-teal-100">
                        {item.rack.code}
                      </p>
                      <p className="text-xs text-slate-500">{item.rack.name}</p>
                    </td>
                    <td className="py-3 text-right" data-label="Ekspektasi">{item.expected_count}</td>
                    <td className="py-3 text-right" data-label="Terbaca">{item.scanned_count}</td>
                    <td
                      className={`py-3 text-right font-bold ${item.missing_count || item.changed_count ? "text-amber-200" : "text-teal-200"}`}
                      data-label="Selisih"
                    >
                      {item.missing_count + item.changed_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className={card}>
          <h2 className="font-bold">Scan yang ditolak</h2>
          <div className="mt-4 divide-y divide-slate-800">
            {report.rejected_scans.map((item) => (
              <div key={item.id} className="py-3">
                <p className="font-mono text-sm text-teal-100">
                  {item.rfid_number}
                </p>
                <p className="mt-1 text-xs text-red-200">
                  {item.error_code || "Ditolak"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {formatDate(item.observed_at)}
                </p>
              </div>
            ))}
            {!report.rejected_scans.length && (
              <p className="py-4 text-sm text-slate-500">
                Tidak ada scan yang ditolak.
              </p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
