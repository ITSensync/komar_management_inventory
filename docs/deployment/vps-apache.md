# Deploy Production — VPS + Apache + certbot

Panduan ini menjelaskan deploy stack KOMAR ke VPS dengan domain
`rfid-inventory.getsensync.com`, memakai Apache dan certbot yang sudah terpasang
di host, serta MySQL di container Docker yang sama.

## Arsitektur

```text
Internet
   │ HTTPS 443
   ▼
Apache + certbot (host VPS)
   ├── /            → 127.0.0.1:3001  (web / Next.js)
   ├── /bff/*       → 127.0.0.1:3001  (BFF web: cookie HttpOnly → API)
   ├── /api/*       → 127.0.0.1:3000  (api / Express, JWT Bearer untuk mobile)
   ├── /ws          → 127.0.0.1:3000  (WebSocket gateway + realtime)
   └── /health      → 127.0.0.1:3000  (health check API)

Docker network internal:
   mysql ← migrate ← api ← web
```

- MySQL **tidak** diekspos ke publik.
- Container `api` dan `web` hanya bind ke `127.0.0.1`.
- Swagger `/docs` sengaja tidak di-route publik.

## 1. DNS

Buat A record:

```text
rfid-inventory.getsensync.com → <IP publik VPS>
```

Jika memakai Cloudflare proxy (orange cloud), set SSL/TLS mode **Full (strict)**
dan gunakan Cloudflare Origin Certificate atau pastikan certbot bisa
menyelesaikan HTTP-01 (paling mudah: DNS-only saat penerbitan sertifikat).

## 2. Persiapan VPS

- Ubuntu 22.04/24.04, Docker Engine + Docker Compose v2.
- RAM minimal 2 GB (build Next.js bisa OOM di 1 GB; tambahkan swap 2 GB bila perlu).
- Firewall: buka 22, 80, 443. Tutup 3000, 3001, 3307 dari publik.
- Apache + certbot sudah terpasang.

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
```

## 3. Ambil kode dan konfigurasi

```bash
sudo mkdir -p /opt/komar
sudo chown "$USER":"$USER" /opt/komar
git clone https://github.com/ITSensync/komar_management_inventory.git /opt/komar
cd /opt/komar

cp deploy/.env.production.example .env
nano .env
```

Isi minimal:

- `API_BIND=127.0.0.1` dan `WEB_BIND=127.0.0.1` (default aman di production).
- `DB_PASSWORD` dan `MYSQL_ROOT_PASSWORD` dengan password kuat.
- `RFID_GATEWAY_TOKEN` dengan token acak panjang.
- `JWT_ACCESS_SECRET` dan `JWT_REFRESH_SECRET` dengan dua nilai acak berbeda, masing-masing minimal 32 karakter. Buat dengan:
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- `COOKIE_SECURE=true` (wajib untuk HTTPS production; `false` hanya untuk development `http://localhost`).
- `JWT_ACCESS_TTL=15m`, `JWT_REFRESH_TTL=7d`, `REFRESH_ROTATE_GRACE_SECONDS=30`, `TRUST_PROXY=1` (default aman).
- `CORS_ORIGINS=https://rfid-inventory.getsensync.com`.
- `NEXT_PUBLIC_RFID_WS_URL=wss://rfid-inventory.getsensync.com/ws`.

`NEXT_PUBLIC_*` adalah build-time. Setelah mengubahnya, rebuild web:

```bash
docker compose build web
```

## 4. Jalankan stack

```bash
cd /opt/komar
docker compose up -d --build
docker compose ps
docker compose logs -f migrate api web
```

Cek dari host:

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3001/health
```

Buat akun awal melalui CLI (password diminta interaktif):

```bash
docker compose exec api npm run auth:create-user -- --username admin_gudang --role admin --name "Admin Gudang"
docker compose exec api npm run auth:create-user -- --username supervisor_gudang --role supervisor --name "Supervisor Gudang"
docker compose exec api npm run auth:create-user -- --username petugas_gudang --role site_employee --name "Petugas Gudang"
docker compose exec api npm run auth:list-users
```

Perintah lain: `auth:reset-password -- --username <user>` dan
`auth:set-status -- --username <user> --status inactive`. Akun hanya dibuat
lewat CLI developer; tidak ada halaman registrasi atau manajemen user di web.

Jangan gunakan `docker compose down -v` di production karena menghapus volume
database.

## 5. Apache

Aktifkan modul:

```bash
sudo a2enmod proxy proxy_http proxy_wstunnel ssl headers rewrite
sudo systemctl reload apache2
```

Terbitkan sertifikat (vhost belum perlu ada):

```bash
sudo certbot certonly --apache -d rfid-inventory.getsensync.com
```

Pasang vhost referensi:

```bash
sudo cp deploy/apache/rfid-inventory.getsensync.com.conf \
  /etc/apache2/sites-available/rfid-inventory.getsensync.com.conf
sudo a2ensite rfid-inventory.getsensync.com
sudo apachectl configtest
sudo systemctl reload apache2
```

Cek HTTPS:

```bash
curl https://rfid-inventory.getsensync.com/health
curl https://rfid-inventory.getsensync.com/login
# Tanpa token harus 401 (membuktikan auth aktif):
curl -i "https://rfid-inventory.getsensync.com/api/mobile/racks?status=active"
```

Cek login mobile (token tidak disimpan ke shell history production; contoh):

```bash
curl -s -X POST https://rfid-inventory.getsensync.com/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"petugas_gudang","password":"<password>"}'
```

Cek halaman admin/supervisor di browser: login lewat `/login`, pastikan cookie `__Host-komar_at` dan `__Secure-komar_rt` ber-flag `HttpOnly; Secure; SameSite=Lax`. Akun `site_employee` harus ditolak di web (`403 WEB_ROLE_NOT_ALLOWED`).

Cek WebSocket:

```bash
npx wscat -c wss://rfid-inventory.getsensync.com/ws
```

## 6. Mobile

Di repo mobile (`C:\OPTIMA-MOBILE-APP`), buat `.env.production`:

```env
API_BASE_URL=https://rfid-inventory.getsensync.com
```

Build release:

```powershell
.\scripts\build-apk-release.ps1
```

Kontrak auth mobile lengkap (login, refresh single-flight, penyimpanan token
Keychain/Keystore, error code) ada di `docs/mobile/auth-integration.md`.

Catatan: release APK saat ini ditandatangani debug keystore. Untuk distribusi
produksi, buat keystore resmi dan ubah `signingConfigs.release` di
`android/app/build.gradle`, lalu naikkan `versionCode` setiap rilis.

## 7. Orange Pi

```env
API_WS_URL=wss://rfid-inventory.getsensync.com/ws
RFID_GATEWAY_TOKEN=<sama dengan .env server>
RFID_READER_CODE=orangepi-reader-01
```

Pastikan `reader_code` termasuk dalam `RFID_READER_CODES`.

## 8. Backup database

Contoh backup harian:

```bash
mkdir -p /opt/backup
docker compose exec -T mysql sh -c \
  'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers "$MYSQL_DATABASE"' \
  | gzip > /opt/backup/komar-$(date +%F).sql.gz
```

Simpan 7–14 hari dan uji restore:

```bash
gunzip -c /opt/backup/komar-2026-12-08.sql.gz | \
docker compose exec -T mysql sh -c \
  'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
```

## 9. Verifikasi

- [ ] `https://rfid-inventory.getsensync.com` membuka halaman login (belum bisa akses dashboard tanpa login).
- [ ] `/health` mengembalikan `{"status":"OK"}`.
- [ ] `/api/mobile/racks?status=active` tanpa token mengembalikan `401`, dengan Bearer `site_employee` mengembalikan JSON.
- [ ] Admin tidak bisa membuka `/app/supervisor/*` dan mendapat `403` di `/api/supervisor/*`; supervisor tidak bisa membuka `/app/admin/*`.
- [ ] `wss://rfid-inventory.getsensync.com/ws` bisa connect.
- [ ] Realtime scan dashboard menampilkan UID setelah login.
- [ ] Mobile login, refresh token, preview, dan submit placement berhasil.
- [ ] Orange Pi connect dan scan masuk.
- [ ] Port 3000/3001/3307 tidak dapat diakses dari internet.
- [ ] `certbot renew --dry-run` sukses.
- [ ] Backup database berjalan.

## 10. Troubleshooting singkat

| Gejala | Cek |
|---|---|
| `502 Bad Gateway` | `docker compose ps`; pastikan api/web healthy dan bind ke 127.0.0.1. |
| Web terbuka tapi API 404 | `ProxyPass /bff` (ke :3001) dan `ProxyPass /api` (ke :3000) ada di vhost 443; `apachectl configtest`. |
| Login web selalu kembali ke `/login` | `JWT_ACCESS_SECRET` di container `api` dan `web` harus sama; `COOKIE_SECURE=true` hanya untuk HTTPS; cek jam server. |
| API mengembalikan 401 untuk semua request | Kirim `Authorization: Bearer <access_token>`; ambil token dari `/api/auth/login` atau refresh ke `/api/auth/refresh`. |
| Rate limit login selalu kena (semua user terbaca IP sama) | `TRUST_PROXY=1` dan Apache mengirim `X-Forwarded-For`; jangan set `TRUST_PROXY` lebih besar dari jumlah proxy. |
| Realtime tidak connect | `mod_proxy_wstunnel` aktif; `NEXT_PUBLIC_RFID_WS_URL` ter-bake saat build; cek `ProxyPass /ws`. |
| WS putus saat idle | Naikkan `ProxyTimeout` (sudah 3600 di vhost referensi). |
| Mobile gagal connect | `API_BASE_URL` harus `https://` tanpa port dan tanpa trailing slash; pastikan mobile sudah mengirim Bearer token. |
| Sertifikat gagal | DNS sudah mengarah ke VPS; port 80 terbuka; Cloudflare proxy dimatikan sementara. |
| Build web OOM | Tambah swap atau build di mesin lain/CI lalu push image. |
