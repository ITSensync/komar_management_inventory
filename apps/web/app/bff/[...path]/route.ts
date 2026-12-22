import { NextRequest, NextResponse } from "next/server";
import { isAllowedBffApiPath, isPasswordChangePath } from "@/lib/bff-policy";
import {
  BffApiError,
  applyAuthCookies,
  clearAuthCookies,
  forwardToApi,
  isSameOrigin,
  jsonError,
  readCookie,
  refreshViaApi,
  type SessionData,
} from "@/lib/bff-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

async function handle(request: NextRequest, context: RouteContext) {
  if (!isSameOrigin(request)) return jsonError(403, "CSRF_REJECTED", "Permintaan lintas origin ditolak.");

  const { path } = await context.params;
  if (!isAllowedBffApiPath(path)) return jsonError(404, "NOT_FOUND", "Endpoint tidak ditemukan.");

  const method = request.method.toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Metode tidak diizinkan.");
  }

  const bodyBuffer = method === "GET" || method === "HEAD" ? null : new Uint8Array(await request.arrayBuffer());
  let accessToken = readCookie(request, "access");
  const refreshToken = readCookie(request, "refresh");
  let rotatedSession: SessionData | null = null;
  let upstream: Response | null = null;
  let refreshError: BffApiError | null = null;

  if (accessToken) {
    try {
      upstream = await forwardToApi(request, path, accessToken, bodyBuffer);
    } catch {
      return jsonError(502, "API_UNAVAILABLE", "Layanan API tidak dapat dihubungi.");
    }
  }

  if ((!upstream || upstream.status === 401) && refreshToken) {
    try {
      rotatedSession = await refreshViaApi(refreshToken, request);
      accessToken = rotatedSession.access_token;
      upstream = await forwardToApi(request, path, accessToken, bodyBuffer);
    } catch (error) {
      if (error instanceof BffApiError) {
        refreshError = error;
      } else {
        return jsonError(502, "API_UNAVAILABLE", "Layanan API tidak dapat dihubungi.");
      }
    }
  }

  if (!upstream) {
    const status = refreshError?.status || 401;
    const code = refreshError?.code || "UNAUTHORIZED";
    const message = refreshError?.message || "Autentikasi diperlukan.";
    const response = jsonError(status, code, message);
    if (status === 401 || status === 403) clearAuthCookies(response);
    return response;
  }

  const upstreamBody = new Uint8Array(await upstream.arrayBuffer());
  const response = new NextResponse(upstreamBody, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

  if (rotatedSession) applyAuthCookies(response, rotatedSession);

  if (upstream.status === 401) {
    if (!refreshError || refreshError.status === 401 || refreshError.status === 403) clearAuthCookies(response);
  } else if (upstream.ok && isPasswordChangePath(path, method)) {
    // Password berubah: API mencabut semua sesi dan menaikkan token_version.
    clearAuthCookies(response);
  }

  return response;
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
