import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const adminPassword = process.env.ADMIN_PASSWORD;
const adminSecret = process.env.ADMIN_SECRET || adminPassword;
const tokenName = "admin";
const tokenPurpose = "yearbook-admin";

function createAdminToken() {
  if (!adminSecret) throw new Error("Admin login is not configured.");
  return createHmac("sha256", adminSecret).update(tokenPurpose).digest("hex");
}

export function isAdminToken(token: string | undefined) {
  if (!adminSecret || !token || !/^[a-f0-9]{64}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(createAdminToken(), "hex"));
}

export async function authenticateAdmin(password: unknown) {
  if (!adminPassword || typeof password !== "string" || password.length < 1 || password.length > 256)
    return { error: "Admin login is not configured or password is invalid." } as const;

  const submitted = createHmac("sha256", adminPassword).update(password).digest();
  const expected = createHmac("sha256", adminPassword).update(adminPassword).digest();
  if (!timingSafeEqual(submitted, expected)) return { error: "Invalid admin password." } as const;

  (await cookies()).set(tokenName, createAdminToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 8,
  });
  return { success: true } as const;
}

export async function logoutAdmin() {
  (await cookies()).delete(tokenName);
}

export async function requireAdmin() {
  return isAdminToken((await cookies()).get(tokenName)?.value);
}
