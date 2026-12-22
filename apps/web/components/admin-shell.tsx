"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, LayoutDashboard, PackageCheck, Tags, Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";

const navigation = [
  { href: "/app/admin/dashboard", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/app/admin/katalog", label: "Katalog produk", icon: Tags },
  { href: "/app/admin/purchase-orders", label: "Session PO", icon: FileText },
  { href: "/app/admin/racks", label: "Master rak", icon: Warehouse },
  { href: "/app/admin/outbound-trash", label: "Outbound / Trash", icon: PackageCheck },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="no-print border-b border-line bg-surface p-4 lg:min-h-screen lg:border-b-0 lg:border-r">
        <Link href="/app/admin/dashboard" className="mb-6 flex h-12 items-center gap-3 px-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-lg font-bold text-white shadow-sm">K</span>
          <div className="min-w-0">
            <p className="font-bold tracking-[.14em] text-foreground">KOMAR</p>
            <p className="text-xs text-muted">Inventory workspace</p>
          </div>
        </Link>
        <p className="mb-2 px-4 text-[11px] font-semibold uppercase tracking-[.14em] text-muted">Menu utama</p>
        <nav className="grid grid-cols-2 gap-1 lg:grid-cols-1">
          {navigation.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || (item.href === "/app/admin/purchase-orders" && pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`ns-nav-item ${active ? "ns-nav-item--active" : ""}`}
              >
                <Icon size={20} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <AccountMenu />
      </aside>
      <main className="min-w-0 p-4 md:p-6">
        <div className="mx-auto max-w-[1280px]">{children}</div>
      </main>
    </div>
  );
}
