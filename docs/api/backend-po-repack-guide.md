# Panduan Backend — PO Supplier, Repack Gudang, RFID, dan Label

> **Status:** Kontrak target untuk menggantikan aturan lama `units_per_pack` ↔ `min_outbound_units`.
>
> **Tujuan:** membedakan kemasan pembelian dari supplier dengan pack hasil repack gudang yang menerima RFID, label, dan menjadi minimum outbound.

---

## 1. Model bisnis

Contoh utama:

```text
Produk: Susu UHT 250 ml

Kemasan supplier: 1 pack = 12 pcs
Order supplier: 50 pack
Total fisik: 50 × 12 = 600 pcs

Repack gudang: 1 pack = 5 pcs
Minimum outbound: 5 pcs

Kebutuhan: 600 ÷ 5 = 120 pack plan, 120 RFID, 120 label
```

Satu `pack plan` selalu berarti satu pack hasil repack gudang:

```text
5 pcs + 1 RFID + 1 label
```

## 2. Istilah dan rumus resmi

| Field | Arti | Contoh |
|---|---|---:|
| `base_unit` | Satuan fisik paling kecil. | `pcs` |
| `supplier_pack_units` | Jumlah base unit dalam satu pack supplier. | `12` |
| `ordered_supplier_pack_quantity` | Jumlah pack supplier pada PO. | `50` |
| `ordered_quantity` | Total base unit hasil kalkulasi backend. | `600` |
| `min_outbound_units` | Isi satu pack repack; satu RFID dan label. | `5` |
| `required_rfid_count` | Jumlah pack plan/RFID/label. | `120` |

```text
ordered_quantity = ordered_supplier_pack_quantity × supplier_pack_units_snapshot
required_rfid_count = ordered_quantity ÷ min_outbound_units
```

Backend adalah sumber kebenaran kedua hasil tersebut. Frontend hanya boleh menampilkan preview.

---

## 3. Perubahan skema data

### 3.1 Produk

Gantikan makna ambigu `units_per_pack` dengan field baru berikut.

```text
products
  base_unit                 varchar not null
  supplier_pack_units       integer not null check (supplier_pack_units > 0)
  supplier_pack_label       varchar null
  min_outbound_units        integer not null check (min_outbound_units > 0)
```

`supplier_pack_label` bersifat opsional, dengan default aplikasi `pack`. Contoh isi: `pack`, `dus`, atau `karton`.

**Hapus validasi lama:**

```text
min_outbound_units harus kelipatan units_per_pack
```

Nilai `12` untuk kemasan supplier dan `5` untuk repack gudang harus valid.

### 3.2 Item session

Tambahkan snapshot agar perubahan produk tidak merusak histori PO.

```text
po_session_items
  ordered_supplier_pack_quantity  integer not null check (> 0)
  supplier_pack_units_snapshot    integer not null check (> 0)
  supplier_pack_label_snapshot    varchar null
  ordered_quantity                integer not null check (> 0)
  min_outbound_units              integer not null check (> 0)
  required_rfid_count             integer not null check (> 0)
```

`ordered_quantity`, `required_rfid_count`, serta seluruh `pack_plans` harus dibuat oleh service backend di dalam transaksi yang sama.

Status item mengikuti flow label-first:

```text
po_session_items.status
  pending_tags     label belum semua tercetak, RFID belum lengkap
  labels_printed   semua label tercetak, RFID belum lengkap
  ready_to_print   semua RFID terpasang, label belum tercetak (flow lama)
  printed          semua label tercetak DAN semua RFID terpasang
  cancelled
```

`po_pack_plans` menyimpan penanda label:

```text
po_pack_plans
  label_printed_at  timestamp null   -- sumber kebenaran label tercetak
  status            pending_tag | tag_assigned | label_printed | cancelled
```

Karena label generik, `label_printed_at` boleh terisi sementara `rfid_tag_id` masih
`null`. Paket seperti ini tetap `pending_tag` sampai RFID discan, lalu langsung
menjadi `label_printed`.

---

## 4. API katalog produk

### POST `/api/products`

```json
{
  "sku": "KMR-SUSU-250ML",
  "name": "Susu UHT 250 ml",
  "base_unit": "pcs",
  "supplier_pack_units": 12,
  "supplier_pack_label": "pack",
  "min_outbound_units": 5,
  "expiry_required": false
}
```

Validasi:

- SKU unik;
- `supplier_pack_units` integer positif;
- `min_outbound_units` integer positif;
- tidak ada validasi kelipatan antara dua field tersebut.

### GET `/api/products` dan GET `/api/products/:id`

```json
{
  "success": true,
  "data": {
    "id": "PRODUCT_UUID",
    "sku": "KMR-SUSU-250ML",
    "name": "Susu UHT 250 ml",
    "base_unit": "pcs",
    "supplier_pack_units": 12,
    "supplier_pack_label": "pack",
    "min_outbound_units": 5,
    "expiry_required": false,
    "status": "active"
  }
}
```

`PUT /api/products/:id` memakai field yang sama. Produk yang telah dipakai tetap sebaiknya diubah menjadi `inactive`, bukan dihapus.

---

## 5. API item di dalam Session PO

### POST `/api/po-sessions/:sessionId/items`

```json
{
  "product_id": "PRODUCT_UUID",
  "ordered_supplier_pack_quantity": 50,
  "expires_on": "2026-12-31",
  "notes": "Repack untuk gudang"
}
```

`supplier_pack_units` dan `min_outbound_units` dibaca dari produk aktif yang
dipilih. PO Session tidak lagi menerima `min_outbound_units` sebagai input;
nilai produk disalin ke snapshot item untuk histori.

### Algoritme wajib backend

Lakukan seluruh langkah berikut dalam satu transaksi database.

```text
1. Pastikan PO session berstatus active.
2. Ambil produk berstatus active.
3. Validasi product.supplier_pack_units dan product.min_outbound_units positif.
4. Salin supplier_pack_units, supplier_pack_label, dan min_outbound_units ke snapshot item.
5. ordered_quantity = ordered_supplier_pack_quantity × supplier_pack_units_snapshot.
6. Tolak bila ordered_quantity % min_outbound_units !== 0.
7. required_rfid_count = ordered_quantity ÷ min_outbound_units.
8. Buat tepat required_rfid_count pack plan kosong.
9. Set setiap pack plan.units = min_outbound_units.
10. Simpan item, snapshot, dan seluruh pack plan.
```

Contoh:

```text
50 × 12 = 600 pcs
600 ÷ 5 = 120 pack plan
```

### Respons

```json
{
  "success": true,
  "data": {
    "id": "ITEM_UUID",
    "product_id": "PRODUCT_UUID",
    "product_name_snapshot": "Susu UHT 250 ml",
    "base_unit_snapshot": "pcs",
    "ordered_supplier_pack_quantity": 50,
    "supplier_pack_units_snapshot": 12,
    "supplier_pack_label_snapshot": "pack",
    "ordered_quantity": 600,
    "min_outbound_units": 5,
    "required_rfid_count": 120,
    "expires_on": "2026-12-31",
    "status": "pending_tags"
  },
  "required_rfid_count": 120,
  "message": "120 RFID pack plans were created."
}
```

### PATCH `/api/po-session-items/:itemId`

Payload memakai bentuk yang sama dengan `POST`. Endpoint hanya boleh berhasil jika item belum mempunyai RFID **dan** belum memiliki label tercetak. Backend menghapus pack plan kosong lama, menghitung ulang, lalu membuat pack plan baru. `DELETE /api/po-session-items/:itemId` memakai syarat yang sama.

### Error validasi contoh

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "min_outbound_units",
      "message": "Total 12 pcs from 1 supplier pack cannot be evenly divided into repack units of 5 pcs."
    }
  ]
}
```

---

## 6. Detail session, RFID, dan label

`GET /api/po-sessions/:id` harus mengembalikan seluruh snapshot item di atas, selain `packPlans`, RFID, `label_printed_at`, dan ringkasan print job.

### 6.1 Lifecycle label generik

Urutan yang harus didukung backend:

```text
1. Item dibuat dengan pack plan kosong.
2. Admin mencetak semua label lewat batch session:
   POST /api/po-sessions/:id/print-jobs
3. mark-printed mengisi label_printed_at pada setiap pack plan.
4. Admin menempel label ke RFID fisik.
5. Admin scan RFID per item.
6. Complete session.
```

Aturan lifecycle:

- satu RFID hanya untuk satu pack plan aktif;
- `POST /api/po-session-items/:id/rfid-scans` memasangkan UID ke pack plan kosong secara berurutan;
- scan pertama ditolak `409` `LABELS_NOT_PRINTED` bila label item belum tercetak, **kecuali** item legacy sudah memiliki minimal satu RFID terpasang;
- bila `label_printed_at` sudah ada saat scan, pack plan langsung menjadi `label_printed`; bila belum, dipakai `tag_assigned` (flow lama);
- `GET /api/po-session-items/:id/rfid-progress` memakai `required_rfid_count` hasil kalkulasi backend dan menambahkan `label_printed_count` serta `all_labels_printed`;
- batch print mengambil semua pack plan dengan `label_printed_at IS NULL` dan status bukan `cancelled`, diurutkan per item lalu `sequence_number`;
- print job batch memakai `po_session_item_id = null`; job per item/reprint tetap menyimpan `po_session_item_id`;
- satu label tetap mewakili satu pack plan;
- label menampilkan `units` dari pack plan, yaitu `min_outbound_units`.

### 6.2 Kontrak label generik

Label **tidak boleh** memuat UID RFID, nomor paket, atau kode label. Isi label:

```text
- nama produk
- nomor session
- isi repack (units + base_unit), contoh "5 pcs"
- expiry (bila ada)
```

`label_snapshot` tetap boleh memuat `rfid_uid`, `pack_number`, dan `label_code` untuk audit internal, tetapi frontend tidak boleh mencetaknya. `rfid_uid` bernilai `null` bila label dicetak sebelum scan.

### 6.3 Gate downstream

Session hanya dapat `completed` bila untuk setiap item:

- ada pack plan;
- semua pack plan punya `label_printed_at`;
- semua pack plan punya `rfid_tag_id`;
- setiap pack plan berstatus `label_printed`;
- item berstatus `printed`.

`POST /api/po-sessions/:id/complete` mengembalikan `409` dengan array item dan `missing_steps` (`no_pack_plans`, `labels_not_printed`, `rfid_not_assigned`, `pack_plan_not_ready`, `item_not_printed`) bila belum lengkap.

Placement, relocation, opname, outbound, dan trash memakai gate `adminReadiness(plan, tag)` yang mensyaratkan `assigned`, `labels_printed`, `item_printed`, dan `session_completed`. Gate ini mengembalikan `RFID_ADMIN_NOT_READY` beserta `missing_steps`.

### 6.4 Pembatalan dan pelepasan

- `cancelSession` menolak bila ada pack plan dengan `label_printed_at` atau status `label_printed`.
- `releaseRfid` tetap diizinkan selama session `active`, walaupun label sudah tercetak. `label_printed_at` dipertahankan karena label generik tetap menempel pada pack plan.
- Reprint hanya diizinkan bila `label_printed_at` sudah ada.

---

## 7. Migrasi data

1. Tambahkan `supplier_pack_units` pada produk dalam keadaan nullable.
2. Isi nilai per SKU melalui keputusan bisnis. Produk loose memakai nilai `1`.
3. Setelah backfill selesai, jadikan `NOT NULL` dan tambahkan check constraint positif.
4. Tambahkan snapshot baru ke item session.
5. Untuk histori lama, gunakan:

```text
ordered_supplier_pack_quantity = ordered_quantity
supplier_pack_units_snapshot = 1
supplier_pack_label_snapshot = null
```

6. Jangan menghitung ulang atau mengubah jumlah pack plan pada item lama.
7. Deprecate `units_per_pack` lama setelah semua klien memakai `supplier_pack_units`.

> Jangan otomatis menyalin nilai `units_per_pack` lama menjadi `supplier_pack_units` tanpa audit SKU. Nilai lama bisa saja merepresentasikan ukuran repack, bukan kemasan supplier.

---

## 8. Konsistensi dan operasional

- Semua kalkulasi dan pembuatan pack plan wajib atomik.
- Gunakan transaksi dan rollback bila salah satu pack plan gagal dibuat.
- Gunakan lock/transaksi yang sudah dipakai pada proses assignment RFID agar satu UID tidak dapat dipasang paralel.
- Perubahan `supplier_pack_units` produk hanya berlaku untuk item baru; item lama memakai snapshot.
- Development API harus mengizinkan origin frontend melalui CORS:

```text
http://localhost:3001
http://127.0.0.1:3001
```

---

## 9. QA wajib

| Skenario | Hasil |
|---|---|
| Produk supplier `12`, repack `5` | Berhasil dibuat. |
| Item `50 × 12`, repack `5` | `ordered_quantity: 600`, `required_rfid_count: 120`. |
| Item `1 × 12`, repack `5` | Ditolak karena tersisa 2 pcs. |
| Produk loose `supplier_pack_units: 1`, order `600`, repack `5` | Berhasil dengan 120 pack plan. |
| Scan sebelum label tercetak | Ditolak `409` `LABELS_NOT_PRINTED`. |
| Batch print 120 pack plan | Satu job, 120 label, urut paket 1–120, `po_session_item_id: null`. |
| `mark-printed` sebelum scan | Semua pack `label_printed_at` terisi, item `labels_printed`, session tetap `active`. |
| Scan 120 UID unik setelah label | UID dipasang berurutan; item menjadi `printed`. |
| Complete sebelum semua RFID | Ditolak `409` dengan `missing_steps`. |
| Complete setelah label + RFID lengkap | Session `completed`. |
| Placement/outbound sebelum session completed | Ditolak `RFID_ADMIN_NOT_READY`. |
| Ubah/hapus item setelah label atau RFID | Ditolak `409`. |
| Lepas RFID setelah label tercetak (session active) | Berhasil; `label_printed_at` dipertahankan. |
| Ubah produk setelah item dibuat | Snapshot item lama tidak berubah. |
