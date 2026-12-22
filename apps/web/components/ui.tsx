"use client";

import { AlertTriangle, ArrowDown, ArrowRight, CheckCircle2, FileText, Info, Package, Printer, ScanLine, X, XCircle } from "lucide-react";
import { cloneElement, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useDialogFocus } from "@/lib/dialog";

export function StatusBadge({ value }: { value: string }) {
  const tone = value === "active" || value === "printed" || value === "completed" || value === "label_printed" || value === "eligible" || value === "placed" || value === "stored" || value === "available" || value === "assigned"
    ? "ns-badge--success"
    : value === "pending_tags" || value === "labels_printed" || value === "ready_to_print" || value === "generated" || value === "pending_tag" || value === "tag_assigned"
      ? "ns-badge--warning"
      : value === "cancelled" || value === "failed" || value === "rejected" || value === "error" || value === "inactive"
        ? "ns-badge--danger"
        : "ns-badge--default";
  const labels: Record<string, string> = {
    active: "Aktif", printed: "Sudah dicetak", completed: "Selesai", label_printed: "Label tercetak",
    eligible: "Siap diproses", placed: "Sudah ditempatkan", stored: "Tersimpan", pending_tags: "Menunggu RFID",
    labels_printed: "Label siap · menunggu RFID", pending_tag: "Menunggu RFID", tag_assigned: "RFID terpasang",
    ready_to_print: "RFID lengkap · siap dicetak", generated: "Label dibuat", cancelled: "Dibatalkan", failed: "Gagal",
    rejected: "Ditolak", error: "Error", available: "Tersedia", assigned: "Terpasang", inactive: "Tidak aktif",
    outbound: "Keluar gudang", trash: "Dibuang",
  };
  return <span className={`ns-badge ${tone}`}>{labels[value] ?? value.replaceAll("_", " ")}</span>;
}

export type AlertVariant = "error" | "warning" | "success" | "info";

const alertTone: Record<AlertVariant, { wrap: string; icon: string; title: string }> = {
  error: { wrap: "ns-alert-error", icon: "text-red-600", title: "text-red-900" },
  warning: { wrap: "ns-alert-warning", icon: "text-amber-600", title: "text-amber-900" },
  success: { wrap: "ns-alert-success", icon: "text-emerald-600", title: "text-emerald-900" },
  info: { wrap: "ns-alert-info", icon: "text-teal-600", title: "text-teal-900" },
};

const alertIcon: Record<AlertVariant, typeof Info> = {
  error: XCircle,
  warning: AlertTriangle,
  success: CheckCircle2,
  info: Info,
};

export function Alert({ variant = "info", title, children, className = "" }: { variant?: AlertVariant; title?: string; children?: ReactNode; className?: string }) {
  const tone = alertTone[variant];
  const Icon = alertIcon[variant];
  return (
    <div role={variant === "error" || variant === "warning" ? "alert" : "status"} className={`flex gap-3 rounded-md border border-l-4 p-3 text-sm ${tone.wrap} ${className}`}>
      <Icon size={18} className={`mt-0.5 shrink-0 ${tone.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className={`font-semibold ${tone.title}`}>{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function ErrorList({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return <Alert variant="error"><ul className="list-inside list-disc space-y-1 font-medium">{messages.map((message, index) => <li key={`${message}-${index}`}>{message}</li>)}</ul></Alert>;
}

export type ToastVariant = "success" | "error" | "info";
type ToastItem = { id: number; variant: ToastVariant; message: string; title?: string; duration: number };
type ToastApi = {
  success: (message: string, title?: string) => void;
  error: (message: string, title?: string) => void;
  info: (message: string, title?: string) => void;
  dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastApi | null>(null);
let toastSequence = 0;

const toastTone: Record<ToastVariant, { wrap: string; icon: string; title: string; accent: string }> = {
  success: { wrap: "border-emerald-200 bg-white text-slate-700", icon: "text-emerald-600", title: "text-emerald-900", accent: "border-l-[#22C55E]" },
  error: { wrap: "border-red-200 bg-white text-slate-700", icon: "text-red-600", title: "text-red-900", accent: "border-l-[#EF4444]" },
  info: { wrap: "border-teal-200 bg-white text-slate-700", icon: "text-teal-600", title: "text-teal-900", accent: "border-l-[#2563EB]" },
};

const toastIcon: Record<ToastVariant, typeof Info> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
};

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.duration);

  useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt));
    };
  }, [paused, onDismiss, toast.id]);

  const tone = toastTone[toast.variant];
  const Icon = toastIcon[toast.variant];

  return (
    <div
      role={toast.variant === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false);
      }}
      className={`pointer-events-auto flex w-full max-w-sm gap-3 rounded-lg border border-l-4 p-3.5 shadow-lg shadow-slate-900/10 ${tone.accent} ${tone.wrap}`}
    >
      <Icon size={20} className={`mt-0.5 shrink-0 ${tone.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {toast.title && <p className={`text-sm font-semibold ${tone.title}`}>{toast.title}</p>}
        <p className="mt-0.5 break-words text-sm leading-5">{toast.message}</p>
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Tutup notifikasi"
        className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center self-start rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((variant: ToastVariant, message: string, title?: string) => {
    const id = ++toastSequence;
    const duration = variant === "error" ? 9000 : 6000;
    setToasts((current) => [...current, { id, variant, message, title, duration }]);
  }, []);

  const api = useMemo<ToastApi>(() => ({
    success: (message, title) => push("success", message, title ?? "Berhasil"),
    error: (message, title) => push("error", message, title ?? "Gagal"),
    info: (message, title) => push("info", message, title),
    dismiss,
  }), [dismiss, push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" aria-label="Notifikasi" className="pointer-events-none fixed inset-x-3 top-3 z-[60] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:top-4">
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast harus dipakai di dalam ToastProvider.");
  return context;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
  pending = false,
  tone = "danger",
  children,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
  tone?: "danger" | "primary";
  children?: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogFocus(dialogRef, onClose, pending);

  const confirmTone = tone === "primary"
    ? "bg-primary text-white hover:bg-primary-hover"
    : "bg-red-600 text-white hover:bg-red-700";

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl outline-none sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h2>
            <p id={descriptionId} className="mt-2 text-sm leading-6 text-slate-500">{description}</p>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            disabled={pending}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {children}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
          <button
            type="button"
            data-autofocus
            onClick={onClose}
            disabled={pending}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50 sm:w-auto"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className={`inline-flex min-h-11 w-full items-center justify-center rounded-md px-4 py-2 text-sm font-semibold shadow-sm transition disabled:opacity-50 sm:w-auto ${confirmTone}`}
          >
            {pending ? "Memproses…" : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

export function PageState({ children }: { children: ReactNode }) {
  return <div role="status" className="rounded-lg border border-line bg-surface p-6 text-sm text-secondary">{children}</div>;
}

const workflowSteps = [
  { label: "Katalog", icon: Package },
  { label: "Session PO", icon: FileText },
  { label: "Label", icon: Printer },
  { label: "RFID", icon: ScanLine },
  { label: "Selesai", icon: CheckCircle2 },
];

export function WorkflowSteps({ current = 1 }: { current?: number }) {
  return (
    <ol aria-label="Alur kerja inventaris" className="flex flex-col gap-1.5 sm:flex-row sm:items-stretch sm:gap-1.5">
      {workflowSteps.map((step, index) => {
        const number = index + 1;
        const done = number < current;
        const active = number === current;
        const Icon = step.icon;
        return (
          <li key={step.label} className="flex flex-1 flex-col items-center gap-1 sm:flex-row sm:gap-1.5">
            <div className={`flex w-full flex-1 items-center gap-2 rounded-lg border px-3 py-2.5 text-sm transition ${active ? "border-primary bg-primary-softer font-semibold text-primary-text" : done ? "border-emerald-200 bg-emerald-50 font-medium text-emerald-700" : "border-line bg-subtle font-medium text-muted"}`}>
              <span className={`grid size-7 shrink-0 place-items-center rounded-full ${active ? "bg-primary text-white" : done ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-500"}`}>
                <Icon size={15} aria-hidden="true" />
              </span>
              <span className="truncate">{step.label}</span>
            </div>
            {index < workflowSteps.length - 1 && (
              <span className="shrink-0 text-slate-400" aria-hidden="true">
                <ArrowDown size={15} className="sm:hidden" />
                <ArrowRight size={15} className="hidden sm:block" />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Tombol ikon info kecil. Klik untuk menampilkan penjelasan dalam bahasa simpel;
 * arahkan kursor untuk melihat tooltip bawaan browser sebagai fallback.
 */
export function InfoHint({ text, align = "left" }: { text: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="relative inline-flex shrink-0 align-middle">
      <button
        type="button"
        aria-label={`Penjelasan: ${text}`}
        aria-expanded={open}
        aria-controls={id}
        title={text}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-7 items-center justify-center rounded-full border border-slate-300 text-slate-500 transition hover:border-teal-300 hover:text-teal-200 focus:border-teal-300 focus:text-teal-200 focus:outline-none"
      >
        <Info size={13} aria-hidden="true" />
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className={`absolute ${align === "right" ? "right-0" : "left-0"} top-8 z-40 block w-64 max-w-[calc(100vw-2.5rem)] rounded-lg border border-teal-300/30 bg-slate-950 p-2.5 text-left text-xs font-normal leading-5 text-slate-200 shadow-xl`}
        >
          {text}
        </span>
      )}
    </span>
  );
}

/**
 * Field form dengan label, ikon info, dan penjelasan yang bisa dibuka.
 * `children` harus berupa satu elemen input/select/textarea agar `id` dapat
 * dihubungkan ke label untuk aksesibilitas.
 */
export function Field({ label, hint, required = false, invalid = false, className = "", children }: {
  label: string;
  hint: string;
  required?: boolean;
  invalid?: boolean;
  className?: string;
  children: ReactElement<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" }>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const control = cloneElement(children, {
    id: children.props.id ?? id,
    "aria-describedby": [children.props["aria-describedby"], hintId].filter(Boolean).join(" ") || undefined,
    ...(invalid ? { "aria-invalid": children.props["aria-invalid"] ?? true } : {}),
  });

  return (
    <div className={className || "block text-sm font-semibold"}>
      <div className="flex items-center gap-1.5">
        <label htmlFor={children.props.id ?? id} className="text-sm font-semibold">
          {label}
          {required && <span className="ml-0.5 text-red-600" aria-hidden="true">*</span>}
        </label>
        <InfoHint text={hint} />
      </div>
      <p id={hintId} className={`mt-1 text-xs font-normal leading-5 ${invalid ? "text-red-600" : "text-slate-500"}`}>{hint}</p>
      {control}
    </div>
  );
}
