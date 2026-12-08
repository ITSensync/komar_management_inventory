# KOMAR Inventory Management

Monorepo untuk dashboard web, API RFID, database MySQL, dan dokumentasi operasional KOMAR.

## Struktur

```text
apps/
  api/                 Express.js + Sequelize + MySQL
  web/                 Next.js dashboard
docs/
  api/                 Kontrak dan panduan integrasi
  hardware/             Kontrak integrasi hardware eksternal
  database/            ERD
  ARCHITECTURE.md       Batas layanan dan alur request
  PRD_KOMAR_Inventory_Management.md
compose.yml            Stack lokal: MySQL, migrate, API, web
```

## Menjalankan seluruh stack

Prasyarat: Docker Compose v2 dan Docker Engine. Node.js 22+ serta pnpm diperlukan hanya untuk menjalankan aplikasi tanpa Docker.

```bash
cp .env.example .env
# Ganti DB_PASSWORD dan MYSQL_ROOT_PASSWORD sebelum menjalankan pada lingkungan bersama.
docker compose up --build -d
docker compose ps
```

- Dashboard: http://localhost:3001
- API: http://localhost:3000
- Swagger/OpenAPI: http://localhost:3000/docs
- Health API: http://localhost:3000/health
- Health web: http://localhost:3001/health

Browser selalu mengakses API melalui `http://localhost:3001/api/...`. Next.js meneruskan request tersebut ke service API internal; nama Docker `api` tidak pernah dikirim ke browser.

### Akses development melalui Cloudflare Quick Tunnel

Jika handheld atau perangkat hardware berada di luar jaringan lokal, jalankan
tunnel API pada host Docker:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Gunakan URL `https://<api-tunnel>.trycloudflare.com` untuk mobile. Orange Pi
harus menggunakan `wss://<api-tunnel>.trycloudflare.com/ws`. Quick Tunnel hanya
untuk development/testing: URL berubah, tidak memiliki uptime guarantee, dan
REST API saat ini belum memakai login/JWT. Lihat [arsitektur](docs/ARCHITECTURE.md),
[kontrak mobile](docs/mobile/site-employee-placement-integration.md), dan
[kontrak Orange Pi](docs/hardware/orangepi-rfid-websocket.md).

Untuk menghentikan stack tanpa menghapus data:

```bash
docker compose down
```

Reset data lokal secara sengaja:

```bash
docker compose down -v
```

## Perintah pengembangan

```bash
npm run dev:api
npm run dev:web
npm run test:api
npm run test:web
npm run lint:web
npm run build:web
npm run check:api
npm run docker:config
```

API menggunakan `npm` dan web menggunakan `pnpm`; masing-masing lockfile dipertahankan agar perubahan dependency tidak bercampur. Versi Node yang diuji tercatat pada `.nvmrc` (22).

## Dokumentasi

Implementasi aktif saat ini berfokus pada alur Admin dan placement awal Site Employee:

```text
Produk → Session PO → Cetak semua label → Scan RFID per item → Complete session
→ Scan mobile → Pilih rak → Placement → Opname / outbound / trash
```

Placement, relocation, opname, outbound, dan trash hanya menerima RFID yang
sudah melewati gate Admin (label tercetak, RFID terpasang, item `printed`, dan
session `completed`). Autentikasi dan multi-site masih berada pada roadmap.
Mobile React Native berada di repo terpisah dan menggunakan API repo ini.

- [Arsitektur dan batas layanan](docs/ARCHITECTURE.md)
- [PRD](docs/PRD_KOMAR_Inventory_Management.md)
- [Kontrak frontend PO/RFID](docs/api/frontend-po-rfid-guide.md)
- [Panduan backend repack](docs/api/backend-po-repack-guide.md)
- [Kontrak mobile site employee](docs/mobile/site-employee-placement-integration.md)
- [OpenAPI](apps/api/docs/openapi.yaml) — sumber kebenaran endpoint yang juga disajikan oleh Swagger.
- [ERD](docs/database/ERD_KOMAR_Inventory_Management.md)
- [Integrasi Orange Pi RFID USB Serial](docs/hardware/orangepi-rfid-websocket.md)
- [Panduan hardware team](docs/hardware/hardware-team-integration-guide.md)
- [Flow hardware outbound/trash](docs/hardware/outbound-trash-hardware-integration.md)
- [Panduan API outbound/trash](docs/api/outbound-trash-api-guide.md)

## Deploy production

Domain produksi: `https://rfid-inventory.getsensync.com` dengan Apache + certbot
di host VPS dan MySQL di container Docker yang sama.

```bash
cp deploy/.env.production.example .env
# isi password, token gateway, dan konfigurasi domain
docker compose up -d --build
```

Panduan lengkap (DNS, vhost Apache, HTTPS, mobile, Orange Pi, backup):
[Deploy VPS + Apache](docs/deployment/vps-apache.md).

Konfigurasi produksi yang penting:

- `API_BIND=127.0.0.1` dan `WEB_BIND=127.0.0.1`; akses publik lewat Apache.
- Development memakai `API_BIND=0.0.0.0` agar handheld di LAN bisa mengakses API.
- `CORS_ORIGINS=https://rfid-inventory.getsensync.com`.
- `NEXT_PUBLIC_RFID_WS_URL=wss://rfid-inventory.getsensync.com/ws` (build-time).
- `RFID_GATEWAY_TOKEN` kuat dan sama dengan gateway Orange Pi.
- Jangan pernah `docker compose down -v` di production.

## Git

Repository ini mempertahankan riwayat backend lama. Remote `legacy-backend` hanya merupakan referensi historis dan **bukan** target push monorepo. Tambahkan remote monorepo baru sebelum melakukan push pertama.
