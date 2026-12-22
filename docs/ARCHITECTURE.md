# Arsitektur KOMAR

## Layanan

| Layanan | Teknologi | Tanggung jawab | Port host lokal |
| --- | --- | --- | --- |
| `mysql` | MySQL 8 | Data persisten | Tidak diekspos |
| `migrate` | Node.js/Sequelize | Menyiapkan schema sebelum API hidup | Tidak ada |
| `api` | Express.js | Aturan bisnis, database, OpenAPI | 3000 |
| `web` | Next.js | Dashboard, BFF `/bff/*` (cookie HttpOnly), guard halaman | 3001 |

Pada development, Docker mem-publish API ke `127.0.0.1:3000` dan web ke
`127.0.0.1:3001`. Client di luar host tidak dapat memakai hostname Docker
`api`; gunakan alamat LAN atau Cloudflare Tunnel.

## Alur request web

```text
Browser (cookie HttpOnly) -> Next.js /bff/* -> (Bearer JWT internal) -> http://api:3000/api/* -> MySQL
Browser (mobile app)      -> /api/* langsung (Bearer JWT) -> api:3000
```

`api` adalah hostname jaringan Docker internal. Browser web tidak pernah memegang
token: Next.js BFF (`/bff`) menyimpan access token dan refresh token di cookie
`HttpOnly`, `Secure`, `SameSite=Lax` (`__Host-komar_at` dan `__Secure-komar_rt`
saat production; nama tanpa prefix saat development HTTP), lalu memanggil API
internal dengan header `Authorization: Bearer`. Jika access token kedaluwarsa,
BFF melakukan refresh single-flight, merotasi token, dan mengulang request satu
kali.

`apps/web/proxy.ts` (pengganti middleware Next.js 16) memverifikasi access token
dengan `jose` untuk mengarahkan halaman: `admin` hanya ke `/app/admin/*`,
`supervisor` hanya ke `/app/supervisor/*`, keduanya boleh ke `/app/akun`, dan
`site_employee` ditolak di web. Otorisasi sebenarnya tetap ditegakkan API pada
setiap request.

Akun memakai `username` + `password` (Argon2id). Access token JWT HS256 berlaku
15 menit, refresh token 7 hari dengan rotasi dan deteksi reuse (hash SHA-256
disimpan di `refresh_tokens`). Perubahan password menaikkan `token_version` dan
mencabut semua sesi. CORS tetap dikonfigurasi pada API untuk aplikasi mobile dan
tooling lokal.

## Peran dan batas akses

| Peran | Akses |
| --- | --- |
| `admin` | Area web `/app/admin/*` dan API katalog produk, session PO, label, master rak, RFID tulis, terminal outbound/trash, history RFID (baca). Tidak boleh membuka area/API supervisor. |
| `supervisor` | Area web `/app/supervisor/*` read-only + resolve task, monitoring `/api/supervisor/*`, detail stocktake baca, history RFID baca. Tidak boleh mengubah katalog, PO, rak, atau RFID. |
| `site_employee` | Hanya API mobile (`/api/mobile/*` operasional, `/api/auth/me/*`). Ditolak di dashboard web (`403 WEB_ROLE_NOT_ALLOWED`). |

Akun dibuat developer lewat CLI di `apps/api/scripts/authCli.js`. Tidak ada
registrasi mandiri atau UI manajemen user.

## Alur realtime RFID

```text
RFID reader USB Serial -> Orange Pi gateway -> WebSocket API /ws -> MySQL
                                               |
                                               +-> WebSocket dashboard
```

Orange Pi tidak menulis ke database. Backend membuat `rfid_scan_sessions`,
memproses `rfid.detected` secara idempotent melalui `event_id`, lalu memakai
transaksi assignment RFID yang sama dengan scan manual. Detail protokol hardware
berada di `docs/hardware/orangepi-rfid-websocket.md`.

Untuk outbound/trash, session memakai `scan_type=terminal_movement` dan
`movement_type` yang sesuai. Event reader hanya menghasilkan kandidat preview;
perubahan inventory baru terjadi setelah `POST /api/mobile/placements/outbound`
atau `POST /api/mobile/placements/trash` dikonfirmasi.

## Alur placement Site Employee

```text
Handheld React Native
  -> scan UID RFID
  -> POST /api/mobile/placements/preview
  -> semua item eligible
  -> GET /api/mobile/racks
  -> pilih rak active
  -> POST /api/mobile/placements
  -> transaction update pack plan + inventory movement
```

Preview hanya membaca data dan tidak mengubah inventory. Final placement
mengunci serta memvalidasi RFID dan pack plan di dalam satu transaksi, mengubah
`placement_status` dari `unplaced` menjadi `placed`, menyimpan `current_rack_id`,
dan membuat satu `inventory_movements` untuk setiap RFID. `client_request_id`
menjadi kunci idempotensi untuk retry timeout; request yang sama dapat
mengembalikan `reused: true` tanpa membuat movement baru.

RFID yang belum terdaftar, belum memiliki pack plan, sudah ditempatkan, atau
pack plan-nya dibatalkan tidak eligible. Mobile wajib menjalankan preview saat
user menekan **Validasi RFID** dan tidak boleh membuka pilihan rak atau submit
sebelum seluruh item eligible. Backend tetap melakukan validasi ulang pada
final placement.

Lifecycle setelah placement:

```text
placed -> relocation -> placed di rak baru
placed -> outbound/trash -> RFID available -> assignment ke pack baru
```

Placement ulang terhadap RFID `placed` ditolak. Relocation harus memakai
endpoint khusus dan rak tujuan berbeda. Outbound/trash menghapus lokasi aktif,
menyimpan movement history, lalu membuka RFID untuk reuse; UID tidak dibuat
sebagai record baru.

Web outbound/trash menggunakan reader yang sama dengan PO melalui
`POST /api/mobile/placements/terminal-scan-sessions`, WebSocket `/ws`, endpoint
preview, kemudian endpoint submit. Konfigurasi URL publik reader dan browser
berada pada `RFID_WS_PUBLIC_URL` dan `NEXT_PUBLIC_RFID_WS_URL`; token gateway
tidak pernah dipublikasikan ke browser.

## Akses development melalui Cloudflare

Quick Tunnel dijalankan di host Windows yang menjalankan Docker, bukan sebagai
hostname yang dipakai antar-container:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Hasil URL `https://<api-tunnel>.trycloudflare.com` digunakan oleh mobile sebagai
`API_BASE_URL`. Orange Pi menggunakan endpoint WebSocket API yang sama dengan
skema secure:

```text
wss://<api-tunnel>.trycloudflare.com/ws
```

Jika dashboard web juga perlu diakses dari luar host, buat tunnel terpisah ke
port `3001`. URL FE tidak boleh digunakan untuk WebSocket hardware. Quick Tunnel
bersifat sementara, URL dapat berubah, dan tidak memiliki uptime guarantee; jaga
`COOKIE_SECURE`/CORS sesuai origin tunnel. Hanya untuk development/testing,
bukan production.

## Startup Docker

1. MySQL harus lulus healthcheck.
2. Job `migrate` membuat atau menyesuaikan schema awal dan harus selesai sukses.
3. API dimulai dan lulus `/health`.
4. Web dimulai dan lulus `/health`.

## Keamanan dan batas saat ini

Implementasi aktif saat ini berfokus pada katalog produk, session PO, assignment RFID,
label, scan realtime, master rack, placement, relocation, outbound, trash, dan reuse
RFID melalui lifecycle pack plan. Schema aktif
terdiri dari tabel-tabel pada ERD current scope ditambah tabel autentikasi
(`users`, `refresh_tokens`, `auth_audit_logs`). Multi-site, mobile warehouse,
receiving, opname, serta audit trail lengkap masih merupakan target fase
berikutnya; fitur tersebut tidak boleh dianggap tersedia hanya karena tercantum
pada PRD.

Semua endpoint REST kecuali `/health`, `/api/auth/login`, `/api/auth/refresh`,
dan `/api/auth/logout` mewajibkan `Authorization: Bearer <access_token>`.
`requireAuth` memverifikasi JWT dan mengecek status user + `token_version` di
database setiap request; `requireRole` menolak role yang tidak sesuai dengan
`403 FORBIDDEN`. `RFID_GATEWAY_TOKEN` hanya mengamankan handshake WebSocket
gateway Orange Pi; token tersebut bukan autentikasi REST dan tidak boleh dikirim
ke mobile. Login dan refresh memiliki rate limit per IP/username.

## Sumber kebenaran

- Kontrak endpoint: `apps/api/docs/openapi.yaml`.
- Panduan integrasi: `docs/api/`.
- Konfigurasi stack: root `compose.yml` dan `.env.example`.
- Konfigurasi lokal rahasia: root `.env` (tidak pernah di-commit).
