import { NextRequest } from "next/server";
import {
  BffApiError,
  applyAuthCookies,
  callAuthEndpoint,
  errorFromApi,
  isSameOrigin,
  jsonError,
  noStoreJson,
  publicSession,
  type SessionData,
} from "@/lib/bff-server";
import { isWebRole } from "@/lib/auth-routing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError(403, "CSRF_REJECTED", "Permintaan lintas origin ditolak.");

  let payload: Record<string, unknown>;
  try {
    const body = await request.json();
    payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch {
    return jsonError(400, "INVALID_BODY", "Permintaan login tidak valid.");
  }

  try {
    const { response, body } = await callAuthEndpoint(request, "/api/auth/login", {
      username: typeof payload.username === "string" ? payload.username : "",
      password: typeof payload.password === "string" ? payload.password : "",
    });
    const session = body.data as SessionData | undefined;
    if (!response.ok || body.success !== true || !session?.access_token || !session?.refresh_token) {
      const error = errorFromApi(response, body, "Username atau password salah.");
      return jsonError(error.status, error.code, error.message);
    }

    if (!isWebRole(session.user?.role)) {
      // Jangan tinggalkan refresh token aktif untuk akun mobile yang mencoba login lewat web.
      await callAuthEndpoint(request, "/api/auth/logout", { refresh_token: session.refresh_token }).catch(() => null);
      return jsonError(403, "WEB_ROLE_NOT_ALLOWED", "Akun petugas lapangan hanya dapat menggunakan aplikasi mobile.");
    }

    const result = noStoreJson({ success: true, data: publicSession(session) });
    applyAuthCookies(result, session);
    return result;
  } catch (error) {
    if (error instanceof BffApiError) return jsonError(error.status, error.code, error.message);
    throw error;
  }
}
