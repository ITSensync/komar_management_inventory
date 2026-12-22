export const ACCESS_COOKIE_PATH = "/";
export const REFRESH_COOKIE_PATH = "/bff";

export function isCookieSecure(): boolean {
  const raw = process.env.COOKIE_SECURE;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return process.env.NODE_ENV === "production";
}

export function getAuthCookieNames() {
  return isCookieSecure()
    ? { access: "__Host-komar_at", refresh: "__Secure-komar_rt" }
    : { access: "komar_at", refresh: "komar_rt" };
}

export function getAuthCookieOptions(kind: "access" | "refresh") {
  const secure = isCookieSecure();
  if (kind === "access") {
    return {
      httpOnly: true,
      secure,
      sameSite: "lax" as const,
      path: ACCESS_COOKIE_PATH,
    };
  }
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: REFRESH_COOKIE_PATH,
  };
}
