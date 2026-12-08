# Outbound and Trash API Guide

## Flow

```text
start terminal scan
  -> reader.detected
  -> web menerima UID/product
  -> preview
  -> operator confirm
  -> submit movement
```

Scan tidak mengubah inventory. Preview juga read-only. Submit mengunci paket dan
RFID dalam satu transaction, lalu membuat satu `inventory_movements` per UID.

## Endpoints

```text
POST /api/mobile/placements/terminal-scan-sessions
POST /api/mobile/placements/outbound/preview
POST /api/mobile/placements/trash/preview
POST /api/mobile/placements/outbound
POST /api/mobile/placements/trash
POST /api/rfid-scan-sessions/:id/stop
```

Preview menerima:

```json
{ "rfid_numbers": ["E2806894000040168D432183"] }
```

Submit menerima payload yang sama ditambah `client_request_id`. Gunakan ID yang
sama ketika melakukan retry request yang sama. Jangan menggunakan ID tersebut
untuk daftar UID atau jenis movement yang berbeda.

Submit hanya menerima paket dengan `placement_status=placed` yang sudah lolos
gate Admin. Selain status rak, backend memakai `adminReadiness(plan, tag)` yang
mensyaratkan:

- RFID ter-assign ke pack plan (`assigned`);
- label pack plan sudah tercetak (`labels_printed`);
- item PO sudah `printed` (`item_printed`);
- session PO sudah `completed` (`session_completed`).

Jika salah satu belum terpenuhi, preview/submit mengembalikan `409` dengan
`error_code: RFID_ADMIN_NOT_READY`, `missing_steps`, dan `admin_readiness`.
Selesaikan alur label → scan RFID → complete session di Admin terlebih dahulu.

Contoh respons penolakan:

```json
{
  "success": false,
  "message": "RFID belum siap: session PO belum diselesaikan. Selesaikan alur Admin terlebih dahulu.",
  "errors": [
    {
      "rfid_number": "E2806894000040168D432183",
      "code": "RFID_ADMIN_NOT_READY",
      "error_code": "RFID_ADMIN_NOT_READY",
      "missing_steps": ["session_not_completed"],
      "admin_readiness": {
        "eligible": false,
        "assigned": true,
        "labels_printed": true,
        "item_printed": true,
        "session_completed": false,
        "missing_steps": ["session_not_completed"]
      }
    }
  ]
}
```

Setelah berhasil, status paket menjadi `outbound`/`trash`, lokasi aktif menjadi
null, dan RFID menjadi `available` untuk lifecycle berikutnya.
