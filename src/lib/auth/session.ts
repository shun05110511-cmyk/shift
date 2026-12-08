import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "../db/client";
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
  const db = await getDb();
  const res = await db.query<{
    id: string;
    organization_id: string;
    organization_name: string;
    email: string;
    display_name: string;
    role_id: string;
    role_code: string;
    role_name: string;
    permissions: string[] | string;
    is_active: boolean;
    staff_id: string | null;
    staff_code: string | null;
    worksite_id: string | null;
    worksite_name: string | null;
  }>(
    `SELECT
       u.id,
       u.organization_id,
       o.name AS organization_name,
       u.email,
       u.display_name,
       u.role_id,
       r.code AS role_code,
       r.name AS role_name,
       r.permissions,
       u.is_active,
       s.id AS staff_id,
       s.staff_code,
       COALESCE(s.worksite_id, w.id) AS worksite_id,
       COALESCE(sw.name, w.name) AS worksite_name
     FROM app_users u
     JOIN organizations o ON o.id = u.organization_id
     JOIN user_roles r ON r.id = u.role_id
     LEFT JOIN staff s ON s.user_id = u.id
     LEFT JOIN worksites sw ON sw.id = s.worksite_id
     LEFT JOIN LATERAL (
       SELECT id, name FROM worksites WHERE organization_id = u.organization_id AND is_active = TRUE ORDER BY created_at ASC LIMIT 1
     ) w ON TRUE
     WHERE u.id = $1
     LIMIT 1`,
    [userId]
  );

  const row = res.rows[0];
  if (!row || !row.is_active) return null;

  const perms = Array.isArray(row.permissions)
    ? (row.permissions as PermissionKey[])
    : (JSON.parse(row.permissions || "[]") as PermissionKey[]);

  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    worksiteId: row.worksite_id,
    worksiteName: row.worksite_name,
    email: row.email,
    displayName: row.display_name,
    roleId: row.role_id,
    roleCode: row.role_code,
    roleName: row.role_name,
    permissions: perms,
    staffId: row.staff_id,
    staffCode: row.staff_code,
  };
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
