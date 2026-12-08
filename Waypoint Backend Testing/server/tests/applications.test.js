// FR-3 (create / edit / delete applications) and FR-4 (stage pipeline + history)
// Production plan rows: "FR-3 Testing: Test application creation + missing-field validation"
//                       "FR-4 Testing: Test stage transitions record correct timestamp history"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { useTestDatabase, register, createApplication, auth, missingId } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

async function applicant(email = "alice@example.com") {
  return (await register(ctx.api, { email })).token;
}

describe("FR-3 Create application", () => {
  test("company + position creates the application in the Applied stage", async () => {
    const token = await applicant();
    const res = await ctx.api
      .post("/api/applications")
      .set(auth(token))
      .send({ company: "Optiver", position: "SWE Intern" });

    assert.equal(res.status, 201);
    assert.equal(res.body.company, "Optiver");
    assert.equal(res.body.position, "SWE Intern");
    assert.equal(res.body.stage, "Applied");
    assert.equal(res.body.stageHistory.length, 1);
    assert.equal(res.body.stageHistory[0].stage, "Applied");
    assert.ok(res.body.dateApplied, "dateApplied should default to now");
    assert.equal(res.body.reminderEnabled, true, "reminders default to on");
  });

  test("optional link, dateApplied and deadline are saved", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token, {
      link: "https://optiver.com/jobs/1",
      dateApplied: "2026-09-10",
      deadline: "2026-12-01T17:00:00.000Z",
      reminderEnabled: false,
    });
    assert.equal(app.link, "https://optiver.com/jobs/1");
    assert.ok(app.dateApplied.startsWith("2026-09-10"));
    assert.equal(app.deadline, "2026-12-01T17:00:00.000Z");
    assert.equal(app.reminderEnabled, false);
  });

  test("the client cannot choose the starting stage", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token, { stage: "Offer" });
    assert.equal(app.stage, "Applied");
  });

  test("missing company returns 400 'Company name is required.'", async () => {
    const token = await applicant();
    const res = await ctx.api.post("/api/applications").set(auth(token)).send({ position: "SWE Intern" });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Company name is required\./);
  });

  test("missing position returns 400 'Role title is required.'", async () => {
    const token = await applicant();
    const res = await ctx.api.post("/api/applications").set(auth(token)).send({ company: "Optiver" });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Role title is required\./);
  });

  test("both fields missing reports both messages", async () => {
    const token = await applicant();
    const res = await ctx.api.post("/api/applications").set(auth(token)).send({});
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Company name is required\./);
    assert.match(res.body.error, /Role title is required\./);
  });

  test("whitespace-only company is treated as missing", async () => {
    const token = await applicant();
    const res = await ctx.api.post("/api/applications").set(auth(token)).send({ company: "   ", position: "SWE" });
    assert.equal(res.status, 400);
  });

  test("invalid deadline date returns 400", async () => {
    const token = await applicant();
    const res = await ctx.api
      .post("/api/applications")
      .set(auth(token))
      .send({ company: "Optiver", position: "SWE", deadline: "next tuesday" });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Deadline must be a valid date/);
  });

  test("a failed create saves nothing", async () => {
    const token = await applicant();
    await ctx.api.post("/api/applications").set(auth(token)).send({ company: "Optiver" });
    const list = await ctx.api.get("/api/applications").set(auth(token));
    assert.deepEqual(list.body, []);
  });
});

describe("FR-3 Read, edit and delete", () => {
  test("board lists only the caller's applications, newest first", async () => {
    const alice = await applicant("alice@example.com");
    const bob = await applicant("bob@example.com");
    await createApplication(ctx.api, alice, { company: "First" });
    await new Promise((r) => setTimeout(r, 15));
    await createApplication(ctx.api, alice, { company: "Second" });
    await createApplication(ctx.api, bob, { company: "Bob's" });

    const res = await ctx.api.get("/api/applications").set(auth(alice));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((a) => a.company), ["Second", "First"]);
  });

  test("detail view returns one application", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const res = await ctx.api.get(`/api/applications/${app._id}`).set(auth(token));
    assert.equal(res.status, 200);
    assert.equal(res.body._id, app._id);
  });

  test("partial edit changes only the given fields", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token, { company: "Acme", position: "SWE" });
    const res = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(token)).send({ company: "Acme Corp" });
    assert.equal(res.status, 200);
    assert.equal(res.body.company, "Acme Corp");
    assert.equal(res.body.position, "SWE");
  });

  test("edit cannot blank out the company", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const res = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(token)).send({ company: "" });
    assert.equal(res.status, 400);
  });

  test("deadline: null clears the deadline", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token, { deadline: "2026-12-01" });
    const res = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(token)).send({ deadline: null });
    assert.equal(res.status, 200);
    assert.equal(res.body.deadline, null);
  });

  test("delete returns 204 and the application is gone", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const del = await ctx.api.delete(`/api/applications/${app._id}`).set(auth(token));
    assert.equal(del.status, 204);
    const get = await ctx.api.get(`/api/applications/${app._id}`).set(auth(token));
    assert.equal(get.status, 404);
  });

  test("unknown application id returns 404", async () => {
    const token = await applicant();
    const res = await ctx.api.get(`/api/applications/${missingId()}`).set(auth(token));
    assert.equal(res.status, 404);
  });

  test("malformed id returns 400 and the server keeps running", async () => {
    const token = await applicant();
    const bad = await ctx.api.get("/api/applications/not-an-id").set(auth(token));
    assert.equal(bad.status, 400);
    const health = await ctx.api.get("/api/health");
    assert.equal(health.status, 200);
  });
});

describe("FR-4 Stage transitions and history", () => {
  test("each move appends a timestamped history entry, in order", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const created = new Date(app.stageHistory[0].changedAt);

    const before = Date.now();
    await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Online Assessment" });
    const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    const afterMs = Date.now();

    assert.equal(res.status, 200);
    assert.equal(res.body.stage, "Interview");
    assert.deepEqual(res.body.stageHistory.map((h) => h.stage), ["Applied", "Online Assessment", "Interview"]);

    const times = res.body.stageHistory.map((h) => new Date(h.changedAt).getTime());
    assert.equal(times[0], created.getTime(), "the Applied entry must not change");
    for (const t of times.slice(1)) {
      assert.ok(t >= before && t <= afterMs, `timestamp ${new Date(t).toISOString()} is outside the request window`);
    }
    assert.ok(times[1] <= times[2], "history timestamps must not go backwards");
  });

  test("history survives a reload from the database", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    const res = await ctx.api.get(`/api/applications/${app._id}`).set(auth(token));
    assert.deepEqual(res.body.stageHistory.map((h) => h.stage), ["Applied", "Interview"]);
  });

  test("moving to the same stage adds no duplicate history entry", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    assert.equal(res.status, 200);
    assert.equal(res.body.stageHistory.length, 2);
  });

  test("skipping a stage is allowed (Applied to Interview)", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    assert.equal(res.status, 200);
    assert.equal(res.body.stage, "Interview");
  });

  for (const stage of ["Offer", "Rejected"]) {
    test(`can close the pipeline with ${stage}`, async () => {
      const token = await applicant();
      const app = await createApplication(ctx.api, token);
      const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage });
      assert.equal(res.status, 200);
      assert.equal(res.body.stage, stage);
    });
  }

  test("an unknown stage returns 400 and changes nothing", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Hired" });
    assert.equal(res.status, 400);
    const after = await ctx.api.get(`/api/applications/${app._id}`).set(auth(token));
    assert.equal(after.body.stage, "Applied");
    assert.equal(after.body.stageHistory.length, 1);
  });

  test("stage cannot be changed through the general edit route", async () => {
    const token = await applicant();
    const app = await createApplication(ctx.api, token);
    const res = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(token)).send({ stage: "Offer" });
    assert.equal(res.status, 200);
    assert.equal(res.body.stage, "Applied");
    assert.equal(res.body.stageHistory.length, 1);
  });
});
