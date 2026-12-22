"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { ArrowLeft, KeyRound, Loader2, LogOut, UserRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui";
import { RefreshButton } from "@/components/refresh-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { landingPathForRole } from "@/lib/auth-routing";
import type { WebRole } from "@/lib/auth-tokens";

type AccountUser = {
  id: string;
  username: string;
  name: string;
  role: WebRole;
};

type ApiResult = {
  success?: boolean;
  message?: string;
  data?: { user?: AccountUser };
};

const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-teal-300";

function roleLabel(role: WebRole) {
  return role === "admin" ? "Admin" : "Supervisor";
}

export function AccountSettings() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [newUsername, setNewUsername] = useState("");
  const [usernamePassword, setUsernamePassword] = useState("");
  const [usernameBusy, setUsernameBusy] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  const [usernameSuccess, setUsernameSuccess] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  const loadAccount = useCallback(async () => {
    try {
      const response = await fetch("/bff/auth/session", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json().catch(() => ({})) as ApiResult;
      if (!response.ok || !body.data?.user) {
        window.location.replace("/login");
        return;
      }
      setUser(body.data.user);
      setNewUsername(body.data.user.username);
      setLoadError("");
    } catch {
      setLoadError("Tidak dapat memuat data akun. Periksa koneksi Anda.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  const refreshAccount = async () => {
    setRefreshing(true);
    await loadAccount();
  };

  const submitUsername = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || usernameBusy) return;
    setUsernameError("");
    setUsernameSuccess("");
    setUsernameBusy(true);
    try {
      const response = await fetch("/bff/api/auth/me/username", {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: newUsername, current_password: usernamePassword }),
      });
      const body = await response.json().catch(() => ({})) as ApiResult;
      if (!response.ok || !body.data?.user) {
        setUsernameError(body.message || "Username gagal diubah.");
        return;
      }
      setUser(body.data.user);
      setNewUsername(body.data.user.username);
      setUsernamePassword("");
      setUsernameSuccess("Username berhasil diubah. Gunakan username baru saat login berikutnya.");
    } catch {
      setUsernameError("Tidak dapat terhubung ke server.");
    } finally {
      setUsernameBusy(false);
    }
  };

  const submitPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordError("");
    if (newPassword !== confirmPassword) {
      setPasswordError("Konfirmasi password baru tidak sama.");
      return;
    }
    setPasswordBusy(true);
    try {
      const response = await fetch("/bff/api/auth/me/password", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      const body = await response.json().catch(() => ({})) as ApiResult;
      if (!response.ok) {
        setPasswordError(body.message || "Password gagal diubah.");
        return;
      }
      window.location.replace("/login?changed=1");
    } catch {
      setPasswordError("Tidak dapat terhubung ke server.");
    } finally {
      setPasswordBusy(false);
    }
  };

  const logout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/bff/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
    } catch {
      // Tetap arahkan ke halaman login; cookie sesi akan kedaluwarsa.
    }
    window.location.replace("/login?logged_out=1");
  };

  if (loading) {
    return <main className="grid min-h-screen place-items-center bg-slate-950 text-slate-300"><span className="flex items-center gap-2 text-sm"><Loader2 size={18} className="animate-spin text-teal-300" /> Memuat akun...</span></main>;
  }

  if (loadError || !user) {
    return <main className="grid min-h-screen place-items-center bg-slate-950 px-5 text-slate-300"><Alert variant="error" title="Gagal memuat akun">{loadError || "Sesi tidak ditemukan."}</Alert></main>;
  }

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-8 text-slate-100 md:px-10">
      <div className="mx-auto max-w-4xl">
        <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link href={landingPathForRole(user.role)} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-400 transition hover:text-teal-200"><ArrowLeft size={16} /> Kembali ke dashboard</Link>
            <h1 className="mt-3 text-3xl font-black text-slate-50">Akun Saya</h1>
            <p className="mt-1 text-sm text-slate-400">{user.name} · @{user.username} · {roleLabel(user.role)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggle compact />
            <RefreshButton onClick={refreshAccount} loading={refreshing} />
            <button type="button" onClick={logout} disabled={loggingOut} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-bold text-slate-200 transition hover:border-red-300/50 hover:text-red-200 disabled:opacity-60">
              {loggingOut ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} />} Keluar
            </button>
          </div>
        </div>

        {loadError && <Alert variant="error" className="mb-5">{loadError}</Alert>}

        <div className="grid gap-5 lg:grid-cols-2">
          <form onSubmit={submitUsername} className="grid content-start gap-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-teal-300/10 text-teal-200"><UserRound size={19} /></span>
              <div><h2 className="font-black text-slate-50">Ganti username</h2><p className="text-xs text-slate-400">Username dipakai untuk login.</p></div>
            </div>
            {usernameError && <Alert variant="error">{usernameError}</Alert>}
            {usernameSuccess && <Alert variant="success">{usernameSuccess}</Alert>}
            <label className="grid gap-2 text-sm font-semibold text-slate-200">Username baru
              <input value={newUsername} onChange={(event) => setNewUsername(event.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false} className={inputClass} />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-slate-200">Password saat ini
              <input type="password" value={usernamePassword} onChange={(event) => setUsernamePassword(event.target.value)} required autoComplete="current-password" className={inputClass} />
            </label>
            <p className="text-xs leading-5 text-slate-500">3-32 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung.</p>
            <button type="submit" disabled={usernameBusy || newUsername.trim().toLowerCase() === user.username} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-300 px-4 py-3 text-sm font-black text-slate-950 transition hover:bg-teal-200 disabled:cursor-not-allowed disabled:opacity-50">
              {usernameBusy && <Loader2 size={16} className="animate-spin" />} Simpan username
            </button>
          </form>

          <form onSubmit={submitPassword} className="grid content-start gap-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-amber-300/10 text-amber-200"><KeyRound size={19} /></span>
              <div><h2 className="font-black text-slate-50">Ganti password</h2><p className="text-xs text-slate-400">Semua sesi akan diakhiri setelah password berubah.</p></div>
            </div>
            {passwordError && <Alert variant="error">{passwordError}</Alert>}
            <label className="grid gap-2 text-sm font-semibold text-slate-200">Password saat ini
              <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required autoComplete="current-password" className={inputClass} />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-slate-200">Password baru
              <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={8} autoComplete="new-password" className={inputClass} />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-slate-200">Ulangi password baru
              <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} autoComplete="new-password" className={inputClass} />
            </label>
            <p className="text-xs leading-5 text-slate-500">Minimal 8 karakter, mengandung huruf dan angka, dan tidak sama dengan username.</p>
            <button type="submit" disabled={passwordBusy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 py-3 text-sm font-black text-slate-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-60">
              {passwordBusy && <Loader2 size={16} className="animate-spin" />} Simpan password
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
