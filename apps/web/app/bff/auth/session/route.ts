import { NextRequest } from "next/server";
import {
  BffApiError,
  applyAuthCookies,
  clearAuthCookies,
  forwardedHeaders,
  internalApiUrl,
  jsonError,
  noStoreJson,
  readCookie,
  readJsonSafe,
  refreshViaApi,
} from "@/lib/bff-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function fetchMe(request: NextRequest, accessToken: string) {
  return fetch(internalApiUrl("/api/auth/me"), {
    method: "GET",
    headers: forwardedHeaders(request, { authorization: `Bearer ${accessToken}` }),
    cache: "no-store",
  });
}

export async function GET(request: NextRequest) {
  const accessToken = readCookie(request, "access");
  const refreshToken = readCookie(request, "refresh");

  if (accessToken) {
    try {
      const meResponse = await fetchMe(request, accessToken);
      const body = await readJsonSafe(meResponse);
      if (meResponse.ok && body.success === true && body.data) {
        return noStoreJson({ success: true, data: body.data });
      }
    } catch {
      return jsonError(502, "API_UNAVAILABLE", "Layanan API tidak dapat dihubungi.");
    }
  }

  if (refreshToken) {
    try {
      const session = await refreshViaApi(refreshToken, request);
      const response = noStoreJson({ success: true, data: { user: session.user } });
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

  const response = jsonError(401, "UNAUTHORIZED", "Autentikasi diperlukan.");
  clearAuthCookies(response);
  return response;
}
