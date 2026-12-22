# KOMAR Web

Dashboard Next.js untuk katalog, Session PO, assignment RFID, dan label. Jalankan seluruh aplikasi melalui [README root](../../README.md).

## Menjalankan lokal

```bash
pnpm install
pnpm dev
```

Dashboard berjalan pada `http://localhost:3001`. Browser hanya memanggil BFF same-origin `/bff/*`; BFF Next.js menyimpan token di cookie `HttpOnly` lalu meneruskan request ke API internal dengan Bearer token. Untuk menjalankan Next.js di luar Docker dengan API pada host yang berbeda, atur `INTERNAL_API_BASE_URL` (default `http://localhost:3000`) dan pastikan `JWT_ACCESS_SECRET`, `JWT_ISSUER`, dan `JWT_AUDIENCE` sama dengan API. Jangan memakai hostname jaringan Docker di variabel `NEXT_PUBLIC_*`.

Login web memakai username + password yang dibuat lewat CLI di repo API (`npm run auth:create-user`). Role web hanya `admin` (area `/app/admin/*`) dan `supervisor` (area `/app/supervisor/*`). Pengguna dapat mengganti username/password di `/app/akun`.

## Fitur

- Login/logout cookie HttpOnly, guard halaman per role, dan halaman **Akun saya**.
- CRUD katalog produk.
- Daftar, pembuatan, metadata, pembatalan, dan penyelesaian manual Session PO.
- Tambah, ubah, dan hapus item sebelum label tercetak atau RFID dipasangkan.
- Cetak semua label satu session dalam satu batch sebelum scan RFID.
- Buffer, deduplikasi, penyimpanan, progres, dan pelepasan scan RFID (label-first).
- Preview label generik PDF/ZPL, browser print, konfirmasi hasil cetak, dan cetak ulang per paket.

## Pemeriksaan

```bash
pnpm lint
pnpm test
pnpm build
```
