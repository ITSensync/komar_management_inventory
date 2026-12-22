"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { History, LayoutDashboard, ListChecks, PackageSearch, Tags } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import { api, type ApiEnvelope, type SupervisorMonitoring } from "@/lib/api";
import { SUPERVISOR_DATA_CHANGED_EVENT } from "@/lib/supervisor-events";

const navigation = [
  { href: "/app/supervisor/dashboard", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/app/supervisor/tasks", label: "Daftar tugas", icon: ListChecks },
  { href: "/app/supervisor/racks", label: "Barang di rak", icon: PackageSearch },
  { href: "/app/supervisor/history", label: "History", icon: History },
  { href: "/app/supervisor/products", label: "Produk terdaftar", icon: Tags },
];

export function SupervisorShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [taskCount, setTaskCount] = useState(0);
  useEffect(() => {
    let active = true;

    const refreshTaskCount = async () => {
      try {
        const response = await api<ApiEnvelope<SupervisorMonitoring>>("/api/supervisor/monitoring");
        if (active) setTaskCount(response.data.attention?.reduce((sum, group) => sum + group.total, 0) || 0);
      } catch {
        // Biarkan angka terakhir tetap tampil saat koneksi sedang bermasalah.
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshTaskCount();
    };

    void refreshTaskCount();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshTaskCount();
    }, 30000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener(SUPERVISOR_DATA_CHANGED_EVENT, refreshTaskCount);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener(SUPERVISOR_DATA_CHANGED_EVENT, refreshTaskCount);
    };
  }, []);
  return <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
    <aside className="no-print border-b border-line bg-surface p-4 lg:min-h-screen lg:border-b-0 lg:border-r">
      <Link href="/app/supervisor/dashboard" className="mb-6 flex h-12 items-center gap-3 px-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-lg font-bold text-white shadow-sm">K</span>
        <div className="min-w-0"><p className="font-bold tracking-[.14em] text-foreground">KOMAR</p><p className="text-xs text-muted">Tampilan kepala gudang</p></div>
      </Link>
      <p className="mb-2 px-4 text-[11px] font-semibold uppercase tracking-[.14em] text-muted">Monitoring</p>
      <nav className="grid grid-cols-2 gap-1 lg:grid-cols-1">
        {navigation.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href && !item.href.includes("#");
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`ns-nav-item ${active ? "ns-nav-item--active" : ""}`}
            >
              <Icon size={20} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.href === "/app/supervisor/tasks" && taskCount > 0 && <span className="ns-nav-badge">{taskCount > 99 ? "99+" : taskCount}</span>}
            </Link>
          );
        })}
      </nav>
      <AccountMenu />
    </aside>
    <main className="min-w-0 p-4 md:p-6"><div className="mx-auto max-w-[1280px]">{children}</div></main>
  </div>;
}
