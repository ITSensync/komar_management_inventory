import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Barcode, FileText, Tags } from "lucide-react";

export const metadata: Metadata = { title: "Session PO dan RFID", alternates: { canonical: "/" } };

const features = [
  [FileText, "Session PO", "Kelola banyak item dalam satu session aktif sampai selesai manual."],
  [Barcode, "Scan RFID", "Pasangkan UID secara bertahap ke paket rencana dari server."],
  [Tags, "Label terverifikasi", "Preview snapshot label lalu konfirmasi hasil cetak fisik."],
] as const;

export default function HomePage() {
  return <main className="min-h-screen px-5 py-6 md:px-12"><nav className="mx-auto flex max-w-6xl items-center justify-between"><Link className="font-black tracking-[.24em] text-teal-300" href="/">KOMAR</Link><Link className="rounded-xl border border-teal-300/50 px-3 py-1.5 text-sm font-bold text-teal-200" href="/app/admin/dashboard">Buka dashboard</Link></nav><section className="mx-auto grid max-w-6xl gap-10 py-24 lg:grid-cols-[1.25fr_.75fr] lg:py-36"><div><p className="mb-4 text-sm font-bold tracking-[.18em] text-teal-300">PO & RFID MANAGEMENT</p><h1 className="max-w-3xl text-5xl font-black leading-[1.04] text-slate-100 md:text-7xl">Siapkan paket, RFID, dan label dalam satu alur.</h1><p className="mt-7 max-w-xl text-lg leading-8 text-slate-300">Dashboard admin yang membantu Anda menyelesaikan pekerjaan PO dari produk sampai label dengan langkah yang jelas.</p><Link href="/app/admin/dashboard" className="mt-9 inline-flex items-center gap-2 rounded-xl bg-teal-300 px-5 py-3 font-bold text-slate-950">Mulai bekerja <ArrowRight size={18}/></Link></div><div className="ui-card border-teal-200/40 p-6"><p className="text-sm font-bold text-teal-700">Alur operasional</p><p className="mt-3 text-2xl font-bold">Produk → Session → RFID → Label</p><div className="my-5 h-px bg-slate-700"/><p className="text-sm leading-6 text-slate-300">Ikuti setiap langkah secara berurutan. Server menyimpan status terbaru agar pekerjaan dapat dilanjutkan dengan aman.</p></div></section><section className="mx-auto grid max-w-6xl gap-4 pb-20 md:grid-cols-3">{features.map(([Icon, title, text]) => <article key={title} className="ui-card"><Icon className="text-teal-300"/><h2 className="mt-4 font-bold">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-400">{text}</p></article>)}</section></main>;
}
