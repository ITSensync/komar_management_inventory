# Integrasi Autentikasi Mobile (React Native)

Dokumen khusus untuk repo aplikasi mobile React Native. API KOMAR sekarang mewajibkan login JWT untuk semua endpoint `/api/mobile/*` dan endpoint bisnis lain. Tidak ada kode web yang perlu diambil: cukup ikuti kontrak di bawah.

## Ringkasan

- Login memakai **username + password** yang dibuat developer lewat CLI (`npm run auth:create-user`).
- Role untuk mobile adalah **`site_employee`**. Akun `admin` atau `supervisor` tidak boleh login di aplikasi mobile.
- Mobile memanggil API **langsung** ke `https://<domain>/api/...` dengan header `Authorization: Bearer <access_token>`.
- **Jangan memakai cookie atau localStorage/AsyncStorage** untuk token. Simpan:
  - `access_token` hanya di memori (variabel JavaScript).
  - `refresh_token` di **Keychain iOS / Keystore Android** (`react-native-keychain` atau `expo-secure-store`).
- Jangan pernah menaruh `RFID_GATEWAY_TOKEN`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, atau password di source code/AsyncStorage/log.
- Production wajib HTTPS. Saat development di LAN, HTTP hanya untuk perangkat uji.

## Base URL

```env
# LAN / emulator / produksi
API_BASE_URL=https://rfid-inventory.getsensync.com
# Produksi: tanpa trailing slash, tanpa port :3000
```

## Kontrak endpoint

Semua response sukses berbentuk `{ "success": true, "data": ... }`. Error berbentuk `{ "success": false, "code": "...", "message": "..." }`.

### 1. Login

```http
POST /api/auth/login
Content-Type: application/json

{ "username": "petugas_gudang", "password": "passwordanda1" }
```

Response `200`:

```json
{
  "success": true,
  "data": {
    "access_token": "<jwt>",
    "refresh_token": "<jwt>",
    "token_type": "Bearer",
    "expires_in": 900,
    "refresh_expires_in": 604800,
    "user": { "id": "<uuid>", "username": "petugas_gudang", "name": "Petugas Gudang", "role": "site_employee" }
  }
}
```

- `access_token` berlaku 15 menit (default); `refresh_token` 7 hari (default).
- Error: `401 INVALID_CREDENTIALS`, `403 ACCOUNT_DISABLED`, `429 TOO_MANY_ATTEMPTS`.
- Setelah login, pastikan `user.role === "site_employee"`. Jika bukan, panggil logout dan tolak login di aplikasi.

### 2. Refresh token (wajib rotasi)

```http
POST /api/auth/refresh
Content-Type: application/json

{ "refresh_token": "<refresh_token lama>" }
```

Response sama seperti login (pasangan token baru). **Simpan refresh token baru dan buang yang lama.** Refresh token lama langsung dicabut; memakai ulang token lama di luar masa tenggang 30 detik akan mencabut seluruh sesi (semua perangkat logout).

Error `401 INVALID_REFRESH_TOKEN` berarti sesi selesai: hapus token lokal dan tampilkan layar login.

### 3. Logout

```http
POST /api/auth/logout
Content-Type: application/json

{ "refresh_token": "<refresh_token>" }
```

Selalu hapus token lokal setelah request selesai (walaupun request gagal karena offline).

### 4. Profil

```http
GET /api/auth/me
Authorization: Bearer <access_token>
```

### 5. Ganti username

```http
PATCH /api/auth/me/username
Authorization: Bearer <access_token>
Content-Type: application/json

{ "username": "petugas_baru", "current_password": "passwordanda1" }
```

- Username: 3-32 karakter, huruf kecil, angka, titik, garis bawah, atau tanda hubung.
- Wajib password saat ini. Error: `400 INVALID_CURRENT_PASSWORD`, `409 USERNAME_TAKEN`.
- Sesi tetap aktif; gunakan username baru saat login berikutnya.

### 6. Ganti password

```http
POST /api/auth/me/password
Authorization: Bearer <access_token>
Content-Type: application/json

{ "current_password": "passwordanda1", "new_password": "passwordbaru2" }
```

- Password minimal 8 karakter, mengandung huruf dan angka, tidak sama dengan username.
- Jika berhasil (`200`), server mencabut **semua** refresh token dan menaikkan `token_version`. Access token lama langsung tidak berlaku. Aplikasi harus menghapus token lokal dan kembali ke layar login.

## Penanganan token di aplikasi

Alur yang disarankan:

1. Semua request resource lewat satu fungsi pembungkus (`apiFetch`) yang menambahkan `Authorization: Bearer <access_token>`.
2. Jika response `401`:
   - Coba refresh **satu kali** (gunakan single-flight promise agar beberapa request paralel tidak memanggil refresh bersamaan).
   - Jika refresh berhasil: simpan token baru, lalu ulangi request asal satu kali.
   - Jika refresh gagal `401/403`: hapus token lokal, arahkan ke layar login.
3. Jika response `403 FORBIDDEN`: jangan refresh; tampilkan pesan tidak punya akses.
4. Saat aplikasi dibuka kembali: baca refresh token dari Keychain/Keystore lalu panggil `/api/auth/refresh` untuk mendapatkan access token baru. Jika gagal, tampilkan login.

Contoh implementasi minimal:

```ts
// authClient.ts
import * as Keychain from "react-native-keychain";

const API_BASE_URL = "https://rfid-inventory.getsensync.com";
const KEYCHAIN_SERVICE = "komar.refresh";

export type SessionUser = { id: string; username: string; name: string; role: string };
type AuthSession = { access_token: string; refresh_token: string; expires_in: number; user: SessionUser };

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;

async function saveRefreshToken(token: string) {
  await Keychain.setGenericPassword("refresh_token", token, { service: KEYCHAIN_SERVICE });
}

async function loadRefreshToken(): Promise<string | null> {
  const stored = await Keychain.getGenericPassword({ service: KEYCHAIN_SERVICE });
  return stored ? stored.password : null;
}

async function clearRefreshToken() {
  await Keychain.resetGenericPassword({ service: KEYCHAIN_SERVICE });
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.json();
  if (!response.ok || !body.success) {
    const error = new Error(body.message || "Login gagal.");
    (error as Error & { code?: string }).code = body.code;
    throw error;
  }
  const session = body.data as AuthSession;
  if (session.user.role !== "site_employee") {
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    throw new Error("Akun ini tidak dapat digunakan di aplikasi mobile.");
  }
  accessToken = session.access_token;
  await saveRefreshToken(session.refresh_token);
  return session.user;
}

async function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = await loadRefreshToken();
    if (!refreshToken) return false;
    const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) {
      if (response.status === 401 || response.status === 403) {
        accessToken = null;
        await clearRefreshToken();
      }
      return false;
    }
    accessToken = body.data.access_token;
    await saveRefreshToken(body.data.refresh_token);
    return true;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const buildInit = (): RequestInit => ({
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });

  let response = await fetch(`${API_BASE_URL}${path}`, buildInit());
  if (response.status === 401) {
    const refreshed = await refreshSession();
    if (refreshed) response = await fetch(`${API_BASE_URL}${path}`, buildInit());
  }
  return response;
}

export async function restoreSession(): Promise<boolean> {
  try {
    return await refreshSession();
  } catch {
    return false;
  }
}

export async function logout() {
  const refreshToken = await loadRefreshToken();
  try {
    if (refreshToken) {
      await fetch(`${API_BASE_URL}/api/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
    }
  } finally {
    accessToken = null;
    await clearRefreshToken();
  }
}
```

Catatan:
- Jika `init.body` bukan string (misalnya `FormData`), jangan set `Content-Type` manual.
- Untuk request yang memakai `apiFetch`, jangan menambahkan `Authorization` manual di tempat lain.
- Jangan pernah `console.log` token atau response login lengkap.

## Endpoint mobile yang sekarang wajib token

Semua request wajib `Authorization: Bearer <access_token>` dan role `site_employee`:

- `POST /api/mobile/placements/preview`, `POST /api/mobile/placements`
- `POST /api/mobile/placements/relocation/preview`, `POST /api/mobile/placements/relocation`
- `POST /api/mobile/placements/terminal-scan-sessions`
- `POST /api/mobile/placements/outbound/preview`, `POST /api/mobile/placements/outbound`
- `POST /api/mobile/placements/trash/preview`, `POST /api/mobile/placements/trash`
- `GET /api/mobile/placements/history`
- `GET /api/mobile/racks`
- `GET/POST /api/mobile/stocktakes`, `GET /api/mobile/stocktakes/:id`, `POST /api/mobile/stocktakes/:id/scans`, `POST /api/mobile/stocktakes/:id/submit`

Endpoint admin (`/api/products`, `/api/po-sessions`, `/api/racks`, `/api/rfid` tulis) dan supervisor (`/api/supervisor/*`) akan ditolak `403 FORBIDDEN` untuk role `site_employee`. Sebaliknya admin/supervisor tidak bisa memakai endpoint operasional mobile.

## Kode error umum

| HTTP | code | Arti / tindakan |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | Username/password salah |
| 403 | `ACCOUNT_DISABLED` | Akun dinonaktifkan developer |
| 429 | `TOO_MANY_ATTEMPTS` | Terlalu banyak percobaan login, tunggu beberapa menit |
| 401 | `INVALID_TOKEN` / `TOKEN_REVOKED` | Access token kedaluwarsa/dicabut → refresh satu kali |
| 401 | `INVALID_REFRESH_TOKEN` | Sesi berakhir → logout lokal, tampilkan login |
| 403 | `FORBIDDEN` | Role tidak diizinkan untuk endpoint tersebut |
| 400 | `VALIDATION_ERROR`, `INVALID_CURRENT_PASSWORD`, `USERNAME_TAKEN`, `PASSWORD_UNCHANGED` | Perbaiki input di form akun |

## Checklist rilis mobile

- [ ] Layar login username + password memanggil `/api/auth/login`.
- [ ] Refresh token disimpan di Keychain/Keystore, bukan AsyncStorage.
- [ ] Access token hanya di memori dan dikirim sebagai Bearer.
- [ ] `401` memicu refresh single-flight lalu retry satu kali.
- [ ] Refresh gagal mengarah ke layar login dan menghapus token.
- [ ] Logout memanggil `/api/auth/logout` dan menghapus token lokal.
- [ ] Role selain `site_employee` ditolak di aplikasi.
- [ ] Tidak ada token/secret di log, source code, atau AsyncStorage.
