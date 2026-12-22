"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type ApiEnvelope, type PoSessionItem, type RfidProgress, type ScanError, type ScanResponse } from "@/lib/api";
import { Alert, Field, useToast } from "@/components/ui";
import { useDialogFocus } from "@/lib/dialog";

type ScanSession = { id: string; po_session_item_id: string; reader_code: string; status: string; expires_at: string };
type SocketMessage = {
  type: string;
  scan_session_id?: string;
  status?: string;
  code?: string;
  uid?: string;
  message?: string;
  result?: ScanResponse;
};
type FeedbackKind = "success" | "error";
type ScanFeedback = { kind: FeedbackKind; label: string; uid: string; message: string };
type ConnectionErrorKind = "connection" | "session" | "validation";

const input = "ui-input disabled:cursor-not-allowed disabled:opacity-50";

function websocketUrl() {
  if (process.env.NEXT_PUBLIC_RFID_WS_URL) return process.env.NEXT_PUBLIC_RFID_WS_URL;
  if (typeof window === "undefined") return "ws://localhost:3000/ws";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Dev: web runs on :3001 while the API/WS listens on :3000. Production: the
  // reverse proxy serves web, API, and WS from the same origin, so no port.
  const host = window.location.port === "3001" ? `${window.location.hostname}:3000` : window.location.host;
  return `${protocol}//${host}/ws`;
}

function errorLabel(kind: FeedbackKind) {
  return kind === "success" ? "BERHASIL" : "DITOLAK";
}

function errorMessage(error: ScanError) {
  const context = error.session_number
    ? ` Saat ini digunakan pada ${error.session_number}${error.product_name ? ` untuk ${error.product_name}` : ""}.`
    : "";

  switch (error.code) {
    case "RFID_NOT_REGISTERED":
      return "RFID belum terdaftar. Daftarkan UID ini melalui menu Master RFID terlebih dahulu.";
    case "RFID_ALREADY_PLACED":
      return "RFID sudah ditempatkan di rak dan belum dapat digunakan sebagai UID baru.";
    case "RFID_DUPLICATE_IN_ITEM":
      return "RFID ini sudah terpasang pada item PO yang sedang diproses. Jangan scan UID yang sama lagi.";
    case "RFID_DUPLICATE_IN_SESSION":
      return "RFID ini sudah digunakan pada item lain dalam PO/session yang sama.";
    case "RFID_ALREADY_ASSIGNED_TO_PO":
      return `RFID masih digunakan pada Session/PO lain${context}. Lepas RFID dari session tersebut terlebih dahulu sebelum digunakan kembali.`;
    case "RFID_REUSE_NOT_RELEASED":
      return `RFID belum dilepas dari penggunaan sebelumnya${context}. Lepas RFID terlebih dahulu sebelum memasangkannya ke session baru.`;
    case "RFID_RETIRED":
      return "RFID sudah retired dan tidak dapat digunakan kembali.";
    case "RFID_NOT_AVAILABLE":
      return "RFID belum available sehingga tidak dapat digunakan untuk product baru.";
    case "RFID_DATA_INCONSISTENT":
      return "Data lifecycle RFID belum konsisten. UID ini perlu diperiksa Admin sebelum digunakan kembali.";
    case "LABELS_NOT_PRINTED":
      return "Label item ini belum dicetak. Cetak semua label, tempel ke RFID, lalu mulai scan lagi.";
    case "no_remaining_pack":
      return "Semua kebutuhan RFID pada item ini sudah terpenuhi.";
    default:
      return error.message || "RFID ditolak oleh backend.";
  }
}

function connectionHelp(message: string) {
  return `${message} Periksa Orange Pi dan koneksi jaringan, lalu refresh halaman dan buka scanner kembali. Jika masih gagal, hubungi Developer/Admin dan sertakan waktu kejadian serta ID session scan.`;
}

export function RealtimeRfidScanner({ item, onClose, onSaved }: { item: PoSessionItem; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const socketRef = useRef<WebSocket | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const scanSessionRef = useRef<string | null>(null);
  const stoppingRef = useRef(false);
  const [progress, setProgress] = useState<RfidProgress | null>(null);
  const [session, setSession] = useState<ScanSession | null>(null);
  const [connection, setConnection] = useState("Menghubungkan ke backend…");
  const [lastUid, setLastUid] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [connectionErrorKind, setConnectionErrorKind] = useState<ConnectionErrorKind>("connection");
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [history, setHistory] = useState<ScanFeedback[]>([]);
  const [starting, setStarting] = useState(true);

  const loadProgress = useCallback(async (): Promise<RfidProgress | null> => {
    try {
      const result = await api<ApiEnvelope<RfidProgress>>(`/api/po-session-items/${item.id}/rfid-progress`);
      setProgress(result.data);
      return result.data;
    } catch (loadError) {
      setConnectionErrorKind("connection");
      setConnectionError(connectionHelp(loadError instanceof Error ? loadError.message : "Progress RFID tidak dapat dimuat."));
      return null;
    }
  }, [item.id]);

  const pushFeedback = useCallback((next: ScanFeedback) => {
    setFeedback(next);
    setHistory((current) => [next, ...current].slice(0, 8));
  }, []);

  const stop = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    const scanSessionId = scanSessionRef.current;
    if (scanSessionId) {
      try {
        await api(`/api/rfid-scan-sessions/${scanSessionId}/stop`, { method: "POST" });
      } catch {
        // The reader may already have stopped after completing the item.
      }
    }
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  const requestClose = useCallback(() => {
    if (starting) return;
    void stop();
    onClose();
  }, [onClose, starting, stop]);

  useDialogFocus(dialogRef, requestClose, starting);

  useEffect(() => {
    let cancelled = false;
    const showCompleted = () => {
      setStarting(false);
      setConnection("Semua RFID selesai");
      setConnectionError("");
      setConnectionErrorKind("connection");
      pushFeedback({
        kind: "success",
        label: "BERHASIL",
        uid: "-",
        message: "Semua RFID pada item ini sudah berpasangan. Lanjutkan ke item berikutnya, lalu selesaikan session setelah seluruh item selesai.",
      });
    };

    const start = async () => {
      const initialProgress = await loadProgress();
      if (cancelled) return;
      if (!initialProgress) {
        setStarting(false);
        return;
      }
      if (initialProgress.remaining_rfid_count === 0) {
        showCompleted();
        return;
      }

      const socket = new WebSocket(websocketUrl());
      socketRef.current = socket;

      socket.onopen = async () => {
        if (cancelled) return;
        setConnection("Backend terhubung, menyiapkan reader…");
        socket.send(JSON.stringify({ type: "hello", role: "dashboard" }));
        try {
          const result = await api<ApiEnvelope<ScanSession>>(`/api/po-session-items/${item.id}/rfid-scan-sessions`, {
            method: "POST",
            body: JSON.stringify({ reader_code: process.env.NEXT_PUBLIC_RFID_PO_READER_CODE || "orangepi-reader-01" }),
          });
          if (cancelled) return;
          const scanSession = result.data;
          scanSessionRef.current = scanSession.id;
          setSession(scanSession);
          socket.send(JSON.stringify({ type: "subscribe", scan_session_id: scanSession.id }));
          setStarting(false);
          setConnection("Menunggu UID dari reader…");
        } catch (startError) {
          if (!cancelled) {
            setStarting(false);
            if (startError instanceof ApiError && startError.status === 409) {
              const latestProgress = await loadProgress();
              if (latestProgress?.remaining_rfid_count === 0) {
                showCompleted();
                return;
              }
              if (startError.errors.some((error) => error.code === "scan_already_active")) {
                setConnection("Scanner masih aktif pada sesi lain");
                setConnectionErrorKind("session");
                setConnectionError(startError.message);
                socket.close();
                return;
              }
            }
            if (startError instanceof ApiError && startError.status === 409) {
              setConnection("Scanner tidak dapat dimulai");
              setConnectionErrorKind("validation");
              setConnectionError(startError.message);
            } else {
              setConnection("Reader tidak siap");
              setConnectionErrorKind("connection");
              setConnectionError(connectionHelp(startError instanceof Error ? startError.message : "Reader tidak dapat disiapkan."));
            }
          }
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
      if (incoming.type === "reader.ready") {
        setConnection("Reader siap membaca UID");
        return;
      }
      if (incoming.type === "reader.status") {
        const readerOffline = ["offline", "error"].includes(incoming.status || "");
        setConnection(incoming.status === "online" ? "Reader online" : `Reader: ${incoming.status || "unknown"}`);
        if (readerOffline) {
          setConnectionErrorKind("connection");
          setConnectionError(connectionHelp(`Reader berstatus ${incoming.status}.`));
        }
        return;
      }
      if (incoming.type === "reader.error") {
        setConnectionErrorKind("connection");
        setConnectionError(connectionHelp(incoming.message || "Reader mengirim error."));
        return;
      }
      if (incoming.type === "scan.error") {
        if (incoming.code === "scan_expired") {
          setConnectionErrorKind("connection");
          setConnectionError(connectionHelp(incoming.message || "Session scan sudah berakhir."));
        } else {
          pushFeedback({ kind: "error", label: "DITOLAK", uid: incoming.uid || "UID tidak diketahui", message: incoming.message || "RFID ditolak oleh backend." });
        }
        return;
      }
      if (incoming.type === "scan.duplicate") {
        // Repeated reader events are intentionally silent in the modal.
        return;
      }
      if (incoming.type !== "scan.result" || !incoming.result) return;

      const result = incoming.result;
      const latestResult = result.results[result.results.length - 1];
      const visibleErrors = result.errors.filter((entry) => !["duplicate_in_request", "duplicate_read"].includes(entry.code));
      const latestError = visibleErrors[visibleErrors.length - 1];
      if (latestResult) {
        setLastUid(latestResult.rfid_number);
        pushFeedback({
          kind: "success",
          label: "BERHASIL",
          uid: latestResult.rfid_number,
          message: latestResult.registered_now
            ? `RFID baru berhasil didaftarkan dan dipasangkan ke paket nomor ${latestResult.pack_number ?? "baru"}.`
            : `RFID berhasil dipasangkan ke paket nomor ${latestResult.pack_number ?? "baru"}.`,
        });
      }
      if (latestError) {
        const uid = latestError.rfid_number || latestResult?.rfid_number || "UID tidak diketahui";
        setLastUid(uid);
        pushFeedback({ kind: "error", label: "DITOLAK", uid, message: errorMessage(latestError) });
      }
      if (result.total_assigned > 0) {
        setConnectionError("");
        setProgress((current) => current ? {
          ...current,
          assigned_rfid_count: current.required_rfid_count - result.remaining_rfid_count,
          remaining_rfid_count: result.remaining_rfid_count,
          status: result.remaining_rfid_count === 0
            ? (result.item_status || (current.all_labels_printed ? "printed" : "ready_to_print"))
            : current.status,
        } : current);
        void onSaved();
      }
      if (result.remaining_rfid_count === 0) {
        setConnection("Semua RFID selesai");
        toast.success(`Semua RFID untuk ${item.product_name_snapshot} selesai dipasang.`);
        void stop();
      }
    };
      socket.onerror = () => { if (!cancelled && !stoppingRef.current) { setConnectionErrorKind("connection"); setConnectionError(connectionHelp("Koneksi WebSocket ke backend gagal.")); } };
      socket.onclose = () => { if (!cancelled && !stoppingRef.current) { setConnection("Reader terputus"); setConnectionErrorKind("connection"); setConnectionError(connectionHelp("Koneksi reader terputus.")); } };
    };

    void start();

    return () => {
      cancelled = true;
      void stop();
    };
  }, [item.id, item.product_name_snapshot, loadProgress, onSaved, pushFeedback, stop, toast]);

  return <div
    className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 p-4"
    onMouseDown={(event) => {
      if (event.target === event.currentTarget) requestClose();
    }}
  >
<section
  ref={dialogRef}
  tabIndex={-1}
  role="dialog"
  aria-modal="true"
  aria-labelledby="rfid-scanner-title"
  className="mx-auto my-4 w-full max-w-3xl rounded-xl border border-slate-600 bg-slate-900 p-4 shadow-2xl shadow-slate-950/30 outline-none sm:my-6 sm:p-5"
>
<div className="flex items-start justify-between gap-3">
<div className="min-w-0">
<p className="text-xs font-bold tracking-[.14em] text-teal-300">REALTIME RFID SCAN</p>
<h2 id="rfid-scanner-title" className="mt-1 break-words text-xl font-bold">{item.product_name_snapshot}</h2>
<p className="mt-1 text-sm text-slate-400">{progress ? `${progress.assigned_rfid_count} / ${progress.required_rfid_count} terpasang · ${progress.remaining_rfid_count} tersisa` : "Memuat progres…"}</p>
</div>
<button disabled={starting} onClick={requestClose} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-slate-600 px-3 py-2 text-sm font-semibold disabled:opacity-50">Tutup</button>
</div>
<Alert variant="info" className="mt-5">
<p className="text-xs uppercase tracking-wide opacity-70">Status koneksi</p>
<p className="mt-1 font-bold">{connection}</p>{session && <p className="mt-1 font-mono text-xs opacity-70">scan session: {session.id}</p>}</Alert>{connectionError && <Alert variant="error" title={connectionErrorKind === "session" ? "Session aktif" : connectionErrorKind === "validation" ? "Scan ditolak" : "Koneksi terputus"} className="mt-4">
<p>{connectionError}</p>
</Alert>}{feedback && <Alert variant={feedback.kind === "success" ? "success" : "error"} title={`${feedback.label} · ${feedback.uid}`} className="mt-4">
<p className="font-semibold">{feedback.message}</p>
</Alert>}<div className="mt-4 rounded-lg bg-slate-800 p-4">
<p className="font-bold">Cara penggunaan</p>
<p className="mt-1 text-sm text-slate-400">Pastikan label item sudah dicetak dan ditempel ke RFID, reader Orange Pi aktif, lalu dekatkan tag RFID satu per satu. UID valid akan langsung disimpan; item selesai setelah seluruh RFID terpasang.</p>
</div>{history.length > 0 && <div className="mt-4 rounded-lg bg-slate-800 p-4">
<p className="font-bold">Riwayat scan</p>
<div className="mt-3 space-y-2">{history.map((entry, index) => <div key={`${entry.uid}-${index}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 pb-2 text-sm last:border-0 last:pb-0">
<span className={`font-black ${entry.kind === "success" ? "text-emerald-300" : "text-red-300"}`}>{errorLabel(entry.kind)}</span>
<span className="break-all font-mono text-slate-300">{entry.uid}</span>
<span className="w-full text-slate-400">{entry.message}</span>
</div>)}</div>
</div>}<Field className="mt-5 block text-sm font-semibold" label="Reader code" hint="Reader code harus sama dengan konfigurasi gateway Orange Pi.">
<input disabled value={session?.reader_code || process.env.NEXT_PUBLIC_RFID_PO_READER_CODE || "orangepi-reader-01"} className={input}/>
</Field>
</section>
</div>;
}
