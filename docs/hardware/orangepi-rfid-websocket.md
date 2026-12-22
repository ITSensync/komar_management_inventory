# Orange Pi RFID Gateway — WebSocket Contract

Dokumen ini menjelaskan koneksi gateway Orange Pi ke API KOMAR. Gateway membaca RFID melalui USB Serial/UHF reader dan meneruskan event ke backend. Gateway tidak menulis langsung ke MySQL.

## Peran koneksi

```text
RFID reader USB Serial
  -> Orange Pi gateway
  -> WebSocket API /ws
  -> rfid_scan_sessions dan rfid_scan_events
```

## URL WebSocket

### Local/LAN development

```text
ws://192.168.18.16:3000/ws
```

### Production

```text
wss://rfid-inventory.getsensync.com/ws
```

Gunakan `wss://` (bukan `ws://`) dan pastikan `RFID_GATEWAY_TOKEN` sama dengan
nilai di `.env` server. Reverse proxy Apache meneruskan `/ws` ke container API.

### Cloudflare Quick Tunnel

Jalankan tunnel API pada host Docker:

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Gunakan URL WebSocket secure dari URL tunnel tersebut:

```text
wss://<api-tunnel>.trycloudflare.com/ws
```

Jangan gunakan URL tunnel FE port `3001` untuk gateway. Jangan gunakan `/api/ws`; path WebSocket adalah `/ws`.

Quick Tunnel bersifat sementara. URL berubah ketika tunnel dibuat ulang, sehingga konfigurasi gateway harus diperbarui dan gateway harus direstart. Untuk production gunakan Named Tunnel/domain tetap dan HTTPS/WSS yang stabil.

## Environment backend

```env
RFID_GATEWAY_TOKEN=secret-gateway-token
RFID_READER_CODE=orangepi-reader-01
```

`RFID_GATEWAY_TOKEN` hanya untuk koneksi gateway. Token ini tidak boleh dimasukkan ke aplikasi mobile, log, atau repository.

## Handshake gateway

Gateway harus mengirim pesan `hello` sebagai pesan pertama:

```json
{
  "type": "hello",
  "role": "gateway",
  "token": "secret-gateway-token",
  "reader_code": "orangepi-reader-01"
}
```

Response sukses:

```json
{
  "type": "hello.accepted",
  "role": "gateway",
  "reader_code": "orangepi-reader-01"
}
```

Jika token atau reader code salah, backend mengirim `hello.rejected` lalu menutup koneksi.

## Status reader

Setelah handshake, gateway dapat mengirim:

```json
{
  "type": "reader.ready",
  "reader_code": "orangepi-reader-01"
}
```

atau:

```json
{
  "type": "reader.status",
  "reader_code": "orangepi-reader-01",
  "status": "ready"
}
```

Status yang didukung:

```text
connecting, ready, reading, stopped, error, offline
```

## Perintah dari backend

Saat Admin memulai RFID scan session, backend mengirim:

```json
{
  "type": "reader.start",
  "scan_session_id": "SCAN_SESSION_UUID",
  "item_id": "PO_SESSION_ITEM_UUID",
  "expires_at": "2026-11-19T10:30:00.000Z"
}
```

Gateway mulai membaca tag dan menggunakan `scan_session_id` tersebut pada setiap event.

Saat scan selesai, dibatalkan, atau expired, backend dapat mengirim:

```json
{
  "type": "reader.stop",
  "scan_session_id": "SCAN_SESSION_UUID"
}
```

## Event RFID dari gateway

Setiap UID yang terbaca dikirim sebagai event unik:

```json
{
  "type": "rfid.detected",
  "reader_code": "orangepi-reader-01",
  "scan_session_id": "SCAN_SESSION_UUID",
  "event_id": "READER-EVENT-UUID",
  "uid": "E2806894000040168D432183",
  "observed_at": "2026-11-19T10:30:01.000Z"
}
```

`event_id` wajib unik dan stabil untuk retry event yang sama. Backend menggunakan `event_id` untuk mencegah assignment RFID ganda.

## Acknowledgement backend

Pada session `po_assignment`, acknowledgement `stored` berarti UID berhasil
diproses untuk assignment PO. Pada session `terminal_movement`, `stored` hanya
berarti UID valid dan masuk daftar preview; submit inventory tetap dilakukan
oleh web/mobile melalui endpoint REST.

UID berhasil disimpan:

```json
{
  "type": "rfid.ack",
  "event_id": "READER-EVENT-UUID",
  "scan_session_id": "SCAN_SESSION_UUID",
  "reader_code": "orangepi-reader-01",
  "uid": "E2806894000040168D432183",
  "status": "stored",
  "processed_at": "2026-11-19T10:30:01.200Z",
  "remaining_rfid_count": 9
}
```

UID duplicate atau ditolak akan memiliki `status` `duplicate` atau `rejected`, beserta `code` dan `message` bila tersedia.

Gateway Orange Pi tetap hanya membaca UID dan mengirim `rfid.detected` seperti
biasa. Keputusan UID boleh digunakan atau tidak ditampilkan pada modal
**REALTIME RFID SCAN** di frontend. Backend menolak UID yang masih memiliki
assignment aktif, lifecycle `placed`/`relocation`, atau duplikat pada PO/session.
UID baru dapat dipakai setelah assignment dilepas, atau setelah lifecycle
sebelumnya selesai sebagai `outbound`/`trash`.

Pembacaan duplicate dari reader bukan error bisnis. Dashboard boleh menerima
ack `duplicate`, tetapi modal **REALTIME RFID SCAN** harus mengabaikannya tanpa
alert, tanpa riwayat baru, dan tanpa assignment tambahan. Alert frontend hanya
untuk UID yang berhasil dipasangkan atau UID yang benar-benar ditolak karena
lifecycle/status tidak valid.

## Arti HTTP 503 pada start scan

Endpoint berikut hanya dapat berhasil jika gateway sudah terhubung:

```text
POST /api/po-session-items/:itemId/rfid-scan-sessions
```

Response `503` berarti backend tidak menemukan gateway dengan `reader_code` yang diminta. Periksa:

1. Terminal `cloudflared` masih berjalan.
2. Gateway memakai URL API tunnel, bukan URL FE tunnel.
3. Gateway memakai `wss://` ketika melalui Cloudflare.
4. Path gateway adalah `/ws`.
5. `RFID_GATEWAY_TOKEN` sama dengan backend.
6. `reader_code` sama dengan `RFID_READER_CODE`.
7. Log API menampilkan `gateway.connected` dan tidak langsung `gateway.disconnected`.

## Reconnect

Gateway sebaiknya melakukan reconnect dengan backoff ketika koneksi putus. Setelah reconnect, gateway harus mengirim handshake `hello` lagi. Jika URL Quick Tunnel berubah, konfigurasi URL harus diperbarui sebelum reconnect.

## Batas keamanan

- Akses REST memakai JWT (Bearer) untuk mobile dan cookie HttpOnly lewat BFF Next.js untuk dashboard web; orchestration/authorization ada di `apps/api/middleware/auth.js`, `apps/api/services/authService.js`, dan `apps/web/lib/bff-server.ts`.
- Endpoint mobile memakai Bearer JWT role `site_employee`; `RFID_GATEWAY_TOKEN` tetap khusus WebSocket gateway.
- Gateway WebSocket memakai token bersama dan WSS saat melewati internet.
- Jangan menganggap Quick Tunnel sebagai kontrol akses production.
- Jangan mencatat token di log atau mengirim token ke mobile.

## Reader untuk outbound dan trash

Outbound dan trash memakai reader Orange Pi yang sama seperti session PO. Backend
membuat `scan_type=terminal_movement` dan mengirim `movement_type` (`outbound`
atau `trash`) pada perintah `reader.start`.

```json
{
  "type": "reader.start",
  "scan_session_id": "SCAN_SESSION_UUID",
  "scan_type": "terminal_movement",
  "movement_type": "outbound",
  "expires_at": "2026-11-26T10:30:00.000Z"
}
```

Gateway tidak perlu membuat perbedaan perilaku di antara outbound dan trash:
keduanya tetap hanya membaca UID dan mengirim `rfid.detected`. UID yang terbaca
langsung ditampilkan di web bersama detail produk jika backend mengenalinya.
Pembacaan tersebut belum mengubah lokasi, status paket, stok, atau status RFID.
Web memanggil endpoint preview dan hanya setelah operator mengonfirmasi submit
backend membuat movement secara atomik.

## Konfigurasi hardware team

Gunakan konfigurasi berikut pada Orange Pi, tanpa menyimpan konfigurasi ini di
repository publik:

```json
{
  "api_ws_url": "wss://api.example.com/ws",
  "reader_code": "orangepi-reader-02",
  "gateway_token": "SECRET_FROM_BACKEND",
  "reconnect": {
    "enabled": true,
    "initial_delay_ms": 1000,
    "max_delay_ms": 30000
  }
}
```

Local LAN menggunakan `ws://<api-host>:3000/ws`. Jangan menggunakan port web
`3001` atau path `/api/ws`. Token gateway hanya untuk handshake WebSocket dan
tidak boleh dikirim ke browser.

Checklist integrasi:

1. Kirim `hello` sebagai pesan pertama setelah koneksi.
2. Tunggu `hello.accepted` sebelum mengirim status reader.
3. Gunakan `scan_session_id` dari perintah `reader.start` pada setiap event.
4. Gunakan `event_id` yang unik dan stabil saat retry event yang sama.
5. Anggap event berhasil hanya setelah menerima `rfid.ack`.
6. Reconnect dengan backoff dan kirim handshake ulang setelah koneksi pulih.
