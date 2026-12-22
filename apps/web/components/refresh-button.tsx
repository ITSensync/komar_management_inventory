"use client";

import { Loader2, RefreshCcw } from "lucide-react";

type RefreshButtonProps = {
  onClick: () => void | Promise<void>;
  loading?: boolean;
  disabled?: boolean;
  label?: string;
};

export function RefreshButton({
  onClick,
  loading = false,
  disabled = false,
  label = "Perbarui",
}: RefreshButtonProps) {
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={disabled || loading}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-600 px-3 py-2 text-sm font-bold text-slate-200 transition hover:border-teal-300 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {loading ? (
        <Loader2 size={16} className="animate-spin" aria-hidden="true" />
      ) : (
        <RefreshCcw size={16} aria-hidden="true" />
      )}
      {label}
    </button>
  );
}
