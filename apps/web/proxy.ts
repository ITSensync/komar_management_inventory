import { NextRequest, NextResponse } from "next/server";
import { getAuthCookieNames } from "@/lib/auth-cookies";
import { verifyAccessToken, type AccessTokenPayload } from "@/lib/auth-tokens";
import { isWebRole, landingPathForRole } from "@/lib/auth-routing";

async function readSession(request: NextRequest): Promise<AccessTokenPayload | null> {
  const token = request.cookies.get(getAuthCookieNames().access)?.value;
  if (!token) return null;
  try {
    return await verifyAccessToken(token);
  } catch {
    return null;
  }
}

export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const session = await readSession(request);

  if (pathname === "/login") {
    if (session && isWebRole(session.role)) {
      return NextResponse.redirect(new URL(landingPathForRole(session.role), request.url));
    }
    return NextResponse.next();
  }

  // Hanya role web yang boleh masuk area /app. Pengecekan ini optimistis untuk UX;
  // otorisasi sebenarnya tetap diverifikasi API pada setiap request.
  if (!session || !isWebRole(session.role)) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    if (session) response.cookies.delete(getAuthCookieNames().access);
    return response;
  }

  const role = session.role;
  if (pathname === "/app" || pathname === "/app/") {
    return NextResponse.redirect(new URL(landingPathForRole(role), request.url));
  }
  if (pathname.startsWith("/app/admin") && role !== "admin") {
    return NextResponse.redirect(new URL(landingPathForRole(role), request.url));
  }
  if (pathname.startsWith("/app/supervisor") && role !== "supervisor") {
    return NextResponse.redirect(new URL(landingPathForRole(role), request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app", "/app/:path*", "/login"],
};
