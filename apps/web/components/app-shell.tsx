"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X, type LucideIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import { useDialogFocus } from "@/lib/dialog";

export type ShellNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
  matchPrefixes?: string[];
};

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className={`flex min-w-0 items-center gap-3 ${compact ? "" : "mb-6"} h-12`}>
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-lg font-bold text-white shadow-sm">K</span>
      <span className="min-w-0">
        <span className="block font-bold tracking-[.14em] text-foreground">KOMAR</span>
        <span className="block truncate text-xs text-muted">Ruang kerja inventori</span>
      </span>
    </Link>
  );
}

function Navigation({
  navigation,
  pathname,
  navLabel,
  onNavigate,
}: {
  navigation: ShellNavItem[];
  pathname: string;
  navLabel: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      <p className="mb-2 px-4 text-[11px] font-semibold uppercase tracking-[.14em] text-muted">{navLabel}</p>
      <nav aria-label={navLabel} className="grid gap-1">
        {navigation.map((item) => {
          const Icon = item.icon;
          const active =
            pathname === item.href ||
            Boolean(item.matchPrefixes?.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`ns-nav-item ${active ? "ns-nav-item--active" : ""}`}
            >
              <Icon size={20} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.badge && item.badge > 0 ? (
                <span className="ns-nav-badge">{item.badge > 99 ? "99+" : item.badge}</span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

export function AppShell({
  children,
  navigation,
  navLabel,
}: {
  children: ReactNode;
  navigation: ShellNavItem[];
  navLabel: string;
}) {
  const pathname = usePathname();
  const [menuOpenPath, setMenuOpenPath] = useState<string | null>(null);
  const menuOpen = menuOpenPath === pathname;
  const drawerRef = useRef<HTMLDivElement>(null);

  useDialogFocus(drawerRef, () => setMenuOpenPath(null), false, menuOpen);

  return (
    <div className="min-h-screen bg-canvas text-foreground lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      <aside className="no-print hidden border-r border-line bg-surface p-4 lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto">
        <Brand />
        <Navigation navigation={navigation} pathname={pathname} navLabel={navLabel} />
        <div className="mt-auto pt-6">
          <AccountMenu />
        </div>
      </aside>

      <div className="min-w-0">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur lg:hidden">
          <Brand compact />
          <button
            type="button"
            onClick={() => setMenuOpenPath(pathname)}
            aria-label="Buka menu navigasi"
            aria-expanded={menuOpen}
            aria-controls="app-mobile-drawer"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-secondary transition hover:border-primary hover:bg-primary-softer hover:text-primary-text"
          >
            <Menu size={19} aria-hidden="true" />
            <span className="hidden sm:inline">Menu</span>
          </button>
        </header>

        <main className="min-w-0 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-[1280px]">{children}</div>
        </main>
      </div>

      {menuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Tutup menu navigasi"
            onClick={() => setMenuOpenPath(null)}
            className="absolute inset-0 h-full w-full cursor-default bg-slate-950/50 backdrop-blur-sm"
          />
          <div
            id="app-mobile-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="app-drawer-title"
            tabIndex={-1}
            className="absolute inset-y-0 left-0 flex w-[min(20rem,calc(100vw-3rem))] max-w-full flex-col overflow-y-auto border-r border-line bg-surface p-4 shadow-2xl outline-none"
          >
            <div className="flex items-center justify-between gap-3">
              <div id="app-drawer-title" className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[.14em] text-muted">Navigasi KOMAR</p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpenPath(null)}
                aria-label="Tutup menu"
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-line text-secondary transition hover:border-primary hover:bg-primary-softer hover:text-primary-text"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4">
              <Brand />
            </div>
            <Navigation
              navigation={navigation}
              pathname={pathname}
              navLabel={navLabel}
              onNavigate={() => setMenuOpenPath(null)}
            />
            <div className="mt-auto pt-6">
              <AccountMenu />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
