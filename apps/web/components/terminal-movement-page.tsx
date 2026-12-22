"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Eye, PackageCheck, Play, RefreshCcw, ScanLine, Send, Square, Trash2, Wifi } from "lucide-react";
import { api, ApiError, type ApiEnvelope, type InventoryMovementResponse, type ScanResult, type TerminalMovementType, type TerminalPreview, type TerminalScanSession } from "@/lib/api";
import { Alert, ConfirmDialog, ErrorList, PageState, StatusBadge, useToast } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";

const card = "ui-card";

type SocketMessage = {
  type: string;
  status?: string;
  code?: string;
  uid?: string;
  message?: string;
  scan_session_id?: string;
  duplicate_event?: boolean;
  result?: {
    results: ScanResult[];
    errors: Array<{ rfid_number?: string; code: string; message: string }>;
  };
};
type RejectedScan = { rfid_number: string; code: string; message: string };

function websocketUrl() {
  if (process.env.NEXT_PUBLIC_RFID_WS_URL) return process.env.NEXT_PUBLIC_RFID_WS_URL;
  if (typeof window === "undefined") return "ws://localhost:3000/ws";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Dev: web runs on :3001 while the API/WS listens on :3000. Production: the
  // reverse proxy serves web, API, and WS from the same origin, so no port.
  const host = window.location.port === "3001" ? `${window.location.hostname}:3000` : window.location.host;
  return `${protocol}//${host}/ws`;
}

function movementLabel(movementType: TerminalMovementType) {
  return movementType === "outbound" ? "Outbound" : "Trash";
}

const movementErrorLabels: Record<string, string> = {
  gateway_not_connected: "Reader belum terhubung. Pastikan Orange Pi aktif dan sudah terhubung ke server.",
  RFID_NOT_REGISTERED: "RFID belum terdaftar di sistem. Gunakan RFID yang sudah terdaftar.",
  RFID_NOT_PLACED: "Paket ini belum ditempatkan di rak, jadi belum bisa diproses.",
  RFID_ACTION_ALREADY_COMPLETED: "RFID ini sudah pernah diproses sebagai Outbound atau Trash.",
  RFID_ALREADY_PLACED: "RFID ini masih terpasang di paket lain.",
  invalid_event: "Data dari reader tidak lengkap. Coba scan ulang.",
  scan_expired: "Sesi scan sudah berakhir. Mulai reader kembali untuk membuat sesi baru.",
  reader_not_connected: "Reader belum terhubung. Periksa koneksi Orange Pi lalu coba lagi.",
};

function friendlyMovementMessage(code?: string, message?: string) {
  if (code && movementErrorLabels[code]) return movementErrorLabels[code];
  const normalized = (message || "").toLowerCase();
  if (normalized.includes("gateway") && normalized.includes("connect")) return movementErrorLabels.gateway_not_connected;
  if (normalized.includes("not placed") || normalized.includes("placement_status=placed")) return movementErrorLabels.RFID_NOT_PLACED;
  if (normalized.includes("already outbound") || normalized.includes("already trash")) return movementErrorLabels.RFID_ACTION_ALREADY_COMPLETED;
  return message || "Terjadi kendala saat memproses RFID. Coba lagi atau hubungi admin.";
}

function friendlyMovementError(error: unknown) {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : "Terjadi kendala saat menghubungi server.";
  if (error.status === 503) return movementErrorLabels.gateway_not_connected;
  const details = error.errors.map((item) => friendlyMovementMessage(item.code, item.message));
  return [...new Set([friendlyMovementMessage(undefined, error.message), ...details])].join(" ");
}

function MovementSelector({ value, disabled, onChange }: { value: TerminalMovementType; disabled: boolean; onChange: (value: TerminalMovementType) => void }) {
  const options: Array<{ value: TerminalMovementType; label: string; description: string; icon: typeof PackageCheck }> = [
    { value: "outbound", label: "Outbound", description: "Barang keluar dari gudang", icon: PackageCheck },
    { value: "trash", label: "Trash", description: "Barang rusak atau dibuang", icon: Trash2 },
  ];
  return <div className="movement-choice-group" role="group" aria-label="Pilih jenis proses">{options.map((option) => { const Icon = option.icon; const selected = value === option.value; return <button key={option.value} type="button" disabled={disabled} aria-pressed={selected} data-selected={selected} data-kind={option.value} className="movement-choice" onClick={() => { onChange(option.value); }}><span className="movement-choice-icon"><Icon size={19}/></span><span className="min-w-0 text-left"><strong className="block">{option.label}</strong><span className="mt-0.5 block text-xs font-normal">{option.description}</span></span><span className="movement-choice-check" aria-hidden="true">{selected && <Check size={15}/>}</span></button>; })}</div>;
}

function scanItemFromResult(result: ScanResult) {
  return {
    ...result,
    product_name: result.product_name || "Produk tidak ditemukan",
    sku: result.sku || "-",
  };
}

export function TerminalMovementPage() {
  const toast = useToast();
  const [movementType, setMovementType] = useState<TerminalMovementType>("outbound");
  const [session, setSession] = useState<TerminalScanSession | null>(null);
  const [readerState, setReaderState] = useState("Reader belum dimulai");
  const [scanned, setScanned] = useState<Record<string, ScanResult>>({});
  const [rejected, setRejected] = useState<RejectedScan[]>([]);
  const [preview, setPreview] = useState<TerminalPreview | null>(null);
  const [completed, setCompleted] = useState<InventoryMovementResponse | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const scanSessionRef = useRef<string | null>(null);
  const stoppingRef = useRef(false);
  const scannerBeepRef = useRef<HTMLAudioElement | null>(null);

  const primeScannerBeep = () => {
    const audio = scannerBeepRef.current;
    if (!audio) return;
    audio.muted = true;
    audio.currentTime = 0;
    void audio.play().then(() => {
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
    }).catch(() => {
      audio.muted = false;
    });
  };

  const playScannerBeep = () => {
    const audio = scannerBeepRef.current;
    if (!audio) return;
    audio.muted = false;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      // The browser can still block playback when no user gesture was registered.
    });
  };

  const stopReader = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    const scanSessionId = scanSessionRef.current;
    if (scanSessionId) {
      try {
        await api(`/api/rfid-scan-sessions/${scanSessionId}/stop`, { method: "POST" });
      } catch {
        // The backend may already have expired or stopped the session.
      }
    }
    socketRef.current?.close();
    socketRef.current = null;
    scanSessionRef.current = null;
    setSession(null);
    setReaderState("Reader dihentikan");
    stoppingRef.current = false;
  }, []);

  useEffect(() => () => { void stopReader(); }, [stopReader]);

  const startReader = async () => {
    primeScannerBeep();
    setPending(true);
    setError("");
    setCompleted(null);
    setPreview(null);
    setScanned({});
    setRejected([]);
    stoppingRef.current = false;
    try {
      const socket = new WebSocket(websocketUrl());
      socketRef.current = socket;
      socket.onopen = async () => {
        socket.send(JSON.stringify({ type: "hello", role: "dashboard" }));
        try {
          const result = await api<ApiEnvelope<TerminalScanSession>>("/api/mobile/placements/terminal-scan-sessions", {
            method: "POST",
            body: JSON.stringify({
              movement_type: movementType,
              reader_code: process.env.NEXT_PUBLIC_RFID_TERMINAL_READER_CODE || "orangepi-reader-02",
            }),
          });
          scanSessionRef.current = result.data.id;
          setSession(result.data);
          socket.send(JSON.stringify({ type: "subscribe", scan_session_id: result.data.id }));
          setReaderState("Menunggu UID dari reader…");
        } catch (startError) {
          const message = friendlyMovementError(startError);
          setError(message);
          toast.error(message);
          setReaderState("Reader tidak siap");
          socket.close();
        } finally {
          setPending(false);
        }
      };
      socket.onmessage = (event) => {
        let incoming: SocketMessage;
        try { incoming = JSON.parse(event.data as string) as SocketMessage; } catch { return; }
        if (incoming.type === "hello.accepted" || incoming.type === "subscription.started") return;
        if (incoming.type === "scan.session") {
          setSession((current) => current ? { ...current, status: incoming.status || current.status } : current);
          return;
        }
        if (incoming.type === "reader.ready" || incoming.type === "reader.status") {
          setReaderState(incoming.status === "ready" ? "Reader siap membaca UID" : `Reader: ${incoming.status || "unknown"}`);
          return;
        }
        if (incoming.type === "reader.error" || incoming.type === "scan.error") {
          setError(friendlyMovementMessage(incoming.code, incoming.message));
          return;
        }
        if (incoming.type === "scan.duplicate" || incoming.duplicate_event) return;
        if (incoming.type !== "scan.result" || !incoming.result) return;

        const result = incoming.result;
        if (result.results.length || result.errors.length) playScannerBeep();
        if (result.results.length) {
          setPreview(null);
          setScanned((current) => {
            const next = { ...current };
            result.results.forEach((item) => { next[item.rfid_number] = scanItemFromResult(item); });
            return next;
          });
          setError("");
        }
        if (result.errors.length) {
          setRejected((current) => {
            const existing = new Set(current.map((item) => `${item.rfid_number}:${item.code}`));
            return [...current, ...result.errors
              .filter((item) => !existing.has(`${item.rfid_number || "-"}:${item.code}`))
              .map((item) => ({ rfid_number: item.rfid_number || "-", code: item.code, message: friendlyMovementMessage(item.code, item.message) }))];
          });
        }
      };
      socket.onerror = () => {
        setPending(false);
        const message = "Koneksi WebSocket ke backend gagal. Periksa URL API dan koneksi Orange Pi.";
        setError(message);
        toast.error(message);
      };
      socket.onclose = () => {
        if (!stoppingRef.current && scanSessionRef.current) setReaderState("Koneksi reader terputus");
        if (!scanSessionRef.current) setPending(false);
      };
    } catch (startError) {
      setPending(false);
      const message = friendlyMovementMessage(undefined, startError instanceof Error ? startError.message : "Reader tidak dapat dimulai.");
      setError(message);
      toast.error(message);
    }
  };

  const previewMovement = async () => {
    const rfidNumbers = Object.keys(scanned);
    if (!rfidNumbers.length) {
      setError("Belum ada RFID valid yang terbaca.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const result = await api<ApiEnvelope<TerminalPreview>>(`/api/mobile/placements/${movementType}/preview`, {
        method: "POST",
        body: JSON.stringify({ rfid_numbers: rfidNumbers }),
      });
      setPreview(result.data);
    } catch (previewError) {
      const message = friendlyMovementError(previewError);
      setError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  const submitMovement = async () => {
    if (!preview?.eligible) {
      setError("Preview belum valid. Pastikan semua RFID eligible sebelum submit.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const result = await api<ApiEnvelope<InventoryMovementResponse>>(`/api/mobile/placements/${movementType}`, {
        method: "POST",
        body: JSON.stringify({
          rfid_numbers: preview.items.map((item) => item.rfid_number),
          client_request_id: `web-${movementType}-${crypto.randomUUID()}`,
        }),
      });
      setCompleted(result.data);
      setPreview(null);
      setScanned({});
      setRejected([]);
      toast.success(`${movementLabel(movementType)} berhasil: ${result.data.total_processed} paket diproses.`);
      await stopReader();
    } catch (submitError) {
      const message = friendlyMovementError(submitError);
      setError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  const removeScanned = (uid: string) => {
    setScanned((current) => {
      const next = { ...current };
      delete next[uid];
      return next;
    });
    setPreview(null);
  };

  const scannedItems = Object.values(scanned);
  const isReading = Boolean(session);
  const actionLabel = movementLabel(movementType);

  const reloadPage = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await stopReader();
    } finally {
      window.location.reload();
    }
  };

  const requestRefresh = () => {
    const hasActiveWork = Boolean(session || scanSessionRef.current || scannedItems.length || rejected.length || preview);
    if (hasActiveWork) {
      setConfirmRefresh(true);
      return;
    }
    void reloadPage();
  };

  if (completed) {
    return <section className={card}><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-300/10 text-emerald-200"><PackageCheck size={22}/></span><div className="min-w-0"><h2 className="text-xl font-black">{actionLabel} berhasil</h2><p className="text-sm text-slate-400">{completed.total_processed} paket berhasil diproses dan RFID siap digunakan kembali.</p></div></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Movement</p><p className="mt-1 font-bold uppercase">{completed.movement_type}</p></div><div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Total paket</p><p className="mt-1 text-xl font-black">{completed.total_processed}</p></div><div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">Waktu</p><p className="mt-1 text-sm font-semibold">{new Date(completed.processed_at).toLocaleString("id-ID")}</p></div></div><button type="button" onClick={() => setCompleted(null)} className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 sm:w-auto"><RefreshCcw size={16}/> Proses berikutnya</button></section>;
  }

  return <div className="terminal-movement-page">
    <audio ref={scannerBeepRef} src="/scanner_beep.mp3" preload="auto" aria-hidden="true" />
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><p className="text-xs font-bold tracking-[.14em] text-teal-300">INVENTORY TERMINAL MOVEMENT</p><h1 className="mt-1 text-2xl font-black md:text-3xl">Outbound / Trash</h1><p className="mt-2 max-w-2xl text-sm text-slate-400">Reader hanya membaca UID. Produk tidak berubah sampai preview valid dan submit dikonfirmasi.</p></div><div className="flex flex-wrap items-center gap-2"><div className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"><Wifi size={16} className={`shrink-0 ${isReading ? "text-teal-300" : "text-slate-500"}`}/><span className="min-w-0">{readerState}</span></div><RefreshButton onClick={requestRefresh} loading={refreshing} disabled={pending} /></div></header>
    <ErrorList messages={error ? [error] : []}/>
    <div className="mt-5 grid gap-5 xl:grid-cols-[.72fr_1.28fr]">
      <section className={card}><h2 className="font-bold">1. Pilih proses dan scan</h2><MovementSelector value={movementType} disabled={isReading || pending} onChange={(value) => { setMovementType(value); setPreview(null); }} /><p className="mt-4 text-sm leading-6 text-slate-400">Scan semua paket yang akan diproses menggunakan reader yang sama seperti session PO. UID duplikat otomatis diabaikan oleh backend.</p><div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">{!isReading ? <button type="button" disabled={pending} onClick={() => void startReader()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50 sm:w-auto"><Play size={16}/> Mulai reader</button> : <button type="button" disabled={pending} onClick={() => void stopReader()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-amber-300/50 px-4 py-2 text-sm font-bold text-amber-100 disabled:opacity-50 sm:w-auto"><Square size={15}/> Stop reader</button>}<button type="button" disabled={pending || isReading || !scannedItems.length} onClick={() => void previewMovement()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-teal-300/50 px-4 py-2 text-sm font-bold text-teal-100 disabled:opacity-50 sm:w-auto"><Eye size={16}/> Preview produk</button></div>{session && <p className="mt-4 break-all font-mono text-xs text-slate-500">scan session: {session.id}</p>}<div className="mt-5 grid grid-cols-2 gap-3"><div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">RFID valid</p><p className="mt-1 text-2xl font-black text-teal-200">{scannedItems.length}</p></div><div className="rounded-lg bg-slate-800 p-3"><p className="text-xs text-slate-400">RFID ditolak</p><p className="mt-1 text-2xl font-black text-red-200">{rejected.length}</p></div></div></section>
      <section className={`${card} p-0`}><div className="flex items-center justify-between gap-3 border-b border-slate-700 p-5"><div className="min-w-0"><h2 className="font-bold">RFID terbaca</h2><p className="mt-1 text-sm text-slate-400">Produk akan tampil segera setelah UID dinyatakan eligible.</p></div><ScanLine size={20} className="shrink-0 text-teal-300"/></div>{scannedItems.length === 0 ? <PageState>Belum ada RFID valid. Mulai reader lalu dekatkan paket.</PageState> : <div className="divide-y divide-slate-800">{scannedItems.map((item) => <div key={item.rfid_number} className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-bold">{item.product_name}</p><p className="mt-1 text-xs text-slate-400">{item.sku} · {item.units ?? "-"} {item.base_unit ?? "pcs"} · Paket #{item.pack_number ?? "-"}</p><p className="mt-1 break-all font-mono text-xs text-teal-100">{item.rfid_number}</p></div><button type="button" onClick={() => removeScanned(item.rfid_number)} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-slate-600 text-slate-400 hover:text-red-200" title="Hapus dari daftar preview" aria-label={`Hapus ${item.rfid_number} dari daftar preview`}><Trash2 size={15}/></button></div><div className="mt-2 flex flex-wrap gap-2 text-xs"><StatusBadge value={item.placement_status || "placed"}/>{item.current_rack && <span className="rounded-full border border-slate-600 px-2 py-0.5 text-slate-300">Rak {item.current_rack.code}</span>}</div></div>)}</div>}{rejected.length > 0 && <Alert variant="error" title="UID ditolak" className="m-4"><ul className="mt-2 space-y-1 text-xs font-medium">{rejected.map((item, index) => <li key={`${item.rfid_number}-${item.code}-${index}`} className="break-words"><span className="font-mono">{item.rfid_number}</span>: {item.message}</li>)}</ul></Alert>}</section>
    </div>
    {preview && <section className={`${card} mt-5`}><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold">2. Preview {actionLabel}</h2><p className="mt-1 text-sm text-slate-400">Belum ada perubahan inventory. Semua item harus valid sebelum submit.</p></div><StatusBadge value={preview.eligible ? "eligible" : "rejected"}/></div><div className="mt-4 overflow-x-auto"><table className="responsive-table w-full min-w-[760px] text-left text-sm"><thead className="border-y border-slate-700 bg-slate-800/60 text-xs uppercase text-slate-400"><tr><th className="p-3">RFID</th><th className="p-3">Produk</th><th className="p-3">Paket</th><th className="p-3">Rak</th><th className="p-3">Status</th></tr></thead><tbody>{preview.items.map((item) => <tr key={item.rfid_number} className="border-b border-slate-800"><td className="break-all p-3 font-mono text-xs" data-label="RFID">{item.rfid_number}</td><td className="p-3" data-label="Produk"><p className="font-semibold">{item.product_name}</p><p className="text-xs text-slate-500">{item.sku}</p></td><td className="p-3" data-label="Paket">#{item.pack_number} · {item.units} {item.base_unit}</td><td className="p-3" data-label="Rak">{item.current_rack?.code || "-"}</td><td className="p-3" data-label="Status">{item.eligible ? <StatusBadge value="eligible"/> : <div><StatusBadge value="rejected"/><p className="mt-1 max-w-xs text-xs text-red-200">{friendlyMovementMessage(item.error_code, item.message)}</p></div>}</td></tr>)}</tbody></table></div><div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"><p className="text-sm text-slate-400">{preview.total_eligible} dari {preview.total_requested} RFID siap diproses.</p><button type="button" disabled={pending || !preview.eligible} onClick={() => void submitMovement()} className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50 sm:w-auto ${movementType === "trash" ? "bg-red-600 text-white" : "bg-teal-300 text-slate-950"}`}><Send size={16}/> Submit {actionLabel}</button></div></section>}
    {confirmRefresh && (
      <ConfirmDialog
        title="Muat ulang halaman?"
        description="Scan dan preview yang belum diproses akan hilang. Reader akan dihentikan terlebih dahulu sebelum halaman dimuat ulang."
        confirmLabel="Ya, muat ulang"
        pending={refreshing}
        onClose={() => { if (!refreshing) setConfirmRefresh(false); }}
        onConfirm={() => void reloadPage()}
      />
    )}
  </div>;
}
