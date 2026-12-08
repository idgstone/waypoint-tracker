// FR-5 Notes: add / edit / delete free-text notes on an application
// Production plan row: "FR-5 Testing: Test notes CRUD (add/edit/delete)"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { useTestDatabase, register, createApplication, auth, missingId } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

async function setup() {
  const { token } = await register(ctx.api, { email: "alice@example.com" });
  const app = await createApplication(ctx.api, token);
  return { token, appId: app._id };
}

describe("FR-5 Notes CRUD", () => {
  test("add a note returns 201 with an id, trimmed text and a timestamp", async () => {
    const { token, appId } = await setup();
    const res = await ctx.api
      .post(`/api/applications/${appId}/notes`)
      .set(auth(token))
      .send({ text: "  Recruiter: Jane D.  " });

    assert.equal(res.status, 201);
    assert.ok(res.body._id);
    assert.equal(res.body.text, "Recruiter: Jane D.");
    assert.ok(res.body.createdAt);
  });

  test("notes are saved on the application", async () => {
    const { token, appId } = await setup();
    await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "First" });
    await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Second" });
    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(token));
    assert.deepEqual(app.body.notes.map((n) => n.text), ["First", "Second"]);
  });

  test("blank note text returns 400", async () => {
    const { token, appId } = await setup();
    for (const text of ["", "   ", undefined]) {
      const res = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text });
      assert.equal(res.status, 400, `text=${JSON.stringify(text)}`);
      assert.match(res.body.error, /Note text is required/);
    }
  });

  test("edit a note changes only that note", async () => {
    const { token, appId } = await setup();
    const first = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Keep me" });
    const second = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Old text" });

    const res = await ctx.api
      .patch(`/api/applications/${appId}/notes/${second.body._id}`)
      .set(auth(token))
      .send({ text: "New text" });
    assert.equal(res.status, 200);
    assert.equal(res.body.text, "New text");

    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(token));
    const byId = Object.fromEntries(app.body.notes.map((n) => [n._id, n.text]));
    assert.equal(byId[first.body._id], "Keep me");
    assert.equal(byId[second.body._id], "New text");
  });

  test("edit with blank text returns 400 and keeps the old text", async () => {
    const { token, appId } = await setup();
    const note = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Original" });
    const res = await ctx.api
      .patch(`/api/applications/${appId}/notes/${note.body._id}`)
      .set(auth(token))
      .send({ text: " " });
    assert.equal(res.status, 400);
    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(token));
    assert.equal(app.body.notes[0].text, "Original");
  });

  test("delete a note returns 204 and removes only that note", async () => {
    const { token, appId } = await setup();
    const keep = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Keep" });
    const drop = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(token)).send({ text: "Drop" });

    const res = await ctx.api.delete(`/api/applications/${appId}/notes/${drop.body._id}`).set(auth(token));
    assert.equal(res.status, 204);

    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(token));
    assert.deepEqual(app.body.notes.map((n) => n._id), [keep.body._id]);
  });

  test("editing or deleting a note that does not exist returns 404", async () => {
    const { token, appId } = await setup();
    const edit = await ctx.api
      .patch(`/api/applications/${appId}/notes/${missingId()}`)
      .set(auth(token))
      .send({ text: "x" });
    const del = await ctx.api.delete(`/api/applications/${appId}/notes/${missingId()}`).set(auth(token));
    assert.equal(edit.status, 404);
    assert.equal(del.status, 404);
  });

  test("a note on another user's application returns 404 and is not saved", async () => {
    const { token: aliceToken, appId } = await setup();
    const { token: bobToken } = await register(ctx.api, { email: "bob@example.com" });

    const res = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(bobToken)).send({ text: "Sneaky" });
    assert.equal(res.status, 404);

    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(aliceToken));
    assert.equal(app.body.notes.length, 0);
  });

  test("another user cannot edit or delete my note", async () => {
    const { token: aliceToken, appId } = await setup();
    const note = await ctx.api.post(`/api/applications/${appId}/notes`).set(auth(aliceToken)).send({ text: "Mine" });
    const { token: bobToken } = await register(ctx.api, { email: "bob@example.com" });

    const edit = await ctx.api
      .patch(`/api/applications/${appId}/notes/${note.body._id}`)
      .set(auth(bobToken))
      .send({ text: "Changed" });
    const del = await ctx.api.delete(`/api/applications/${appId}/notes/${note.body._id}`).set(auth(bobToken));
    assert.equal(edit.status, 404);
    assert.equal(del.status, 404);

    const app = await ctx.api.get(`/api/applications/${appId}`).set(auth(aliceToken));
    assert.equal(app.body.notes[0].text, "Mine");
  });
});
