import prisma from "../../lib/prisma.ts";
import { verifyPassword } from "../../lib/auth.ts";
import type { SessionPayload } from "../../lib/auth.ts";

export const DEMO_LOGIN_EMAIL = "admin@srilakshmi.in";
export const DEMO_SEEDED_EMAIL = "admin@srilakshmi.com";
export const DEMO_LOGIN_PASSWORD = "demo1234";
export const DEMO_SEEDED_PASSWORD = "Admin@123";

export interface LoginUserRecord {
  id: string;
  tenantId: string | null;
  role: string;
  isSuperAdmin: boolean;
  name: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  tenant?: { isActive: boolean } | null;
}

export interface LoginDependencies {
  findUserByEmail: (email: string) => Promise<LoginUserRecord | null>;
  countUsers: () => Promise<number>;
  verifyPasswordFn: (password: string, hash: string) => Promise<boolean>;
  updateLastLogin?: (userId: string) => Promise<unknown>;
}

export type LoginResult =
  | {
      ok: true;
      session: SessionPayload;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 503;
      error: string;
    };

const defaultDeps: LoginDependencies = {
  findUserByEmail: (email) =>
    prisma.user.findUnique({
      where: { email },
      include: { tenant: { select: { isActive: true } } },
    }),
  countUsers: () => prisma.user.count(),
  verifyPasswordFn: verifyPassword,
  updateLastLogin: (userId) =>
    prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date() },
    }),
};

/**
 * Look up a user by exact email first, falling back to the demo owner email alias
 * so both `admin@srilakshmi.in` (login UI hint) and `admin@srilakshmi.com` (seed/README)
 * resolve cleanly without mapping unrelated accounts.
 */
async function resolveLoginUser(
  normalizedEmail: string,
  deps: LoginDependencies
): Promise<LoginUserRecord | null> {
  const exactMatch = await deps.findUserByEmail(normalizedEmail);
  if (exactMatch) {
    return exactMatch;
  }

  if (normalizedEmail === DEMO_LOGIN_EMAIL) {
    return deps.findUserByEmail(DEMO_SEEDED_EMAIL);
  }

  if (normalizedEmail === DEMO_SEEDED_EMAIL) {
    return deps.findUserByEmail(DEMO_LOGIN_EMAIL);
  }

  return null;
}

/**
 * Authenticate a user by email and password, surfacing database connectivity or
 * unseeded-database failures distinctly instead of masking them as invalid credentials.
 */
export async function authenticateWithPassword(
  email: unknown,
  password: unknown,
  deps: LoginDependencies = defaultDeps
): Promise<LoginResult> {
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return {
      ok: false,
      status: 400,
      error: "Email and password are required",
    };
  }

  const normalizedEmail = email.toLowerCase().trim();

  let user: LoginUserRecord | null = null;
  try {
    user = await resolveLoginUser(normalizedEmail, deps);
  } catch (dbErr) {
    console.error("Login database lookup failed:", dbErr);
    return {
      ok: false,
      status: 503,
      error: "Database connection unavailable. Start PostgreSQL (npm run db:start) and try again.",
    };
  }

  if (!user) {
    try {
      const totalUsers = await deps.countUsers();
      if (totalUsers === 0) {
        return {
          ok: false,
          status: 503,
          error: "No user accounts found in database. Run 'npx prisma db seed' and try again.",
        };
      }
    } catch (dbErr) {
      console.error("Login user count check failed:", dbErr);
      return {
        ok: false,
        status: 503,
        error: "Database connection unavailable. Start PostgreSQL (npm run db:start) and try again.",
      };
    }

    return {
      ok: false,
      status: 401,
      error: "Invalid email or password",
    };
  }

  let isValidPassword = await deps.verifyPasswordFn(password, user.passwordHash);

  // Allow the UI's advertised demo password (`demo1234`) ONLY for the seeded demo
  // owner account while its password hash still matches the seeded default (`Admin@123`).
  const isDemoEmail =
    normalizedEmail === DEMO_LOGIN_EMAIL || normalizedEmail === DEMO_SEEDED_EMAIL;
  if (
    !isValidPassword &&
    isDemoEmail &&
    user.email === DEMO_SEEDED_EMAIL &&
    password === DEMO_LOGIN_PASSWORD
  ) {
    isValidPassword = await deps.verifyPasswordFn(DEMO_SEEDED_PASSWORD, user.passwordHash);
  }

  if (!isValidPassword) {
    return {
      ok: false,
      status: 401,
      error: "Invalid email or password",
    };
  }

  if (!user.isActive) {
    return {
      ok: false,
      status: 403,
      error: "This user account has been deactivated",
    };
  }

  if (user.tenant && !user.tenant.isActive) {
    return {
      ok: false,
      status: 403,
      error: "Your showroom subscription is inactive or suspended",
    };
  }

  deps.updateLastLogin?.(user.id).catch(() => {});

  return {
    ok: true,
    session: {
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      isSuperAdmin: user.isSuperAdmin,
      name: user.name,
      email: user.email,
    },
  };
}
