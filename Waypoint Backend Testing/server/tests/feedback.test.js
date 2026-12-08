// FR-10 Mentor feedback on an application
// Production plan row: "FR-10 Testing: Test feedback is visible to the applicant"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import Feedback from "../src/models/Feedback.js";
import { useTestDatabase, register, createApplication, linkMentor, auth, missingId } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

async function setup() {
  const { applicant, mentor, link } = await linkMentor(ctx.api);
  const app = await createApplication(ctx.api, applicant.token);
  return { applicant, mentor, link, appId: app._id };
}

function post(token, appId, comment) {
  return ctx.api.post(`/api/applications/${appId}/feedback`).set(auth(token)).send({ comment });
}

describe("FR-10 Feedback is visible to the applicant", () => {
  test("mentor posts feedback: 201 with trimmed comment and a timestamp", async () => {
    const { mentor, appId } = await setup();
    const res = await post(mentor.token, appId, "  Tailor your resume to the job.  ");
    assert.equal(res.status, 201);
    assert.equal(res.body.comment, "Tailor your resume to the job.");
    assert.equal(res.body.mentorId, mentor.user.id);
    assert.ok(res.body.createdAt);
  });

  test("the applicant sees the feedback with the mentor's name and email", async () => {
    const { applicant, mentor, appId } = await setup();
    await post(mentor.token, appId, "Good luck in the interview!");

    const res = await ctx.api.get(`/api/applications/${appId}/feedback`).set(auth(applicant.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].comment, "Good luck in the interview!");
    assert.equal(res.body[0].mentorId.name, "Mona Mentor");
    assert.equal(res.body[0].mentorId.email, "mona@example.com");
    assert.equal(res.body[0].mentorId.passwordHash, undefined);
  });

  test("feedback is listed newest first", async () => {
    const { applicant, mentor, appId } = await setup();
    await post(mentor.token, appId, "First");
    await new Promise((r) => setTimeout(r, 15));
    await post(mentor.token, appId, "Second");

    const res = await ctx.api.get(`/api/applications/${appId}/feedback`).set(auth(applicant.token));
    assert.deepEqual(res.body.map((f) => f.comment), ["Second", "First"]);
  });

  test("the linked mentor can also read earlier feedback", async () => {
    const { mentor, appId } = await setup();
    await post(mentor.token, appId, "Earlier comment");
    const res = await ctx.api.get(`/api/applications/${appId}/feedback`).set(auth(mentor.token));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
  });

  test("feedback only shows on the application it was left on", async () => {
    const { applicant, mentor, appId } = await setup();
    const other = await createApplication(ctx.api, applicant.token, { company: "Other" });
    await post(mentor.token, appId, "For the first one");

    const res = await ctx.api.get(`/api/applications/${other._id}/feedback`).set(auth(applicant.token));
    assert.deepEqual(res.body, []);
  });
});

describe("FR-10 Who can post and read", () => {
  test("blank comment returns 400", async () => {
    const { mentor, appId } = await setup();
    for (const comment of ["", "   ", undefined]) {
      const res = await post(mentor.token, appId, comment);
      assert.equal(res.status, 400, `comment=${JSON.stringify(comment)}`);
    }
    assert.equal(await Feedback.countDocuments(), 0);
  });

  test("the applicant cannot post mentor feedback (403)", async () => {
    const { applicant, appId } = await setup();
    const res = await post(applicant.token, appId, "Self praise");
    assert.equal(res.status, 403);
  });

  test("a mentor with no link to the applicant cannot post (403) or read (404)", async () => {
    const { appId } = await setup();
    const stranger = await register(ctx.api, { email: "stranger@example.com", role: "mentor" });
    const write = await post(stranger.token, appId, "Hi");
    const read = await ctx.api.get(`/api/applications/${appId}/feedback`).set(auth(stranger.token));
    assert.equal(write.status, 403);
    assert.equal(read.status, 404);
  });

  test("after access is revoked, the mentor can no longer post", async () => {
    const { applicant, mentor, link, appId } = await setup();
    await ctx.api.delete(`/api/mentors/links/${link._id}`).set(auth(applicant.token));
    const res = await post(mentor.token, appId, "Still here?");
    assert.equal(res.status, 403);
    assert.match(res.body.error, /no longer have access/);
  });

  test("feedback on an application that does not exist returns 404", async () => {
    const { mentor } = await setup();
    const res = await post(mentor.token, missingId(), "Hello");
    assert.equal(res.status, 404);
  });

  test("deleting an application also deletes its feedback", async () => {
    const { applicant, mentor, appId } = await setup();
    await post(mentor.token, appId, "Will be removed");
    await ctx.api.delete(`/api/applications/${appId}`).set(auth(applicant.token));
    assert.equal(await Feedback.countDocuments({ applicationId: appId }), 0);
  });
});
