import { NextRequest } from "next/server";
import {
  callAuthEndpoint,
  clearAuthCookies,
  isSameOrigin,
  jsonError,
  noStoreJson,
  readCookie,
} from "@/lib/bff-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError(403, "CSRF_REJECTED", "Permintaan lintas origin ditolak.");

  const refreshToken = readCookie(request, "refresh");
  if (refreshToken) {
    await callAuthEndpoint(request, "/api/auth/logout", { refresh_token: refreshToken }).catch(() => null);
  }

  const response = noStoreJson({ success: true, data: null });
  clearAuthCookies(response);
  return response;
}
