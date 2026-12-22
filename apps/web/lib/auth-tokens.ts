import { jwtVerify } from "jose";

export type WebRole = "admin" | "supervisor";
export type AuthRole = WebRole | "site_employee";

export type AccessTokenPayload = {
  sub: string;
  role: AuthRole;
  ver: number;
  typ: "access";
  jti?: string;
};

function getAccessSecret() {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_ACCESS_SECRET wajib diisi minimal 32 karakter.");
  }
  return new TextEncoder().encode(secret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, getAccessSecret(), {
    algorithms: ["HS256"],
    issuer: process.env.JWT_ISSUER || "komar-inventory",
    audience: process.env.JWT_AUDIENCE || "komar-api",
  });
  if (
    payload.typ !== "access"
    || typeof payload.sub !== "string"
    || typeof payload.role !== "string"
    || typeof payload.ver !== "number"
  ) {
    throw new Error("Access token tidak valid.");
  }
  return payload as unknown as AccessTokenPayload;
}
