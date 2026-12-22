import type { AuthRole, WebRole } from "@/lib/auth-tokens";

export function isWebRole(role: string | null | undefined): role is WebRole {
  return role === "admin" || role === "supervisor";
}

export function landingPathForRole(role: AuthRole): string {
  if (role === "admin") return "/app/admin/dashboard";
  if (role === "supervisor") return "/app/supervisor/dashboard";
  return "/login";
}

export function isSafeNextPath(next: string | null | undefined, role: WebRole): boolean {
  if (!next || !next.startsWith("/app/") || next.startsWith("//") || next.includes("\\") || next.includes("//")) {
    return false;
  }
  // Tolak karakter kontrol dan encoded slash/backslash untuk mencegah open redirect.
  if (/[\u0000-\u001f\u007f]/.test(next) || /%2f|%5c/i.test(next)) return false;
  let pathname: string;
  try {
    const url = new URL(next, "http://komar.local");
    if (url.origin !== "http://komar.local") return false;
    pathname = url.pathname;
  } catch {
    return false;
  }
  if (role === "admin") {
    return pathname.startsWith("/app/admin") || pathname === "/app/akun";
  }
  return pathname.startsWith("/app/supervisor") || pathname === "/app/akun";
}

export function resolvePostLoginPath(role: WebRole, next: string | null | undefined): string {
  return isSafeNextPath(next, role) ? next as string : landingPathForRole(role);
}
