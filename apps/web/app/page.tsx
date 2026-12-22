import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Barcode, FileText, Tags } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = { title: "Session PO dan RFID", alternates: { canonical: "/" } };

const features = [
  [FileText, "Session PO", "Kelola banyak item dalam satu session aktif sampai selesai manual."],
  [Barcode, "Scan RFID", "Pasangkan UID secara bertahap ke paket rencana dari server."],
  [Tags, "Label terverifikasi", "Preview snapshot label lalu konfirmasi hasil cetak fisik."],
] as const;

export default function HomePage() {
  return (
    <main className="min-h-screen bg-canvas px-5 py-6 text-foreground md:px-8">
      <nav className="mx-auto flex max-w-[1280px] items-center justify-between gap-3">
        <Link className="flex items-center gap-2.5 text-sm font-bold tracking-[.2em] text-foreground" href="/">
          <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary text-base font-bold tracking-normal text-white shadow-sm">K</span>
          KOMAR
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle compact className="px-2 sm:px-3" />
          <Link className="inline-flex min-h-11 items-center rounded-md bg-primary px-3 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-hover active:bg-primary-active sm:px-4" href="/app/admin/dashboard">Buka dashboard</Link>
        </div>
      </nav>
      <section className="mx-auto grid max-w-[1280px] gap-10 py-12 sm:py-20 lg:grid-cols-[1.25fr_.75fr] lg:py-28">
        <div>
          <p className="mb-4 text-sm font-semibold tracking-[.18em] text-primary-text">PO & RFID MANAGEMENT</p>
          <h1 className="max-w-3xl text-4xl font-bold leading-[1.1] tracking-tight text-foreground sm:text-5xl md:text-6xl">Siapkan paket, RFID, dan label dalam satu alur.</h1>
          <p className="mt-6 max-w-xl text-lg leading-[1.6] text-secondary">Dashboard admin yang membantu Anda menyelesaikan pekerjaan PO dari produk sampai label dengan langkah yang jelas.</p>
          <Link href="/app/admin/dashboard" className="mt-8 inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-6 py-3 font-semibold text-white shadow-md transition hover:bg-primary-hover active:bg-primary-active">Mulai bekerja <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
        <div className="ui-card self-start">
          <p className="text-sm font-semibold text-primary-text">Alur operasional</p>
          <p className="mt-3 text-2xl font-semibold leading-snug text-foreground">Produk → Session → RFID → Label</p>
          <div className="my-5 h-px bg-slate-700" />
          <p className="text-sm leading-6 text-secondary">Ikuti setiap langkah secara berurutan. Server menyimpan status terbaru agar pekerjaan dapat dilanjutkan dengan aman.</p>
        </div>
      </section>
      <section className="mx-auto grid max-w-[1280px] gap-4 pb-12 sm:pb-20 md:grid-cols-3">
        {features.map(([Icon, title, text]) => (
          <article key={title} className="ui-card">
            <span className="inline-grid size-10 place-items-center rounded-md bg-primary-softer text-primary"><Icon size={20} aria-hidden="true" /></span>
            <h2 className="mt-4 text-lg font-semibold text-foreground">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-secondary">{text}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
