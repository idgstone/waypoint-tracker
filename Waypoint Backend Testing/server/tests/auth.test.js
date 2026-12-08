// FR-1 (registration) and FR-2 (login, logout, session expiry)
// Production plan rows: "FR-1 Testing: Unit tests for registration (valid/invalid/duplicate email)"
//                       "FR-2 Testing: Test login (correct/incorrect creds), session expiry"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import User from "../src/models/User.js";
import { useTestDatabase, register, createAdmin, auth, PASSWORD } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

describe("FR-1 Registration", () => {
  test("valid applicant sign-up returns 201, a token and the public user", async () => {
    const res = await ctx.api
      .post("/api/auth/register")
      .send({ name: "Alice", email: "alice@example.com", password: PASSWORD });

    assert.equal(res.status, 201);
    assert.ok(res.body.token, "token missing");
    assert.equal(res.body.user.email, "alice@example.com");
    assert.equal(res.body.user.role, "applicant", "role should default to applicant");
    assert.equal(res.body.user.passwordHash, undefined, "password hash must not be returned");
  });

  test("mentor sign-up gets the mentor role", async () => {
    const { user } = await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    assert.equal(user.role, "mentor");
  });

  test("email is stored trimmed and lowercase", async () => {
    const { user } = await register(ctx.api, { email: "  Alice@Example.COM " });
    assert.equal(user.email, "alice@example.com");
  });

  test("password is stored as a bcrypt hash, never as plain text", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const stored = await User.findOne({ email: "alice@example.com" });
    assert.notEqual(stored.passwordHash, PASSWORD);
    assert.match(stored.passwordHash, /^\$2[aby]\$/);
  });

  test("duplicate email returns 409", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api
      .post("/api/auth/register")
      .send({ name: "Alice Again", email: "alice@example.com", password: PASSWORD });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already exists/);
  });

  test("duplicate email with different casing is still a duplicate", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api
      .post("/api/auth/register")
      .send({ name: "Alice", email: "ALICE@example.com", password: PASSWORD });
    assert.equal(res.status, 409);
  });

  for (const email of ["not-an-email", "missing-domain@", "@no-user.com", "a b@example.com", ""]) {
    test(`invalid email "${email}" returns 400`, async () => {
      const res = await ctx.api
        .post("/api/auth/register")
        .send({ name: "Alice", email, password: PASSWORD });
      assert.equal(res.status, 400);
      assert.match(res.body.error, /valid email/);
    });
  }

  for (const [label, password] of [
    ["shorter than 8 characters", "Pass1"],
    ["no number", "Password"],
    ["no letter", "12345678"],
  ]) {
    test(`weak password (${label}) returns 400`, async () => {
      const res = await ctx.api
        .post("/api/auth/register")
        .send({ name: "Alice", email: "alice@example.com", password });
      assert.equal(res.status, 400);
      assert.match(res.body.error, /at least 8 characters/);
    });
  }

  test("missing name returns 400 with a specific message", async () => {
    const res = await ctx.api
      .post("/api/auth/register")
      .send({ name: "   ", email: "alice@example.com", password: PASSWORD });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Name is required/);
  });

  test("self-registering as admin is refused", async () => {
    const res = await ctx.api
      .post("/api/auth/register")
      .send({ name: "Eve", email: "eve@example.com", password: PASSWORD, role: "admin" });
    assert.equal(res.status, 400);
    assert.equal(await User.countDocuments({ role: "admin" }), 0);
  });

  test("a failed registration does not create an account", async () => {
    await ctx.api.post("/api/auth/register").send({ name: "Alice", email: "alice@example.com", password: "weak" });
    assert.equal(await User.countDocuments(), 0);
  });
});

describe("FR-2 Login", () => {
  test("correct credentials return 200 and a working token", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);

    const me = await ctx.api.get("/api/auth/me").set(auth(res.body.token));
    assert.equal(me.status, 200);
    assert.equal(me.body.email, "alice@example.com");
  });

  test("login email is case-insensitive", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.post("/api/auth/login").send({ email: "ALICE@example.com", password: PASSWORD });
    assert.equal(res.status, 200);
  });

  test("wrong password returns 401", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: "Wrong1234" });
    assert.equal(res.status, 401);
    assert.match(res.body.error, /Invalid email or password/);
  });

  test("unknown email returns the same 401 message (no account enumeration)", async () => {
    const res = await ctx.api.post("/api/auth/login").send({ email: "nobody@example.com", password: PASSWORD });
    assert.equal(res.status, 401);
    assert.match(res.body.error, /Invalid email or password/);
  });

  test("missing email or password returns 400", async () => {
    const noPassword = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com" });
    const noEmail = await ctx.api.post("/api/auth/login").send({ password: PASSWORD });
    assert.equal(noPassword.status, 400);
    assert.equal(noEmail.status, 400);
  });

  test("admin can log in with a provisioned account", async () => {
    const admin = await createAdmin(ctx.api);
    assert.ok(admin.token);
    assert.equal(admin.user.role, "admin");
  });
});

describe("FR-2 Session handling", () => {
  test("protected route without a token returns 401", async () => {
    const res = await ctx.api.get("/api/auth/me");
    assert.equal(res.status, 401);
  });

  test("malformed Authorization header returns 401", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.get("/api/auth/me").set("Authorization", `Token ${token}`);
    assert.equal(res.status, 401);
  });

  test("tampered token returns 401", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.get("/api/auth/me").set(auth(`${token}x`));
    assert.equal(res.status, 401);
  });

  test("logout returns 204 and the old token stops working", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const logout = await ctx.api.post("/api/auth/logout").set(auth(token));
    assert.equal(logout.status, 204);

    const me = await ctx.api.get("/api/auth/me").set(auth(token));
    assert.equal(me.status, 401);
  });

  test("logging in again after logout gives a new working token", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await ctx.api.post("/api/auth/logout").set(auth(token));
    const login = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD });
    const me = await ctx.api.get("/api/auth/me").set(auth(login.body.token));
    assert.equal(me.status, 200);
  });

  test("session expires after 30 minutes with no requests", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await User.updateOne({ email: "alice@example.com" }, { lastActiveAt: new Date(Date.now() - 31 * 60 * 1000) });

    const res = await ctx.api.get("/api/auth/me").set(auth(token));
    assert.equal(res.status, 401);
    assert.match(res.body.error, /inactivity/);
  });

  test("session stays valid at 29 minutes of inactivity", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await User.updateOne({ email: "alice@example.com" }, { lastActiveAt: new Date(Date.now() - 29 * 60 * 1000) });

    const res = await ctx.api.get("/api/auth/me").set(auth(token));
    assert.equal(res.status, 200);
  });

  test("a request refreshes the inactivity timer", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const old = new Date(Date.now() - 20 * 60 * 1000);
    await User.updateOne({ email: "alice@example.com" }, { lastActiveAt: old });

    await ctx.api.get("/api/auth/me").set(auth(token));
    const user = await User.findOne({ email: "alice@example.com" });
    assert.ok(user.lastActiveAt > old, "lastActiveAt should move forward after a request");
  });
});
