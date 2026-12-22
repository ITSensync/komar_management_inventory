"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Loader2, LogOut, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { identifyUser, resetAnalytics } from "@/lib/analytics";

type AccountUser = { name: string; username: string; role: "admin" | "supervisor" | "site_employee" };

const roleLabels: Record<AccountUser["role"], string> = {
  admin: "Admin",
  supervisor: "Supervisor",
  site_employee: "Petugas lapangan",
};

const roleTones: Record<AccountUser["role"], string> = {
  admin: "ns-badge--primary",
  supervisor: "ns-badge--warning",
  site_employee: "ns-badge--default",
};

const cardClass = "no-print mt-6 rounded-lg border border-line bg-surface p-4 shadow-sm";

function initialsFor(name: string, username: string) {
  const source = (name || username).trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase() || "?";
}

export function AccountMenu() {
  const pathname = usePathname();
  const [user, setUser] = useState<AccountUser | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/bff/auth/session", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("session");
        const body = await response.json().catch(() => null) as { data?: { user?: AccountUser } } | null;
        if (!body?.data?.user) throw new Error("session");
        if (!active) return;
        setUser(body.data.user);
        identifyUser(body.data.user.username, {
          name: body.data.user.name,
          role: body.data.user.role,
        });
        setPhase("ready");
      })
      .catch(() => {
        if (active) setPhase("error");
      });
    return () => { active = false; };
  }, [reloadKey]);

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/bff/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
    } catch {
      // Cookie tetap akan kedaluwarsa; arahkan ke halaman login.
    }
    resetAnalytics();
    window.location.replace("/login?logged_out=1");
  };

  if (!user) {
    return (
      <>
        <section aria-label="Identitas akun" aria-busy={phase === "loading"} className={cardClass}>
          {phase === "loading" ? (
            <>
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="size-10 shrink-0 animate-pulse rounded-md bg-subtle" />
                <div className="min-w-0 flex-1 space-y-2">
                  <span className="block h-3 w-24 animate-pulse rounded-full bg-subtle" />
                  <span className="block h-2.5 w-16 animate-pulse rounded-full bg-slate-200" />
                </div>
              </div>
              <p role="status" className="mt-3 text-xs text-muted">Memuat akun...</p>
            </>
          ) : (
            <div role="alert">
              <p className="text-xs leading-5 text-muted">Data akun belum dapat dimuat.</p>
              <button
                type="button"
                onClick={() => {
                  setPhase("loading");
                  setReloadKey((key) => key + 1);
                }}
                className="mt-2 inline-flex min-h-9 items-center justify-center rounded-md border border-line bg-surface px-3 py-2 text-xs font-semibold text-secondary transition hover:border-primary hover:bg-primary-softer hover:text-primary-text"
              >
                Coba lagi
              </button>
            </div>
          )}
        </section>
        <div className="no-print mt-2"><ThemeToggle className="w-full" /></div>
      </>
    );
  }

  const onAccountPage = pathname === "/app/akun";
  const roleTone = roleTones[user.role] || roleTones.site_employee;

  return (
    <>
      <section aria-label="Identitas akun" className={cardClass}>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-sm font-bold text-white shadow-sm">
            {initialsFor(user.name, user.username)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground" title={user.name}>{user.name}</p>
            <div className="mt-1 flex items-center gap-1.5">
              <p className="min-w-0 truncate text-xs text-muted" title={`@${user.username}`}>@{user.username}</p>
              <span className={`ns-badge shrink-0 ${roleTone}`}>
                {roleLabels[user.role] || user.role}
              </span>
            </div>
          </div>
        </div>
        <div className="mt-3 grid gap-1.5">
          <Link
            href="/app/akun"
            aria-current={onAccountPage ? "page" : undefined}
            className={`inline-flex min-h-10 items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition ${
              onAccountPage
                ? "border-primary bg-primary-softer text-primary-text"
                : "border-line bg-surface text-secondary hover:border-primary hover:bg-primary-softer hover:text-primary-text"
            }`}
          >
            <span className="inline-flex items-center gap-2"><UserRound size={15} aria-hidden="true" /> Akun saya</span>
            <ChevronRight size={14} className="opacity-60" aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={logout}
            disabled={loggingOut}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-xs font-semibold text-secondary transition hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loggingOut ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <LogOut size={15} aria-hidden="true" />}
            {loggingOut ? "Keluar..." : "Keluar"}
          </button>
        </div>
      </section>
      <div className="no-print mt-2"><ThemeToggle className="w-full" /></div>
    </>
  );
}
