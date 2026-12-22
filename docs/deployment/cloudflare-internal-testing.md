# Testing Internal via Cloudflare Tunnel

Panduan ini untuk membuka stack KOMAR di laptop/server lokal agar tim internal
bisa menguji dashboard web, aplikasi mobile, dan WebSocket Orange Pi tanpa
membuka port router.

> Jika stack testing sudah berjalan di VPS dengan domain publik, tim cukup
> mengakses domain tersebut dan tunnel tidak diperlukan.

## Arsitektur Quick Tunnel

Web dashboard dan API berjalan di port berbeda, jadi gunakan dua tunnel:

```text
Internet
  ├── https://<web>.trycloudflare.com  -> cloudflared -> http://127.0.0.1:3001 (web/BFF)
  └── https://<api>.trycloudflare.com  -> cloudflared -> http://127.0.0.1:3000 (API + WS /ws)
```

- Tim web hanya diberi URL web. Browser memanggil BFF same-origin `/bff/*`,
  lalu server Next.js memanggil API internal.
- Mobile dan Orange Pi memakai URL API.
- Realtime dashboard memakai URL WebSocket API, jadi `NEXT_PUBLIC_RFID_WS_URL`
  harus diisi URL tunnel API **sebelum web di-build**.

## Prasyarat

- `cloudflared` terpasang di host (`cloudflared --version`).
- Stack berjalan dan schema/auth sudah siap:

```powershell
docker compose up -d --build
docker compose ps
```

- Akun testing sudah dibuat developer:

```powershell
npm run auth:create-user -- --username admin_gudang --role admin --name "Admin Gudang"
npm run auth:create-user -- --username supervisor_gudang --role supervisor --name "Supervisor Gudang"
npm run auth:create-user -- --username petugas_gudang --role site_employee --name "Petugas Gudang"
```

## 1. Tunnel API (mulai lebih dulu)

Buka terminal dan biarkan tetap berjalan:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Catat URL yang muncul, misalnya `https://<api>.trycloudflare.com`.

## 2. Update `.env` root

```env
API_PUBLIC_URL=https://<api>.trycloudflare.com
RFID_WS_PUBLIC_URL=wss://<api>.trycloudflare.com/ws
NEXT_PUBLIC_RFID_WS_URL=wss://<api>.trycloudflare.com/ws
```

`NEXT_PUBLIC_RFID_WS_URL` bersifat build-time. Setelah mengubahnya, build ulang
web:

```powershell
docker compose up -d --build
docker compose ps
```

Untuk testing internal HTTP/HTTPS campuran, `COOKIE_SECURE=false` masih dapat
dipakai (cookie tetap `HttpOnly` dan `SameSite=Lax`). Di production wajib
`COOKIE_SECURE=true`. Perubahan `COOKIE_SECURE` cukup recreate container web:

```powershell
docker compose up -d web
```

## 3. Tunnel web

Buka terminal kedua:

```powershell
cloudflared tunnel --url http://127.0.0.1:3001
```

Catat URL web, misalnya `https://<web>.trycloudflare.com`. Bagikan link login:

```text
https://<web>.trycloudflare.com/login
```

Jangan berikan URL API ke tim web kecuali memang diperlukan.

## 4. Konfigurasi mobile

Di repo mobile React Native, arahkan API ke tunnel API lalu rebuild aplikasi:

```env
API_BASE_URL=https://<api>.trycloudflare.com
```

Alur login, penyimpanan token di Keychain/Keystore, refresh single-flight, dan
error code ada di [auth-integration.md](../../docs/mobile/auth-integration.md).

## 5. Konfigurasi Orange Pi

```env
API_WS_URL=wss://<api>.trycloudflare.com/ws
RFID_GATEWAY_TOKEN=<sama dengan .env server>
RFID_READER_CODE=orangepi-reader-01
```

Pastikan `RFID_READER_CODE` terdaftar di `RFID_READER_CODES` pada `.env` server.

## Daftar uji internal

- [ ] Web: login admin masuk `/app/admin/*`; menu supervisor tidak muncul.
- [ ] Web: login supervisor masuk `/app/supervisor/*`; tidak bisa membuka `/app/admin/*`.
- [ ] Web: login `site_employee` ditolak (`WEB_ROLE_NOT_ALLOWED`).
- [ ] Web: cookie `komar_at` dan `komar_rt` ber-flag `HttpOnly` + `SameSite=Lax`.
- [ ] Web: **Akun saya** dapat mengganti username/password; setelah ganti password semua sesi lama keluar.
- [ ] Mobile: login `site_employee`, refresh token tersimpan aman, daftar rak dan placement berhasil.
- [ ] Mobile: token `site_employee` ditolak `403` di endpoint admin/supervisor.
- [ ] Realtime: scan Orange Pi tampil di dashboard web (memerlukan `NEXT_PUBLIC_RFID_WS_URL` benar dan web sudah di-build ulang).
- [ ] Setelah selesai: nonaktifkan akun testing bila perlu.

## Menghentikan

- Tekan `Ctrl+C` di kedua terminal `cloudflared`; URL langsung tidak berlaku.
- Hentikan stack tanpa menghapus data:

```powershell
docker compose down
```

Jangan memakai `docker compose down -v` kecuali memang ingin menghapus volume
database.

## Catatan keamanan

- URL Quick Tunnel dapat diakses siapa pun yang mengetahui link. Login JWT tetap
  wajib, tetapi bagikan link hanya di channel internal.
- Tunnel API mengekspos `/docs` (Swagger) ke internet. Untuk testing singkat
  dapat diterima; jangan dipakai sebagai konfigurasi production.
- Gunakan akun terpisah per penguji dan database testing, bukan data production.
- URL Quick Tunnel berubah setiap proses `cloudflared` dijalankan ulang, sehingga
  `.env` dan build web perlu diperbarui.
- Rate limit login dihitung per IP+username. Jika banyak penguji memakai satu
  akun dari IP Cloudflare yang sama, percobaan password salah dapat terkena
  `429 TOO_MANY_ATTEMPTS`.

## Opsi URL tetap: Named Tunnel

Jika testing berlangsung beberapa hari dan domain dikelola di Cloudflare, buat
named tunnel sekali:

```powershell
cloudflared tunnel login
cloudflared tunnel create komar-test
cloudflared tunnel route dns komar-test komar-test.getsensync.com
```

Buat `C:\Users\<user>\.cloudflared\config.yml`:

```yaml
tunnel: <UUID-TUNNEL>
credentials-file: C:/Users/<user>/.cloudflared/<UUID-TUNNEL>.json

ingress:
  - hostname: komar-test.getsensync.com
    path: ^/bff(/|$)
    service: http://localhost:3001
  - hostname: komar-test.getsensync.com
    path: ^/api(/|$)
    service: http://localhost:3000
  - hostname: komar-test.getsensync.com
    path: ^/ws(/|$)
    service: http://localhost:3000
  - hostname: komar-test.getsensync.com
    service: http://localhost:3001
  - service: http_status:404
```

Validasi dan jalankan:

```powershell
cloudflared tunnel ingress validate
cloudflared tunnel run komar-test
```

Dengan satu hostname:

```env
API_PUBLIC_URL=https://komar-test.getsensync.com
RFID_WS_PUBLIC_URL=wss://komar-test.getsensync.com/ws
# NEXT_PUBLIC_RFID_WS_URL boleh dikosongkan karena browser memakai origin yang sama.
COOKIE_SECURE=true
CORS_ORIGINS=https://komar-test.getsensync.com
```

Mobile cukup memakai `API_BASE_URL=https://komar-test.getsensync.com`.

Jika ingin membatasi halaman web dengan Cloudflare Access (email OTP), pasang
Access pada hostname web. Jangan pasang Access di path `/api/*` karena aplikasi
mobile tidak dapat melewati login browser; API tetap dilindungi JWT.
