// FR-11 Role-based access and FR-12 public landing route
// Production plan rows: "FR-11 Testing: Test Applicant cannot access Mentor-only routes"
//                       "FR-12 Backend: Ensure landing route is publicly accessible, no auth"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { useTestDatabase, register, createAdmin, createApplication, auth, missingId } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

const id = "507f1f77bcf86cd799439011";

// Every protected route, so a route added without requireAuth is caught.
const PROTECTED = [
  ["get", "/api/auth/me"],
  ["post", "/api/auth/logout"],
  ["get", "/api/applications"],
  ["post", "/api/applications"],
  ["get", `/api/applications/${id}`],
  ["patch", `/api/applications/${id}`],
  ["patch", `/api/applications/${id}/stage`],
  ["delete", `/api/applications/${id}`],
  ["post", `/api/applications/${id}/notes`],
  ["get", `/api/applications/${id}/feedback`],
  ["post", `/api/applications/${id}/feedback`],
  ["get", "/api/analytics"],
  ["get", "/api/settings"],
  ["patch", "/api/settings"],
  ["post", "/api/mentors/invite"],
  ["get", "/api/mentors"],
  ["get", "/api/mentors/invitations"],
  ["get", "/api/mentors/roster"],
  ["get", `/api/mentors/applicants/${id}/pipeline`],
  ["get", "/api/admin/users"],
  ["patch", `/api/admin/users/${id}/disable`],
  ["get", "/api/admin/metrics"],
];

const MENTOR_ONLY = [
  ["get", "/api/mentors/invitations"],
  ["post", `/api/mentors/invitations/${id}/accept`],
  ["post", `/api/mentors/invitations/${id}/decline`],
  ["get", "/api/mentors/roster"],
  ["get", `/api/mentors/applicants/${id}/pipeline`],
  ["post", `/api/applications/${id}/feedback`],
];

const APPLICANT_ONLY = [
  ["get", "/api/applications"],
  ["post", "/api/applications"],
  ["get", `/api/applications/${id}`],
  ["patch", `/api/applications/${id}`],
  ["patch", `/api/applications/${id}/stage`],
  ["delete", `/api/applications/${id}`],
  ["post", `/api/applications/${id}/notes`],
  ["get", "/api/analytics"],
  ["post", "/api/mentors/invite"],
  ["get", "/api/mentors"],
];

const ADMIN_ONLY = [
  ["get", "/api/admin/users"],
  ["patch", `/api/admin/users/${id}/disable`],
  ["patch", `/api/admin/users/${id}/enable`],
  ["get", "/api/admin/metrics"],
];

describe("FR-12 Public routes", () => {
  test("landing route works without logging in", async () => {
    const res = await ctx.api.get("/");
    assert.equal(res.status, 200);
  });

  test("health check works without logging in", async () => {
    const res = await ctx.api.get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
  });

  test("unknown route returns 404 JSON, not a crash", async () => {
    const res = await ctx.api.get("/api/does-not-exist");
    assert.equal(res.status, 404);
    assert.ok(res.body.error);
  });
});

describe("FR-11 No token", () => {
  for (const [method, path] of PROTECTED) {
    test(`${method.toUpperCase()} ${path} without a token returns 401`, async () => {
      const res = await ctx.api[method](path);
      assert.equal(res.status, 401);
    });
  }
});

describe("FR-11 Applicant cannot access Mentor-only routes", () => {
  for (const [method, path] of MENTOR_ONLY) {
    test(`applicant ${method.toUpperCase()} ${path} returns 403`, async () => {
      const { token } = await register(ctx.api, { email: "alice@example.com" });
      const res = await ctx.api[method](path).set(auth(token)).send({ comment: "hi" });
      assert.equal(res.status, 403);
    });
  }
});

describe("FR-11 Mentor cannot use Applicant-only routes", () => {
  for (const [method, path] of APPLICANT_ONLY) {
    test(`mentor ${method.toUpperCase()} ${path} returns 403`, async () => {
      const { token } = await register(ctx.api, { email: "mona@example.com", role: "mentor" });
      const res = await ctx.api[method](path).set(auth(token)).send({ company: "X", position: "Y", stage: "Offer" });
      assert.equal(res.status, 403);
    });
  }
});

describe("FR-11 Admin cannot read application data", () => {
  for (const [method, path] of APPLICANT_ONLY) {
    test(`admin ${method.toUpperCase()} ${path} returns 403`, async () => {
      const { token } = await createAdmin(ctx.api);
      const res = await ctx.api[method](path).set(auth(token));
      assert.equal(res.status, 403);
    });
  }
});

describe("FR-11 Only admins reach admin routes", () => {
  for (const [method, path] of ADMIN_ONLY) {
    test(`applicant ${method.toUpperCase()} ${path} returns 403`, async () => {
      const { token } = await register(ctx.api, { email: "alice@example.com" });
      const res = await ctx.api[method](path).set(auth(token));
      assert.equal(res.status, 403);
    });

    test(`mentor ${method.toUpperCase()} ${path} returns 403`, async () => {
      const { token } = await register(ctx.api, { email: "mona@example.com", role: "mentor" });
      const res = await ctx.api[method](path).set(auth(token));
      assert.equal(res.status, 403);
    });
  }
});

describe("FR-11 Applicants only see their own data", () => {
  test("another applicant's application returns 404 for read, edit, stage and delete", async () => {
    const { token: alice } = await register(ctx.api, { email: "alice@example.com" });
    const { token: bob } = await register(ctx.api, { email: "bob@example.com" });
    const app = await createApplication(ctx.api, alice);

    const read = await ctx.api.get(`/api/applications/${app._id}`).set(auth(bob));
    const edit = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(bob)).send({ company: "Hacked" });
    const stage = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(bob)).send({ stage: "Rejected" });
    const del = await ctx.api.delete(`/api/applications/${app._id}`).set(auth(bob));
    for (const res of [read, edit, stage, del]) assert.equal(res.status, 404);

    const mine = await ctx.api.get(`/api/applications/${app._id}`).set(auth(alice));
    assert.equal(mine.body.company, "Acme");
    assert.equal(mine.body.stage, "Applied");
  });

  test("an applicant cannot read feedback on someone else's application", async () => {
    const { token: alice } = await register(ctx.api, { email: "alice@example.com" });
    const { token: bob } = await register(ctx.api, { email: "bob@example.com" });
    const app = await createApplication(ctx.api, alice);
    const res = await ctx.api.get(`/api/applications/${app._id}/feedback`).set(auth(bob));
    assert.equal(res.status, 404);
  });

  test("a token for a deleted account stops working", async () => {
    const { token, user } = await register(ctx.api, { email: "alice@example.com" });
    const { default: User } = await import("../src/models/User.js");
    await User.deleteOne({ _id: user.id });
    const res = await ctx.api.get("/api/applications").set(auth(token));
    assert.equal(res.status, 401);
  });

  test("missing ids still answer 404, not 500", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.delete(`/api/applications/${missingId()}`).set(auth(token));
    assert.equal(res.status, 404);
  });
});
