const BLOCKED_BFF_AUTH_PATHS = new Set([
  "api/auth/login",
  "api/auth/refresh",
  "api/auth/logout",
]);

export function isAllowedBffApiPath(segments: string[]): boolean {
  if (!Array.isArray(segments) || segments.length < 2) return false;
  if (segments[0] !== "api") return false;
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("/") || segment.includes("\\"))) {
    return false;
  }
  const joined = segments.join("/").toLowerCase();
  if (BLOCKED_BFF_AUTH_PATHS.has(joined)) return false;
  return true;
}

export function isPasswordChangePath(segments: string[], method: string): boolean {
  return method.toUpperCase() === "POST" && segments.join("/").toLowerCase() === "api/auth/me/password";
}
