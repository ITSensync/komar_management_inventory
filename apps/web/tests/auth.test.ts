import { describe, expect, it } from "vitest";
import { isWebRole, landingPathForRole, resolvePostLoginPath, isSafeNextPath } from "@/lib/auth-routing";
import { isAllowedBffApiPath, isPasswordChangePath } from "@/lib/bff-policy";

describe("routing auth web", () => {
  it("hanya mengizinkan admin dan supervisor untuk dashboard web", () => {
    expect(isWebRole("admin")).toBe(true);
    expect(isWebRole("supervisor")).toBe(true);
    expect(isWebRole("site_employee")).toBe(false);
    expect(landingPathForRole("admin")).toBe("/app/admin/dashboard");
    expect(landingPathForRole("supervisor")).toBe("/app/supervisor/dashboard");
  });

  it("mengarahkan tujuan next hanya ke area role yang sesuai", () => {
    expect(resolvePostLoginPath("admin", "/app/admin/katalog")).toBe("/app/admin/katalog");
    expect(resolvePostLoginPath("admin", "/app/supervisor/dashboard")).toBe("/app/admin/dashboard");
    expect(resolvePostLoginPath("supervisor", "/app/admin/katalog")).toBe("/app/supervisor/dashboard");
    expect(resolvePostLoginPath("supervisor", "/app/supervisor/tasks?tab=1")).toBe("/app/supervisor/tasks?tab=1");
    expect(resolvePostLoginPath("admin", "/app/akun")).toBe("/app/akun");
    expect(resolvePostLoginPath("admin", "https://evil.example/app/admin")).toBe("/app/admin/dashboard");
    expect(resolvePostLoginPath("admin", "//evil.example/app/admin")).toBe("/app/admin/dashboard");
    expect(resolvePostLoginPath("admin", "/app/admin/%2f%2fevil")).toBe("/app/admin/dashboard");
    expect(isSafeNextPath("/app/admin/../supervisor", "admin")).toBe(false);
  });
});

describe("kebijakan BFF", () => {
  it("memblokir endpoint auth langsung lewat catch-all proxy", () => {
    expect(isAllowedBffApiPath(["api", "auth", "login"])).toBe(false);
    expect(isAllowedBffApiPath(["api", "auth", "refresh"])).toBe(false);
    expect(isAllowedBffApiPath(["api", "auth", "logout"])).toBe(false);
    expect(isAllowedBffApiPath(["api", "auth", "me"])).toBe(true);
    expect(isAllowedBffApiPath(["api", "auth", "me", "username"])).toBe(true);
    expect(isAllowedBffApiPath(["api", "products"])).toBe(true);
  });

  it("menolak path traversal dan prefix selain api", () => {
    expect(isAllowedBffApiPath(["api", "..", "auth", "login"])).toBe(false);
    expect(isAllowedBffApiPath(["api", "products/../auth"])).toBe(false);
    expect(isAllowedBffApiPath(["health"])).toBe(false);
    expect(isAllowedBffApiPath([])).toBe(false);
  });

  it("mendeteksi perubahan password untuk membersihkan cookie", () => {
    expect(isPasswordChangePath(["api", "auth", "me", "password"], "POST")).toBe(true);
    expect(isPasswordChangePath(["api", "auth", "me", "password"], "GET")).toBe(false);
  });
});
