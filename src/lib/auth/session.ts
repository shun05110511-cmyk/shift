import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getStore } from "../db/store";
import { hasPermission, type PermissionKey } from "./permissions";

export const SESSION_COOKIE_NAME = "shift_manager_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export interface SessionUser {
  id: string;
  organizationId: string;
  organizationName: string;
  worksiteId: string | null;
  worksiteName: string | null;
  email: string;
  displayName: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  permissions: PermissionKey[];
  staffId: string | null;
  staffCode: string | null;
}

interface TokenPayload {
  uid: string;
  exp: number;
}

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    "local-dev-only-shift-manager-secret-change-in-production-32bytes"
  );
}

export function getAuthMode(): {
  provider: "local" | "supabase";
  supabaseConfigured: boolean;
} {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  );
  const provider =
    process.env.AUTH_PROVIDER === "supabase" && supabaseConfigured
      ? "supabase"
      : "local";
  return { provider, supabaseConfigured };
}

export function createSessionToken(userId: string): string {
  const payload: TokenPayload = {
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined): TokenPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(body)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf-8")
    ) as TokenPayload;
    if (!parsed.uid || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function loadSessionUserById(userId: string): Promise<SessionUser | null> {
  const store = await getStore();
  return store.read((r) => {
    const u = r.byId<{
      id: string;
      organization_id: string;
      role_id: string;
      email: string;
      display_name: string;
      is_active: boolean;
    }>("app_users", userId);
    if (!u || !u.is_active) return null;

    const org = r.byId<{ id: string; name: string }>("organizations", u.organization_id);
    const role = r.byId<{
      id: string;
      code: string;
      name: string;
      permissions: string[] | string;
    }>("user_roles", u.role_id);
    if (!org || !role) return null;

    const staff = r.find<{
      id: string;
      staff_code: string;
      worksite_id: string;
      user_id: string | null;
    }>("staff", (s) => s.user_id === u.id);

    const activeWorksites = r
      .filter<{ id: string; name: string; organization_id: string; is_active: boolean; created_at: string }>(
        "worksites",
        (w) => w.organization_id === u.organization_id && w.is_active !== false
      )
      .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));

    const staffWs = staff ? r.byId<{ id: string; name: string }>("worksites", staff.worksite_id) : null;
    const worksite = staffWs ?? activeWorksites[0] ?? null;

    const perms = Array.isArray(role.permissions)
      ? (role.permissions as PermissionKey[])
      : (JSON.parse(role.permissions || "[]") as PermissionKey[]);

    return {
      id: u.id,
      organizationId: u.organization_id,
      organizationName: org.name,
      worksiteId: worksite?.id ?? null,
      worksiteName: worksite?.name ?? null,
      email: u.email,
      displayName: u.display_name,
      roleId: role.id,
      roleCode: role.code,
      roleName: role.name,
      permissions: perms,
      staffId: staff?.id ?? null,
      staffCode: staff?.staff_code ?? null,
    };
  });
}

export async function getCurrentSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  return loadSessionUserById(payload.uid);
}

function shouldUseSecureCookie(): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return Boolean(
    process.env.VERCEL ||
      process.env.K_SERVICE ||
      process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://")
  );
}

export async function setSessionCookie(userId: string): Promise<void> {
  const token = createSessionToken(userId);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(),
    path: "/",
    maxAge: 0,
  });
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: 401 | 403,
    message: string
  ) {
    super(message);
  }
}

export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getCurrentSessionUser();
  if (!user) {
    throw new AuthError(401, "ログインが必要です。再度ログインしてください。");
  }
  return user;
}

export async function requirePermission(permission: PermissionKey): Promise<SessionUser> {
  const user = await requireSessionUser();
  if (!hasPermission(user.permissions, permission)) {
    throw new AuthError(403, "この操作を実行する権限がありません。");
  }
  return user;
}
