"use client";

import { History, LayoutDashboard, ListChecks, PackageSearch, Tags } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, type ApiEnvelope, type SupervisorMonitoring } from "@/lib/api";
import { SUPERVISOR_DATA_CHANGED_EVENT } from "@/lib/supervisor-events";
import { AppShell, type ShellNavItem } from "@/components/app-shell";

export function SupervisorShell({ children }: { children: ReactNode }) {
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

  const navigation: ShellNavItem[] = [
    { href: "/app/supervisor/dashboard", label: "Ringkasan", icon: LayoutDashboard },
    { href: "/app/supervisor/tasks", label: "Daftar tugas", icon: ListChecks, badge: taskCount },
    { href: "/app/supervisor/racks", label: "Barang di rak", icon: PackageSearch },
    { href: "/app/supervisor/history", label: "Riwayat", icon: History },
    { href: "/app/supervisor/products", label: "Produk terdaftar", icon: Tags },
  ];

  return (
    <AppShell navigation={navigation} navLabel="Monitoring">
      {children}
    </AppShell>
  );
}
