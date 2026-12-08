// FR-13 (admin manages accounts) and FR-14 (admin metrics)
// Production plan row: "FR-13/14 Testing: Test disable/re-enable flow + non-admin access"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import User from "../src/models/User.js";
import { useTestDatabase, register, createAdmin, createApplication, auth, missingId, PASSWORD } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

describe("FR-13 Non-admin access", () => {
  test("applicant and mentor get 403 on every admin route; no token gets 401", async () => {
    const applicant = await register(ctx.api, { email: "alice@example.com" });
    const mentor = await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    const routes = [
      ["get", "/api/admin/users"],
      ["patch", `/api/admin/users/${applicant.user.id}/disable`],
      ["patch", `/api/admin/users/${applicant.user.id}/enable`],
      ["get", "/api/admin/metrics"],
    ];
    for (const [method, path] of routes) {
      assert.equal((await ctx.api[method](path).set(auth(applicant.token))).status, 403, `applicant ${path}`);
      assert.equal((await ctx.api[method](path).set(auth(mentor.token))).status, 403, `mentor ${path}`);
      assert.equal((await ctx.api[method](path)).status, 401, `no token ${path}`);
    }
    const still = await User.findById(applicant.user.id);
    assert.equal(still.disabled, false, "a non-admin must not be able to disable anyone");
  });
});

describe("FR-13 User list", () => {
  test("admin lists every account without password data", async () => {
    await register(ctx.api, { email: "alice@example.com" });
    await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    const admin = await createAdmin(ctx.api);

    const res = await ctx.api.get("/api/admin/users").set(auth(admin.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 3);
    for (const u of res.body) {
      assert.equal(u.passwordHash, undefined);
      assert.equal(u.tokenVersion, undefined);
    }
  });
});

describe("FR-13 Disable / re-enable flow", () => {
  async function setup() {
    const alice = await register(ctx.api, { email: "alice@example.com" });
    const admin = await createAdmin(ctx.api);
    return { alice, admin };
  }

  test("disable: 200, and the user's existing token stops working on the next request", async () => {
    const { alice, admin } = await setup();
    const res = await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.user.disabled, true);
    assert.equal(res.body.alreadyInState, false);

    const next = await ctx.api.get("/api/applications").set(auth(alice.token));
    assert.equal(next.status, 403);
    assert.match(next.body.error, /disabled/);
  });

  test("a disabled user cannot log in", async () => {
    const { alice, admin } = await setup();
    await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    const login = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD });
    assert.equal(login.status, 403);
  });

  test("disabling twice changes nothing and says alreadyInState", async () => {
    const { alice, admin } = await setup();
    await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    const again = await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyInState, true);
  });

  test("re-enable: the user can log in and use the app again", async () => {
    const { alice, admin } = await setup();
    await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    const enable = await ctx.api.patch(`/api/admin/users/${alice.user.id}/enable`).set(auth(admin.token));
    assert.equal(enable.status, 200);
    assert.equal(enable.body.user.disabled, false);

    const login = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD });
    assert.equal(login.status, 200);
    const board = await ctx.api.get("/api/applications").set(auth(login.body.token));
    assert.equal(board.status, 200);
  });

  test("enabling an active user says alreadyInState", async () => {
    const { alice, admin } = await setup();
    const res = await ctx.api.patch(`/api/admin/users/${alice.user.id}/enable`).set(auth(admin.token));
    assert.equal(res.body.alreadyInState, true);
  });

  test("disabling keeps the user's data", async () => {
    const { alice, admin } = await setup();
    await createApplication(ctx.api, alice.token);
    await ctx.api.patch(`/api/admin/users/${alice.user.id}/disable`).set(auth(admin.token));
    await ctx.api.patch(`/api/admin/users/${alice.user.id}/enable`).set(auth(admin.token));
    const login = await ctx.api.post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD });
    const board = await ctx.api.get("/api/applications").set(auth(login.body.token));
    assert.equal(board.body.length, 1);
  });

  test("an admin cannot disable their own account", async () => {
    const { admin } = await setup();
    const res = await ctx.api.patch(`/api/admin/users/${admin.user.id}/disable`).set(auth(admin.token));
    assert.equal(res.status, 400);
    const me = await ctx.api.get("/api/auth/me").set(auth(admin.token));
    assert.equal(me.status, 200);
  });

  test("unknown user id returns 404; malformed id returns 400", async () => {
    const { admin } = await setup();
    const missing = await ctx.api.patch(`/api/admin/users/${missingId()}/disable`).set(auth(admin.token));
    const bad = await ctx.api.patch("/api/admin/users/not-an-id/disable").set(auth(admin.token));
    assert.equal(missing.status, 404);
    assert.equal(bad.status, 400);
  });
});

describe("FR-14 Metrics", () => {
  test("metrics match what is in the database", async () => {
    const alice = await register(ctx.api, { email: "alice@example.com" });
    const bob = await register(ctx.api, { email: "bob@example.com" });
    await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    const admin = await createAdmin(ctx.api);

    await createApplication(ctx.api, alice.token);
    await createApplication(ctx.api, alice.token);
    await createApplication(ctx.api, bob.token);
    await ctx.api.post("/api/mentors/invite").set(auth(alice.token)).send({ mentorEmail: "mona@example.com" });
    await ctx.api.patch(`/api/admin/users/${bob.user.id}/disable`).set(auth(admin.token));
    // Mona has not used the app in 40 days, so she is not "active".
    await User.updateOne({ email: "mona@example.com" }, { lastActiveAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) });

    const res = await ctx.api.get("/api/admin/metrics").set(auth(admin.token));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      totalUsers: 4,
      activeUsers: 2, // alice + admin (bob is disabled, mona is inactive)
      disabledAccounts: 1,
      totalApplications: 3,
      invitationsSent: 1,
      usersByRole: { applicant: 2, mentor: 1, admin: 1 },
    });
  });
});
