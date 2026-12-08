# Troubleshooting Koneksi RFID Gateway

Dokumen ini digunakan untuk membaca log koneksi Orange Pi/RFID gateway pada
service API. Token tidak pernah ditulis ke log.

## Melihat log

Windows PowerShell:

```powershell
docker compose logs -f api | Select-String "websocket|gateway|reader|rfid"
```

Linux/macOS:

```bash
docker compose logs -f api | grep -E "websocket|gateway|reader|rfid"
```

Untuk melihat log terakhir tanpa mode follow:

```bash
docker compose logs --tail=200 api
```

## Urutan log koneksi yang normal

Saat Orange Pi berhasil terhubung, urutan umumnya seperti berikut:

```text
websocket.connected
websocket.hello_received
gateway.connected
gateway.reader.status
```

Contoh maknanya:

```text
websocket.connected
```

Jaringan dan URL `/ws` berhasil dicapai. Server menunggu pesan `hello`.

```text
websocket.hello_received
```

Server menerima pesan awal. Log ini hanya menampilkan `token_present`, bukan
nilai token.

```text
gateway.connected
```

Handshake berhasil. `reader_code` sudah diterima dan gateway dapat digunakan.

```text
gateway.command_sent command=reader.start
```

Web sudah membuat sesi scan dan backend mengirim perintah mulai ke Orange Pi.

```text
rfid.event_received
```

Orange Pi mengirim UID RFID dengan format yang benar.

## Error dan tindakan perbaikan

| Event log | Arti | Tindakan |
|---|---|---|
| `websocket.connected` lalu `websocket.hello_timeout` | Hardware connect tetapi tidak mengirim handshake dalam 10 detik | Kirim `hello` sebagai pesan pertama setelah koneksi terbuka |
| `websocket.hello_required` | Pesan pertama bukan `hello` | Jangan kirim status atau UID sebelum handshake |
| `websocket.invalid_json` | Frame WebSocket bukan JSON valid | Gunakan `json.dumps(payload)` atau `JSON.stringify(payload)`; jangan gunakan `str(dict)` dan jangan kirim UID mentah |
| `websocket.invalid_message_shape` | JSON valid tetapi bukan object | Kirim object JSON, bukan string, angka, `null`, atau array |
| `gateway.connection_rejected` + `INVALID_TOKEN` | Token hardware berbeda dari backend | Samakan token dengan `RFID_GATEWAY_TOKEN`, lalu restart gateway |
| `gateway.connection_rejected` + `UNKNOWN_READER` | `reader_code` tidak diizinkan | Gunakan `orangepi-reader-02` untuk Outbound/Trash dan pastikan ada di `RFID_READER_CODES` |
| `gateway.connection_rejected` + `READER_CODE_REQUIRED` | `reader_code` tidak dikirim | Tambahkan `reader_code` ke pesan `hello` |
| `gateway.reader_code_mismatch` | Reader code pada status berbeda dengan handshake | Gunakan reader code yang sama pada semua pesan |
| `gateway.status_rejected` | Status reader tidak dikenal | Gunakan `connecting`, `ready`, `reading`, `stopped`, `error`, atau `offline` |
| `gateway.command_not_sent` | Backend tidak menemukan gateway dengan reader code tersebut | Pastikan Orange Pi sudah menampilkan `gateway.connected` dan reader code sesuai |
| `websocket.send_failed` | Socket sudah tidak terbuka saat server mengirim pesan | Periksa disconnect dan lakukan reconnect dari Orange Pi |
| `websocket.heartbeat_timeout` | Gateway tidak merespons heartbeat | Periksa jaringan, tunnel, daya Orange Pi, dan restart gateway |
| `websocket.closed` dengan `close_code=1006` | Koneksi putus mendadak | Periksa jaringan/tunnel dan proses gateway |
| `gateway.disconnected` | Gateway tidak lagi aktif di server | Pastikan service hardware berjalan dan melakukan reconnect |
| `rfid.event_rejected` | Payload RFID kurang atau salah | Kirim `scan_session_id`, `event_id` unik, dan `uid` |
| `gateway.message_ignored` | `type` tidak didukung | Gunakan `reader.ready`, `reader.status`, atau `rfid.detected` |

## Format handshake yang benar

Pesan pertama dari Orange Pi harus berupa satu frame JSON:

```json
{
  "type": "hello",
  "role": "gateway",
  "token": "TOKEN_BACKEND",
  "reader_code": "orangepi-reader-02"
}
```

Jangan mengirim representasi dictionary Python seperti ini:

```text
{'type': 'hello', 'role': 'gateway'}
```

Format tersebut bukan JSON karena menggunakan single quote.

## Format event RFID yang benar

```json
{
  "type": "rfid.detected",
  "reader_code": "orangepi-reader-02",
  "scan_session_id": "SESSION_UUID_DARI_reader.start",
  "event_id": "EVENT_UUID_UNIK",
  "uid": "E2806894000040168D432183",
  "observed_at": "2026-12-01T03:41:16.000Z"
}
```

`event_id` harus tetap sama ketika event yang sama dikirim ulang karena retry.

## Checklist Outbound/Trash

1. URL hardware mengarah ke URL API dengan path `/ws`, bukan port web `3001`.
2. Gunakan `wss://` jika melewati Cloudflare Tunnel atau HTTPS.
3. `role` bernilai `gateway`.
4. `reader_code` bernilai `orangepi-reader-02`.
5. Token sama dengan backend dan tidak memiliki spasi tambahan.
6. Pesan dikirim menggunakan serialisasi JSON.
7. Log API menampilkan `gateway.connected` untuk `orangepi-reader-02`.
8. Setelah tombol **Mulai reader** ditekan, log menampilkan `gateway.command_sent` dengan `command=reader.start`.
9. Setelah RFID didekatkan, log menampilkan `rfid.event_received`.

## Urutan diagnosis cepat

Jika tidak ada `websocket.connected`, masalah ada pada URL, port, tunnel,
jaringan, atau service gateway belum berjalan.

Jika ada `websocket.connected` tetapi tidak ada `gateway.connected`, periksa
`websocket.invalid_json`, `websocket.hello_timeout`, atau
`gateway.connection_rejected`.

Jika ada `gateway.connected` tetapi muncul `gateway.command_not_sent`, periksa
apakah gateway terputus setelah handshake atau `reader_code` pada web berbeda.

Jika ada `gateway.command_sent` tetapi tidak ada `rfid.event_received`, periksa
reader USB/serial dan kode gateway yang meneruskan UID ke WebSocket.
