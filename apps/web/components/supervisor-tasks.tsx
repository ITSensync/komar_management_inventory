"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  ListChecks,
  MessageCircle,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  api,
  type ApiEnvelope,
  type SupervisorAttentionGroup,
  type SupervisorMonitoring,
} from "@/lib/api";
import {
  copyText,
  reminderText,
  whatsappUrl,
} from "@/lib/supervisor-reminders";
import { notifySupervisorDataChanged } from "@/lib/supervisor-events";
import { ErrorList, PageState, useToast } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

type Filter = "all" | "risk" | "blocked" | "data";

const filters: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Semua" },
  { key: "risk", label: "Perlu tindakan" },
  { key: "blocked", label: "Proses tertahan" },
  { key: "data", label: "Data belum lengkap" },
];

const severityStyle: Record<
  string,
  { wrap: string; text: string; chip: string }
> = {
  danger: {
    wrap: "border-red-300/40 bg-red-300/10",
    text: "text-red-200",
    chip: "border-red-300/40 bg-red-300/10 text-red-200",
  },
  warning: {
    wrap: "border-amber-300/40 bg-amber-300/10",
    text: "text-amber-200",
    chip: "border-amber-300/40 bg-amber-300/10 text-amber-200",
  },
  info: {
    wrap: "border-blue-300/30 bg-blue-300/10",
    text: "text-blue-200",
    chip: "border-blue-300/40 bg-blue-300/10 text-blue-200",
  },
};

const categoryLabel: Record<string, string> = {
  risk: "Perlu tindakan",
  blocked: "Proses tertahan",
  data: "Data belum lengkap",
};

const dayFormat = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatDay(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dayFormat.format(date);
}

function hasAgeText(item: SupervisorAttentionGroup["items"][number]) {
  return item.meta.some((meta) => meta.includes("hari"));
}

function matches(
  item: SupervisorAttentionGroup["items"][number],
  query: string,
) {
  if (!query) return true;
  const haystack = [
    item.title,
    item.subtitle,
    item.product_name || "",
    item.sku || "",
    item.rfid_number || "",
    item.label_code || "",
    item.session_number || "",
    item.rack_code || "",
    item.badge || "",
    ...item.meta,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function attentionDetails(item: SupervisorAttentionGroup["items"][number]) {
  return [
    item.sku ? `Kode produk ${item.sku}` : "",
    item.pack_number !== null ? `Paket #${item.pack_number}` : "",
    item.units !== null ? `${item.units} ${item.base_unit || "pcs"}` : "",
    item.label_code ? `Label ${item.label_code}` : "",
    item.rfid_number
      ? `RFID ${item.rfid_number.length > 10 ? `...${item.rfid_number.slice(-6)}` : item.rfid_number}`
      : "",
    item.session_number ? `Sesi ${item.session_number}` : "",
    item.rack_code ? `Rak ${item.rack_code}` : "",
    item.age_days !== null ? `${item.age_days} hari` : "",
  ].filter(Boolean);
}

export function SupervisorTasksPage({
  initialKind = "all",
  initialFilter = "all",
}: {
  initialKind?: string;
  initialFilter?: string;
}) {
  const [data, setData] = useState<SupervisorMonitoring | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(
    (filters.some((entry) => entry.key === initialFilter)
      ? initialFilter
      : "all") as Filter,
  );
  const [kind, setKind] = useState(initialKind);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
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
          : "Daftar tugas gagal dimuat.",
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

  const allGroups = useMemo(() => data?.attention ?? [], [data]);
  const scopedGroups = useMemo(
    () =>
      allGroups.filter(
        (group) =>
          (filter === "all" || group.category === filter) &&
          (kind === "all" || group.kind === kind),
      ),
    [allGroups, filter, kind],
  );
  const visibleGroups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scopedGroups
      .map((group) => {
        const items = group.items
          .filter((item) => matches(item, needle))
          .sort((a, b) =>
            oldestFirst ? (b.age_days ?? 0) - (a.age_days ?? 0) : 0,
          );
        return { ...group, items };
      })
      .filter((group) => group.items.length > 0);
  }, [scopedGroups, query, oldestFirst]);

  const totalShown = visibleGroups.reduce(
    (total, group) => total + group.items.length,
    0,
  );
  const totalScoped = scopedGroups.reduce(
    (total, group) => total + group.total,
    0,
  );
  const totalAll = allGroups.reduce((total, group) => total + group.total, 0);

  const handleCopy = async (group: SupervisorAttentionGroup) => {
    const ok = await copyText(reminderText(group));
    if (ok)
      toast.success("Teks pengingat disalin. Tinggal tempel di WhatsApp.");
    else toast.error("Teks gagal disalin. Buka WhatsApp lalu ketik manual.");
  };

  const handleResolve = async (
    group: SupervisorAttentionGroup,
    item: SupervisorAttentionGroup["items"][number],
  ) => {
    const key = `${group.kind}:${item.id}`;
    setResolving(key);
    try {
      await api(
        `/api/supervisor/tasks/${encodeURIComponent(group.kind)}/${encodeURIComponent(item.id)}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      toast.success("Tugas ditandai selesai.");
      await load();
      notifySupervisorDataChanged();
    } catch (resolveError) {
      toast.error(
        resolveError instanceof Error
          ? resolveError.message
          : "Tugas belum bisa diselesaikan.",
      );
    } finally {
      setResolving(null);
    }
  };

  if (!data && !error) return <PageState>Memuat daftar tugas…</PageState>;
  if (!data)
    return (
      <>
        <ErrorList messages={[error]} />
        <button
          onClick={() => void load()}
          className="mt-4 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-200"
        >
          Coba lagi
        </button>
      </>
    );

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href="/app/supervisor/dashboard"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-teal-200 hover:text-teal-300"
          >
            <ArrowLeft size={14} aria-hidden="true" /> Kembali ke ringkasan
          </Link>
          <h1 className="text-2xl font-black md:text-3xl">
            Daftar tugas gudang
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            {totalAll} hal perlu ditangani dalam {allGroups.length} jenis
            pekerjaan. Cari barang, lalu kirim pengingat ke lapangan.
          </p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </header>

      <section className="ui-card mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal
            size={16}
            className="text-slate-400"
            aria-hidden="true"
          />
          {filters.map((entry) => (
            <button
              key={entry.key}
              onClick={() => {
                setFilter(entry.key);
                setKind("all");
              }}
              aria-pressed={filter === entry.key}
              className={`min-h-10 rounded-full border px-3 py-1.5 text-xs font-bold transition ${filter === entry.key ? "border-teal-300 bg-teal-300 text-slate-950" : "border-slate-600 text-slate-300 hover:border-teal-300"}`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            onClick={() => setKind("all")}
            aria-pressed={kind === "all"}
            className={`min-h-10 rounded-full border px-2.5 py-1 text-xs font-bold ${kind === "all" ? "border-teal-300 bg-teal-300/10 text-teal-200" : "border-slate-700 text-slate-400 hover:border-teal-300"}`}
          >
            Semua jenis
          </button>
          {allGroups.map((group) => (
            <button
              key={group.kind}
              onClick={() => setKind(group.kind)}
              aria-pressed={kind === group.kind}
              className={`min-h-10 rounded-full border px-2.5 py-1 text-xs font-bold ${kind === group.kind ? "border-teal-300 bg-teal-300/10 text-teal-200" : "border-slate-700 text-slate-400 hover:border-teal-300"}`}
            >
              {group.title}{" "}
              <span className="text-slate-500">({group.total})</span>
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-2.5 md:grid-cols-[1fr_auto]">
          <label className="relative">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari nama produk, kode produk, nomor RFID, atau nomor sesi…"
              aria-label="Cari tugas"
              className="ui-input pl-9"
            />
          </label>
          <button
            onClick={() => setOldestFirst((value) => !value)}
            aria-pressed={oldestFirst}
            className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-bold ${oldestFirst ? "border-teal-300 bg-teal-300/10 text-teal-200" : "border-slate-600 text-slate-300"}`}
          >
            {oldestFirst ? "Urut: paling lama dulu" : "Urut: paling mendesak"}
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Menampilkan {totalShown} rincian · total {totalScoped} hal pada
          pilihan ini
          {totalScoped !== totalAll ? ` (dari ${totalAll} keseluruhan)` : ""}.
        </p>
      </section>

      {visibleGroups.length === 0 ? (
        <div className="ui-card flex items-center gap-3 border-emerald-300/40 bg-emerald-300/10">
          <CheckCircle2
            size={24}
            className="text-emerald-300"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-emerald-300">
              Tidak ada tugas yang cocok
            </p>
            <p className="text-sm text-slate-500">
              {allGroups.length === 0
                ? "Semua pekerjaan sudah selesai."
                : "Coba hapus kata kunci atau pilih filter lain."}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleGroups.map((group) => {
            const tone = severityStyle[group.severity] || severityStyle.info;
            return (
              <section
                key={group.kind}
                className={`ui-card supervisor-task-group border ${tone.wrap}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className={`text-base font-bold ${tone.text}`}>
                      {group.title}
                    </h2>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {group.explanation}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${tone.chip}`}
                  >
                    {categoryLabel[group.category] || "Perlu dicek"}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    href={whatsappUrl(reminderText(group))}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    <MessageCircle size={15} aria-hidden="true" /> Kirim
                    WhatsApp
                  </a>
                  <button
                    onClick={() => void handleCopy(group)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200 hover:border-teal-300"
                  >
                    <Copy size={15} aria-hidden="true" /> Salin teks
                  </button>
                </div>
                <ul className="mt-3 grid gap-2.5 md:grid-cols-2">
                  {group.items.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-xl border border-slate-700 bg-white p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words font-bold text-slate-100">
                            {item.product_name || item.title}
                          </p>
                          <p className="mt-0.5 break-words text-xs text-slate-500">
                            {attentionDetails(item).join(" · ") ||
                              item.subtitle}
                          </p>
                        </div>
                        {item.badge && (
                          <span className="shrink-0 rounded-full border border-slate-600 px-2 py-0.5 text-xs font-bold text-slate-300">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <dl className="mt-2 space-y-1 text-xs text-slate-400">
                        {item.meta.map((meta) => (
                          <dd key={meta} className="flex gap-1.5">
                            <span className="text-slate-600" aria-hidden="true">
                              •
                            </span>
                            {meta}
                          </dd>
                        ))}
                        {item.age_days !== null && !hasAgeText(item) && (
                          <dd className="flex gap-1.5">
                            <span className="text-slate-600" aria-hidden="true">
                              •
                            </span>
                            sudah {item.age_days} hari
                          </dd>
                        )}
                        {item.expires_on && (
                          <dd className="flex gap-1.5">
                            <span className="text-slate-600" aria-hidden="true">
                              •
                            </span>
                            kedaluwarsa {formatDay(item.expires_on)}
                          </dd>
                        )}
                      </dl>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {item.href && (
                          <Link
                            href={item.href}
                            className="inline-flex min-h-11 items-center text-xs font-bold text-teal-200 hover:text-teal-300"
                          >
                            Riwayat / detail
                          </Link>
                        )}
                        <a
                          href={whatsappUrl(
                            reminderText({ ...group, total: 1, items: [item] }),
                          )}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-emerald-300/40 px-2.5 text-xs font-bold text-emerald-200"
                        >
                          <MessageCircle size={14} /> WA
                        </a>
                        <button
                          onClick={() =>
                            void copyText(
                              reminderText({
                                ...group,
                                total: 1,
                                items: [item],
                              }),
                            )
                          }
                          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-600 px-2.5 text-xs font-bold text-slate-300"
                        >
                          <Copy size={14} /> Salin
                        </button>
                        <button
                          onClick={() => void handleResolve(group, item)}
                          disabled={resolving === `${group.kind}:${item.id}`}
                          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-teal-300/50 px-2.5 text-xs font-bold text-teal-200 disabled:opacity-50"
                        >
                          {resolving === `${group.kind}:${item.id}`
                            ? "Menyimpan..."
                            : "Selesaikan"}
                        </button>
                      </div>
                      {item.href && (
                        <Link
                          href={item.href}
                          className="mt-2 inline-flex min-h-11 items-center text-xs font-bold text-teal-200 hover:text-teal-300"
                        >
                          Buka halaman terkait →
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-slate-500">
                  Pesan WhatsApp memuat maksimal 6 barang pertama
                  {group.total > 6 ? `, dari total ${group.total}` : ""}.
                </p>
              </section>
            );
          })}
        </div>
      )}

      <p className="mt-4 flex items-center gap-2 text-xs text-slate-500">
        <ListChecks size={14} aria-hidden="true" /> Data diambil langsung dari
        aktivitas gudang. Kalau barang sudah diselesaikan, tekan Perbarui.
      </p>
      <p className="mt-1 flex items-center gap-2 text-xs text-slate-600">
        <AlertTriangle size={14} aria-hidden="true" /> Tombol WhatsApp membuka
        aplikasi WhatsApp dengan teks siap kirim; Anda tinggal memilih kontak
        tujuan.
      </p>
    </>
  );
}
