import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { authenticateWithPassword } from "../auth/login.ts";
import type { LoginDependencies, LoginUserRecord } from "../auth/login.ts";

function createUserRecord(overrides: Partial<LoginUserRecord> = {}): LoginUserRecord {
  return {
    id: "user-owner-1",
    tenantId: "tenant-slj",
    role: "SHOP_OWNER",
    isSuperAdmin: false,
    name: "Rajesh Kumar (Owner)",
    email: "admin@srilakshmi.com",
    passwordHash: bcrypt.hashSync("Admin@123", 4),
    isActive: true,
    tenant: { isActive: true },
    ...overrides,
  };
}

function createMockDeps(
  users: LoginUserRecord[],
  overrides: Partial<LoginDependencies> = {}
): LoginDependencies {
  return {
    findUserByEmail: async (email) => users.find((u) => u.email === email) ?? null,
    countUsers: async () => users.length,
    verifyPasswordFn: (password, hash) => bcrypt.compare(password, hash),
    updateLastLogin: async () => {},
    ...overrides,
  };
}

test("authenticateWithPassword allows login with demo UI credentials (admin@srilakshmi.in / demo1234)", async () => {
  const owner = createUserRecord();
  const result = await authenticateWithPassword(
    "admin@srilakshmi.in",
    "demo1234",
    createMockDeps([owner])
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.session.userId, owner.id);
    assert.equal(result.session.email, "admin@srilakshmi.com");
    assert.equal(result.session.role, "SHOP_OWNER");
  }
});

test("authenticateWithPassword allows login with seeded owner credentials (admin@srilakshmi.com / Admin@123)", async () => {
  const owner = createUserRecord();
  const result = await authenticateWithPassword(
    "ADMIN@SRILAKSHMI.COM ",
    "Admin@123",
    createMockDeps([owner])
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.session.userId, owner.id);
  }
});

test("authenticateWithPassword rejects demo1234 or Admin@123 for non-owner seeded users", async () => {
  const manager = createUserRecord({
    id: "user-mgr-1",
    email: "manager@srilakshmi.com",
    role: "MANAGER",
    passwordHash: bcrypt.hashSync("Manager@123", 4),
  });

  const withDemoPass = await authenticateWithPassword(
    "manager@srilakshmi.com",
    "demo1234",
    createMockDeps([manager])
  );
  assert.deepEqual(withDemoPass, {
    ok: false,
    status: 401,
    error: "Invalid email or password",
  });

  const withAdminPass = await authenticateWithPassword(
    "manager@srilakshmi.com",
    "Admin@123",
    createMockDeps([manager])
  );
  assert.deepEqual(withAdminPass, {
    ok: false,
    status: 401,
    error: "Invalid email or password",
  });
});

test("authenticateWithPassword stops accepting demo1234 if owner password was changed from Admin@123", async () => {
  const ownerWithNewPass = createUserRecord({
    passwordHash: bcrypt.hashSync("MyCustomSecret#99", 4),
  });

  const result = await authenticateWithPassword(
    "admin@srilakshmi.in",
    "demo1234",
    createMockDeps([ownerWithNewPass])
  );
  assert.deepEqual(result, {
    ok: false,
    status: 401,
    error: "Invalid email or password",
  });
});

test("authenticateWithPassword surfaces 503 when database is unavailable instead of 401", async () => {
  const result = await authenticateWithPassword(
    "admin@srilakshmi.in",
    "demo1234",
    createMockDeps([], {
      findUserByEmail: async () => {
        throw new Error("Can't reach database server at `localhost:5432`");
      },
    })
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 503);
    assert.match(result.error, /Database connection unavailable/i);
  }
});

test("authenticateWithPassword surfaces 503 when database has no seeded users", async () => {
  const result = await authenticateWithPassword(
    "admin@srilakshmi.in",
    "demo1234",
    createMockDeps([])
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 503);
    assert.match(result.error, /prisma db seed/i);
  }
});

test("authenticateWithPassword rejects deactivated users and inactive tenants with 403", async () => {
  const inactiveUser = createUserRecord({ isActive: false });
  const userResult = await authenticateWithPassword(
    "admin@srilakshmi.com",
    "Admin@123",
    createMockDeps([inactiveUser])
  );
  assert.equal(userResult.ok, false);
  if (!userResult.ok) {
    assert.equal(userResult.status, 403);
  }

  const inactiveTenantUser = createUserRecord({ tenant: { isActive: false } });
  const tenantResult = await authenticateWithPassword(
    "admin@srilakshmi.com",
    "Admin@123",
    createMockDeps([inactiveTenantUser])
  );
  assert.equal(tenantResult.ok, false);
  if (!tenantResult.ok) {
    assert.equal(tenantResult.status, 403);
  }
});
