// FR-6 Deadline reminders: the hourly job, tested with a mocked clock.
// Production plan row: "FR-6 Testing: Test reminder scheduling logic (mocked time trigger)"
//
// checkAndSendDeadlineReminders(now) takes the current time as an argument,
// so each test passes its own "now" instead of waiting for real hours.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { checkAndSendDeadlineReminders } from "../src/lib/reminderJob.js";
import Application from "../src/models/Application.js";
import User from "../src/models/User.js";
import { useTestDatabase, register, createApplication, auth, sentEmails } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-11-20T12:00:00.000Z"); // fixed "current time" for every test

function at(hoursFromNow) {
  return new Date(NOW.getTime() + hoursFromNow * HOUR);
}

async function aliceWithDeadline(hoursFromNow, extra = {}) {
  const { token } = await register(ctx.api, { name: "Alice", email: "alice@example.com" });
  const app = await createApplication(ctx.api, token, {
    company: "Jane Street",
    deadline: at(hoursFromNow).toISOString(),
    ...extra,
  });
  return { token, app };
}

describe("FR-6 Which deadlines get a reminder", () => {
  test("deadline 3 hours away: one email to the owner", async () => {
    await aliceWithDeadline(3);
    const results = await checkAndSendDeadlineReminders(NOW);

    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, "alice@example.com");
    assert.match(sentEmails[0].subject, /Jane Street/);
    assert.equal(results[0].sent, true);
  });

  test("deadline exactly 24 hours away is inside the window", async () => {
    await aliceWithDeadline(24);
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 1);
  });

  test("deadline 25 hours away is too early: no email yet", async () => {
    await aliceWithDeadline(25);
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  test("deadline already passed: no email", async () => {
    await aliceWithDeadline(-1);
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  test("application without a deadline: no email", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await createApplication(ctx.api, token);
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  test("mocked clock: a deadline enters the window as time passes", async () => {
    await aliceWithDeadline(30);

    await checkAndSendDeadlineReminders(NOW); // 30h before: too early
    assert.equal(sentEmails.length, 0);

    await checkAndSendDeadlineReminders(at(5)); // 25h before: still too early
    assert.equal(sentEmails.length, 0);

    await checkAndSendDeadlineReminders(at(7)); // 23h before: send
    assert.equal(sentEmails.length, 1);
  });
});

describe("FR-6 Sends once per deadline", () => {
  test("hourly runs after the first send do not send again", async () => {
    await aliceWithDeadline(10);
    for (let h = 0; h < 5; h++) await checkAndSendDeadlineReminders(at(h));
    assert.equal(sentEmails.length, 1);
  });

  test("changing the deadline makes it eligible again", async () => {
    const { token, app } = await aliceWithDeadline(10);
    await checkAndSendDeadlineReminders(NOW);

    await ctx.api.patch(`/api/applications/${app._id}`).set(auth(token)).send({ deadline: at(12).toISOString() });
    await checkAndSendDeadlineReminders(at(1));
    assert.equal(sentEmails.length, 2);
  });

  test("the reminded deadline is recorded on the application", async () => {
    const { app } = await aliceWithDeadline(10);
    await checkAndSendDeadlineReminders(NOW);
    const saved = await Application.findById(app._id);
    assert.equal(saved.reminderSentFor.getTime(), at(10).getTime());
  });

  test("if sending fails, nothing is recorded so the next run retries", async () => {
    const { app } = await aliceWithDeadline(10);
    const original = process.env.EMAIL_SERVICE_API_KEY;
    delete process.env.EMAIL_SERVICE_API_KEY; // the email service then skips sending
    try {
      const results = await checkAndSendDeadlineReminders(NOW);
      assert.equal(results[0].sent, false);
    } finally {
      process.env.EMAIL_SERVICE_API_KEY = original;
    }
    const saved = await Application.findById(app._id);
    assert.equal(saved.reminderSentFor, null);

    await checkAndSendDeadlineReminders(at(1));
    assert.equal(sentEmails.length, 1);
  });
});

describe("FR-6 Opt-outs and closed applications", () => {
  test("per-application opt-out (reminderEnabled: false): no email", async () => {
    await aliceWithDeadline(3, { reminderEnabled: false });
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  test("user-level opt-out in Settings: no email", async () => {
    const { token } = await aliceWithDeadline(3);
    const res = await ctx.api
      .patch("/api/settings")
      .set(auth(token))
      .send({ notificationPreferences: { deadlineReminders: false } });
    assert.equal(res.status, 200);

    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  for (const stage of ["Offer", "Rejected"]) {
    test(`closed application (${stage}): no email`, async () => {
      const { token, app } = await aliceWithDeadline(3);
      await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage });
      await checkAndSendDeadlineReminders(NOW);
      assert.equal(sentEmails.length, 0);
    });
  }

  test("an open later stage (Interview) still gets a reminder", async () => {
    const { token, app } = await aliceWithDeadline(3);
    await ctx.api.patch(`/api/applications/${app._id}/stage`).set(auth(token)).send({ stage: "Interview" });
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 1);
  });

  test("disabled account: no email", async () => {
    await aliceWithDeadline(3);
    await User.updateOne({ email: "alice@example.com" }, { disabled: true });
    await checkAndSendDeadlineReminders(NOW);
    assert.equal(sentEmails.length, 0);
  });

  test("each user only gets emails for their own deadlines", async () => {
    await aliceWithDeadline(3);
    const { token: bob } = await register(ctx.api, { email: "bob@example.com" });
    await createApplication(ctx.api, bob, { company: "Bob Co", deadline: at(48).toISOString() });

    await checkAndSendDeadlineReminders(NOW);
    assert.deepEqual(sentEmails.map((e) => e.to), ["alice@example.com"]);
  });
});
