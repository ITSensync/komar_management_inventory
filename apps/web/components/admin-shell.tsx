"use client";

import { FileText, LayoutDashboard, PackageCheck, Tags, Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { AppShell, type ShellNavItem } from "@/components/app-shell";

const navigation: ShellNavItem[] = [
  { href: "/app/admin/dashboard", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/app/admin/katalog", label: "Katalog produk", icon: Tags },
  {
    href: "/app/admin/purchase-orders",
    label: "Session PO",
    icon: FileText,
    matchPrefixes: ["/app/admin/print-jobs"],
  },
  { href: "/app/admin/racks", label: "Master rak", icon: Warehouse },
  { href: "/app/admin/outbound-trash", label: "Outbound / Trash", icon: PackageCheck },
];

export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <AppShell navigation={navigation} navLabel="Menu utama">
      {children}
    </AppShell>
  );
}
