import { NextRequest } from "next/server";
import {
  BffApiError,
  applyAuthCookies,
  clearAuthCookies,
  isSameOrigin,
  jsonError,
  noStoreJson,
  publicSession,
  readCookie,
  refreshViaApi,
} from "@/lib/bff-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError(403, "CSRF_REJECTED", "Permintaan lintas origin ditolak.");

  const refreshToken = readCookie(request, "refresh");
  if (!refreshToken) {
    const response = jsonError(401, "INVALID_REFRESH_TOKEN", "Sesi telah berakhir. Silakan login kembali.");
    clearAuthCookies(response);
    return response;
  }

  try {
    const session = await refreshViaApi(refreshToken, request);
    const response = noStoreJson({ success: true, data: publicSession(session) });
    applyAuthCookies(response, session);
    return response;
  } catch (error) {
    if (error instanceof BffApiError) {
      const response = jsonError(error.status, error.code, error.message);
      if (error.status === 401 || error.status === 403) clearAuthCookies(response);
      return response;
    }
    throw error;
  }
}
