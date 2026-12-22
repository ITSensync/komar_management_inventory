import { NextRequest, NextResponse } from "next/server";
import { getAuthCookieNames, getAuthCookieOptions } from "@/lib/auth-cookies";

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "admin" | "supervisor" | "site_employee";
};

export type SessionData = {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_expires_in: number;
  user: SessionUser;
};

export class BffApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "BffApiError";
    this.status = status;
    this.code = code;
  }
}

export function internalApiUrl(pathname: string, search = ""): string {
  const base = (process.env.INTERNAL_API_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${base}${path}${search}`;
}

export function forwardedHeaders(request: NextRequest, extra: Record<string, string> = {}): Headers {
  const headers = new Headers();
  const forwardedFor = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip");
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers.set("user-agent", userAgent.slice(0, 255));
  const accept = request.headers.get("accept");
  if (accept) headers.set("accept", accept);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return headers;
}

export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || request.nextUrl.host)
      .split(",")[0]
      .trim();
    const proto = (request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(":", ""))
      .split(",")[0]
      .trim();
    return originUrl.host === host && originUrl.protocol === `${proto}:`;
  } catch {
    return false;
  }
}

export function noStoreJson(body: unknown, status = 200): NextResponse {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function jsonError(status: number, code: string, message: string): NextResponse {
  return noStoreJson({ success: false, code, message }, status);
}

export function publicSession(session: SessionData) {
  return { user: session.user, expires_in: session.expires_in };
}

export function applyAuthCookies(response: NextResponse, session: SessionData): void {
  const names = getAuthCookieNames();
  response.cookies.set(names.access, session.access_token, {
    ...getAuthCookieOptions("access"),
    maxAge: Math.max(1, Number(session.expires_in) || 900),
  });
  response.cookies.set(names.refresh, session.refresh_token, {
    ...getAuthCookieOptions("refresh"),
    maxAge: Math.max(1, Number(session.refresh_expires_in) || 604800),
  });
}

export function clearAuthCookies(response: NextResponse): void {
  const names = getAuthCookieNames();
  const expired = { maxAge: 0, expires: new Date(0) };
  response.cookies.set(names.access, "", { ...getAuthCookieOptions("access"), ...expired });
  response.cookies.set(names.refresh, "", { ...getAuthCookieOptions("refresh"), ...expired });
}

export async function readJsonSafe(response: Response): Promise<Record<string, unknown>> {
  try {
    const body = await response.json();
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function errorFromApi(response: Response, body: Record<string, unknown>, fallbackMessage: string): BffApiError {
  return new BffApiError(
    response.status >= 400 ? response.status : 502,
    typeof body.code === "string" ? body.code : "AUTH_ERROR",
    typeof body.message === "string" ? body.message : fallbackMessage,
  );
}

const refreshInFlight = new Map<string, Promise<SessionData>>();

export async function refreshViaApi(refreshToken: string, request: NextRequest): Promise<SessionData> {
  if (typeof refreshToken !== "string" || !refreshToken) {
    throw new BffApiError(401, "INVALID_REFRESH_TOKEN", "Sesi telah berakhir. Silakan login kembali.");
  }
  const existing = refreshInFlight.get(refreshToken);
  if (existing) return existing;

  const operation = (async () => {
    let response: Response;
    try {
      response = await fetch(internalApiUrl("/api/auth/refresh"), {
        method: "POST",
        headers: forwardedHeaders(request, { "content-type": "application/json" }),
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
    } catch {
      throw new BffApiError(502, "AUTH_SERVICE_UNAVAILABLE", "Layanan autentikasi tidak dapat dihubungi.");
    }
    const body = await readJsonSafe(response);
    const data = body.data as SessionData | undefined;
    if (!response.ok || body.success !== true || !data?.access_token || !data?.refresh_token) {
      throw errorFromApi(response, body, "Sesi telah berakhir. Silakan login kembali.");
    }
    return data;
  })().finally(() => {
    refreshInFlight.delete(refreshToken);
  });

  refreshInFlight.set(refreshToken, operation);
  return operation;
}

export function readCookie(request: NextRequest, kind: "access" | "refresh"): string {
  const names = getAuthCookieNames();
  return request.cookies.get(names[kind])?.value || "";
}

export async function forwardToApi(
  request: NextRequest,
  segments: string[],
  accessToken: string,
  bodyBuffer: Uint8Array | null,
): Promise<Response> {
  const path = `/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`;
  const headers = forwardedHeaders(request);
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  const contentType = request.headers.get("content-type");
  if (contentType && bodyBuffer) headers.set("content-type", contentType);
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);

  return fetch(internalApiUrl(path, request.nextUrl.search), {
    method: request.method,
    headers,
    body: bodyBuffer && request.method !== "GET" && request.method !== "HEAD" ? Buffer.from(bodyBuffer) : undefined,
    cache: "no-store",
    redirect: "manual",
  });
}

export async function callAuthEndpoint(
  request: NextRequest,
  path: string,
  payload: unknown,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetch(internalApiUrl(path), {
      method: "POST",
      headers: forwardedHeaders(request, { "content-type": "application/json" }),
      body: JSON.stringify(payload ?? {}),
      cache: "no-store",
    });
  } catch {
    throw new BffApiError(502, "AUTH_SERVICE_UNAVAILABLE", "Layanan autentikasi tidak dapat dihubungi.");
  }
  const body = await readJsonSafe(response);
  return { response, body };
}
