// FR-8 (invite a mentor) and FR-9 (mentor gets a read-only pipeline)
// Production plan row: "FR-9 Testing: Test mentor cannot edit applicant's applications"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import MentorLink from "../src/models/MentorLink.js";
import { useTestDatabase, register, createApplication, linkMentor, auth, sentEmails } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

function invite(token, mentorEmail) {
  return ctx.api.post("/api/mentors/invite").set(auth(token)).send({ mentorEmail });
}

describe("FR-8 Invite a mentor", () => {
  test("inviting an email with no account creates a pending link and sends an email", async () => {
    const { token } = await register(ctx.api, { name: "Alice", email: "alice@example.com" });
    const res = await invite(token, "mona@example.com");

    assert.equal(res.status, 201);
    assert.equal(res.body.status, "pending");
    assert.equal(res.body.mentor, null);
    assert.equal(res.body.emailSent, true);
    assert.deepEqual(sentEmails.map((e) => e.to), ["mona@example.com"]);
    assert.match(sentEmails[0].subject, /Alice invited you/);
  });

  test("the mentor sees the invitation after signing up with that email", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await invite(token, "Mona@Example.com");
    const mentor = await register(ctx.api, { email: "mona@example.com", role: "mentor" });

    const res = await ctx.api.get("/api/mentors/invitations").set(auth(mentor.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].applicant.email, "alice@example.com");
  });

  test("inviting an existing mentor account links it right away", async () => {
    const mentor = await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await invite(token, "mona@example.com");
    assert.equal(res.status, 201);
    assert.equal(res.body.mentor, mentor.user.id);
  });

  for (const email of ["not-an-email", "", undefined]) {
    test(`invalid mentor email (${JSON.stringify(email)}) returns 400`, async () => {
      const { token } = await register(ctx.api, { email: "alice@example.com" });
      const res = await invite(token, email);
      assert.equal(res.status, 400);
    });
  }

  test("inviting yourself returns 400", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await invite(token, "alice@example.com");
    assert.equal(res.status, 400);
  });

  test("inviting an applicant account returns 400", async () => {
    await register(ctx.api, { email: "bob@example.com" });
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await invite(token, "bob@example.com");
    assert.equal(res.status, 400);
    assert.match(res.body.error, /non-mentor account/);
  });

  test("re-inviting a mentor who already accepted returns 409", async () => {
    const { applicant } = await linkMentor(ctx.api);
    const res = await invite(applicant.token, "mona@example.com");
    assert.equal(res.status, 409);
  });

  test("re-inviting a pending mentor resends instead of creating a duplicate", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await invite(token, "mona@example.com");
    const again = await invite(token, "mona@example.com");
    assert.equal(again.status, 200);
    assert.equal(await MentorLink.countDocuments(), 1);
  });

  test("applicant's mentor list shows pending and accepted, not revoked", async () => {
    const { applicant, link } = await linkMentor(ctx.api);
    await invite(applicant.token, "second@example.com");
    let res = await ctx.api.get("/api/mentors").set(auth(applicant.token));
    assert.equal(res.body.length, 2);

    await ctx.api.delete(`/api/mentors/links/${link._id}`).set(auth(applicant.token));
    res = await ctx.api.get("/api/mentors").set(auth(applicant.token));
    assert.deepEqual(res.body.map((l) => l.mentorEmail), ["second@example.com"]);
  });
});

describe("FR-9 Accept, decline and read-only pipeline", () => {
  test("pipeline is blocked (403) before the mentor accepts", async () => {
    const { token, user } = await register(ctx.api, { email: "alice@example.com" });
    await invite(token, "mona@example.com");
    const mentor = await register(ctx.api, { email: "mona@example.com", role: "mentor" });

    const res = await ctx.api.get(`/api/mentors/applicants/${user.id}/pipeline`).set(auth(mentor.token));
    assert.equal(res.status, 403);
  });

  test("after accepting, the mentor sees the applicant in the roster and their pipeline", async () => {
    const { applicant, mentor } = await linkMentor(ctx.api);
    const a = await createApplication(ctx.api, applicant.token, { company: "A", deadline: "2099-01-01" });
    await createApplication(ctx.api, applicant.token, { company: "B" });
    await ctx.api.patch(`/api/applications/${a._id}/stage`).set(auth(applicant.token)).send({ stage: "Interview" });

    const roster = await ctx.api.get("/api/mentors/roster").set(auth(mentor.token));
    assert.deepEqual(roster.body.map((l) => l.applicant.email), ["alice@example.com"]);

    const res = await ctx.api
      .get(`/api/mentors/applicants/${applicant.user.id}/pipeline`)
      .set(auth(mentor.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.applications.length, 2);
    assert.equal(res.body.summary.total, 2);
    assert.equal(res.body.summary.stageCounts.Interview, 1);
    assert.equal(res.body.summary.stageCounts.Applied, 1);
    assert.deepEqual(res.body.summary.upcomingDeadlines.map((d) => d.company), ["A"]);
    assert.ok(res.body.summary.recentActivity.length >= 3);
  });

  test("the pipeline hides reminder settings from the mentor", async () => {
    const { applicant, mentor } = await linkMentor(ctx.api);
    await createApplication(ctx.api, applicant.token);
    const res = await ctx.api
      .get(`/api/mentors/applicants/${applicant.user.id}/pipeline`)
      .set(auth(mentor.token));
    assert.equal(res.body.applications[0].reminderEnabled, undefined);
  });

  test("declining removes the invitation and keeps the pipeline blocked", async () => {
    const { token, user } = await register(ctx.api, { email: "alice@example.com" });
    const inv = await invite(token, "mona@example.com");
    const mentor = await register(ctx.api, { email: "mona@example.com", role: "mentor" });

    const decline = await ctx.api.post(`/api/mentors/invitations/${inv.body._id}/decline`).set(auth(mentor.token));
    assert.equal(decline.status, 200);
    const list = await ctx.api.get("/api/mentors/invitations").set(auth(mentor.token));
    assert.equal(list.body.length, 0);
    const pipeline = await ctx.api.get(`/api/mentors/applicants/${user.id}/pipeline`).set(auth(mentor.token));
    assert.equal(pipeline.status, 403);
  });

  test("a different mentor cannot accept someone else's invitation", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const inv = await invite(token, "mona@example.com");
    await register(ctx.api, { email: "mona@example.com", role: "mentor" });
    const other = await register(ctx.api, { email: "other@example.com", role: "mentor" });

    const res = await ctx.api.post(`/api/mentors/invitations/${inv.body._id}/accept`).set(auth(other.token));
    assert.equal(res.status, 404);
  });

  test("a mentor cannot see an applicant who never invited them", async () => {
    const { mentor } = await linkMentor(ctx.api);
    const bob = await register(ctx.api, { email: "bob@example.com" });
    const res = await ctx.api.get(`/api/mentors/applicants/${bob.user.id}/pipeline`).set(auth(mentor.token));
    assert.equal(res.status, 403);
  });
});

describe("FR-9 Mentor cannot edit the applicant's applications", () => {
  async function setup() {
    const { applicant, mentor } = await linkMentor(ctx.api);
    const app = await createApplication(ctx.api, applicant.token, { company: "Original" });
    const note = await ctx.api.post(`/api/applications/${app._id}/notes`).set(auth(applicant.token)).send({ text: "Mine" });
    return { applicant, mentor, app, noteId: note.body._id };
  }

  async function unchanged(applicant, appId) {
    const res = await ctx.api.get(`/api/applications/${appId}`).set(auth(applicant.token));
    assert.equal(res.body.company, "Original");
    assert.equal(res.body.stage, "Applied");
    assert.equal(res.body.stageHistory.length, 1);
    assert.deepEqual(res.body.notes.map((n) => n.text), ["Mine"]);
  }

  test("cannot change the stage", async () => {
    const { applicant, mentor, app } = await setup();
    const res = await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(mentor.token)).send({ stage: "Offer" });
    assert.equal(res.status, 403);
    await unchanged(applicant, app._id);
  });

  test("cannot edit details", async () => {
    const { applicant, mentor, app } = await setup();
    const res = await ctx.api.patch(`/api/applications/${app._id}`).set(auth(mentor.token)).send({ company: "Changed" });
    assert.equal(res.status, 403);
    await unchanged(applicant, app._id);
  });

  test("cannot delete the application", async () => {
    const { applicant, mentor, app } = await setup();
    const res = await ctx.api.delete(`/api/applications/${app._id}`).set(auth(mentor.token));
    assert.equal(res.status, 403);
    await unchanged(applicant, app._id);
  });

  test("cannot add, edit or delete notes", async () => {
    const { applicant, mentor, app, noteId } = await setup();
    const add = await ctx.api.post(`/api/applications/${app._id}/notes`).set(auth(mentor.token)).send({ text: "Mentor note" });
    const edit = await ctx.api
      .patch(`/api/applications/${app._id}/notes/${noteId}`)
      .set(auth(mentor.token))
      .send({ text: "Changed" });
    const del = await ctx.api.delete(`/api/applications/${app._id}/notes/${noteId}`).set(auth(mentor.token));
    for (const res of [add, edit, del]) assert.equal(res.status, 403);
    await unchanged(applicant, app._id);
  });

  test("cannot create applications for the applicant", async () => {
    const { applicant, mentor } = await setup();
    const res = await ctx.api.post("/api/applications").set(auth(mentor.token)).send({ company: "X", position: "Y" });
    assert.equal(res.status, 403);
    const list = await ctx.api.get("/api/applications").set(auth(applicant.token));
    assert.equal(list.body.length, 1);
  });
});

describe("FR-9 Revoking access", () => {
  test("after revoke, the pipeline returns 403 right away", async () => {
    const { applicant, mentor, link } = await linkMentor(ctx.api);
    const revoke = await ctx.api.delete(`/api/mentors/links/${link._id}`).set(auth(applicant.token));
    assert.equal(revoke.status, 200);
    assert.equal(revoke.body.status, "revoked");

    const res = await ctx.api
      .get(`/api/mentors/applicants/${applicant.user.id}/pipeline`)
      .set(auth(mentor.token));
    assert.equal(res.status, 403);
  });

  test("revoke by mentor id works the same way", async () => {
    const { applicant, mentor } = await linkMentor(ctx.api);
    const revoke = await ctx.api.delete(`/api/mentors/share/${mentor.user.id}`).set(auth(applicant.token));
    assert.equal(revoke.status, 200);
    const roster = await ctx.api.get("/api/mentors/roster").set(auth(mentor.token));
    assert.equal(roster.body.length, 0);
  });

  test("an applicant cannot revoke someone else's link", async () => {
    const { link } = await linkMentor(ctx.api);
    const bob = await register(ctx.api, { email: "bob@example.com" });
    const res = await ctx.api.delete(`/api/mentors/links/${link._id}`).set(auth(bob.token));
    assert.equal(res.status, 404);
  });

  test("re-inviting after revoke reopens the same link as pending", async () => {
    const { applicant, link } = await linkMentor(ctx.api);
    await ctx.api.delete(`/api/mentors/links/${link._id}`).set(auth(applicant.token));
    const res = await invite(applicant.token, "mona@example.com");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "pending");
    assert.equal(res.body._id, link._id);
  });
});
