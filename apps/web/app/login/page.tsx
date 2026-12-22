"use client";

import Link from "next/link";
import { Loader2, LockKeyhole, LogIn, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { identifyUser } from "@/lib/analytics";
import { isWebRole, resolvePostLoginPath } from "@/lib/auth-routing";

type RefreshResponse = {
  success?: boolean;
  data?: { user?: { role?: string; username?: string; name?: string } };
  message?: string;
};

export default function LoginPage() {
  const [phase, setPhase] = useState<"checking" | "form">("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      const params = new URLSearchParams(window.location.search);
      const changed = params.get("changed");
      const loggedOut = params.get("logged_out");
      const next = params.get("next");
      try {
        const response = await fetch("/bff/auth/refresh", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
        });
        if (response.ok) {
          const body = await response.json() as RefreshResponse;
          const role = body.data?.user?.role;
          if (active && role && isWebRole(role)) {
            window.location.replace(resolvePostLoginPath(role, next));
            return;
          }
        }
      } catch {
        // Tidak ada sesi refresh yang bisa dipakai; tampilkan form login.
      }
      if (!active) return;
      if (changed === "1") {
        setNotice("Password berhasil diubah. Silakan login kembali dengan password baru.");
      } else if (loggedOut === "1") {
        setNotice("Anda telah keluar dari dashboard.");
      }
      setPhase("form");
    };

    void bootstrap();
    return () => { active = false; };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const response = await fetch("/bff/auth/login", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const body = await response.json().catch(() => ({})) as RefreshResponse;
      const role = body.data?.user?.role;
      if (!response.ok || !role || !isWebRole(role)) {
        setError(body.message || "Username atau password salah.");
        return;
      }
      const user = body.data?.user;
      if (user?.username) {
        identifyUser(user.username, {
          name: user.name,
          role,
        });
      }
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.replace(resolvePostLoginPath(role, next));
    } catch {
      setError("Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative grid min-h-screen place-items-center bg-canvas px-5 py-10 text-foreground">
      <div className="absolute right-4 top-4"><ThemeToggle compact /></div>
      <div className="w-full max-w-md">
        <div className="mb-7 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-lg bg-primary text-xl font-bold text-white shadow-md">K</span>
          <p className="mt-4 text-sm font-bold tracking-[.24em] text-primary-text">KOMAR</p>
          <h1 className="mt-3 text-3xl font-bold leading-tight text-foreground">Masuk ke Dashboard</h1>
          <p className="mt-2 text-sm leading-6 text-secondary">Gunakan akun yang diberikan admin untuk membuka dashboard sesuai peran Anda.</p>
        </div>

        {phase === "checking" ? (
          <div className="flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-5 py-8 text-sm text-secondary shadow-md">
            <Loader2 size={18} className="animate-spin text-primary" />
            Memeriksa sesi...
          </div>
        ) : (
          <form onSubmit={submit} className="ns-card grid gap-4">
            {notice && <p role="status" className="ns-alert-info rounded-md border px-4 py-3 text-sm font-medium">{notice}</p>}
            {error && <p role="alert" className="ns-alert-error rounded-md border px-4 py-3 text-sm font-medium">{error}</p>}

            <label className="grid gap-2 text-sm font-semibold text-secondary">
              Username
              <span className="relative">
                <UserRound size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  autoFocus
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="username"
                  className="min-h-12 w-full rounded-md border border-slate-300 bg-surface py-3 pl-10 pr-4 text-sm text-foreground outline-none transition placeholder:text-slate-600 focus:border-teal-300"
                />
              </span>
            </label>

            <label className="grid gap-2 text-sm font-semibold text-secondary">
              Password
              <span className="relative">
                <LockKeyhole size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className="min-h-12 w-full rounded-md border border-slate-300 bg-surface py-3 pl-10 pr-4 text-sm text-foreground outline-none transition placeholder:text-slate-600 focus:border-teal-300"
                />
              </span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-primary px-6 py-3 text-base font-semibold text-white transition hover:bg-primary-hover active:bg-primary-active disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? <Loader2 size={18} className="animate-spin" /> : <LogIn size={18} />}
              {submitting ? "Memproses..." : "Masuk"}
            </button>
            <p className="text-center text-xs leading-5 text-muted">Petugas lapangan menggunakan aplikasi mobile, bukan dashboard web.</p>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-muted">
          <Link href="/" className="font-semibold text-secondary hover:text-primary-text">Kembali ke halaman utama</Link>
        </p>
      </div>
    </main>
  );
}
