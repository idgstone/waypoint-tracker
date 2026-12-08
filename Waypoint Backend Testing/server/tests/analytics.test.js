// FR-7 Analytics: stage counts, funnel and conversion rates.
// Production plan row: "FR-7 Testing: Verify conversion-rate calculations against sample data"
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { computeFunnel } from "../src/routes/analytics.js";
import { useTestDatabase, register, createApplication, auth } from "./helpers.js";

const ctx = useTestDatabase(import.meta.url);

// Builds an application object the way the database stores it.
function app(...stages) {
  return { stage: stages[stages.length - 1], stageHistory: stages.map((stage) => ({ stage })) };
}

function counts(result) {
  return Object.fromEntries(result.funnel.map((f) => [f.stage, f.count]));
}

function rates(result) {
  return result.conversions.map((c) => c.rate);
}

describe("FR-7 computeFunnel with sample data", () => {
  // Sample data set used in the Test Plan:
  //   10 applications. 8 reached OA, 5 reached Interview, 2 got an Offer.
  const SAMPLE = [
    app("Applied"),
    app("Applied", "Rejected"),
    app("Applied", "Online Assessment"),
    app("Applied", "Online Assessment", "Rejected"),
    app("Applied", "Online Assessment", "Rejected"),
    app("Applied", "Online Assessment", "Interview"),
    app("Applied", "Online Assessment", "Interview", "Rejected"),
    app("Applied", "Online Assessment", "Interview", "Rejected"),
    app("Applied", "Online Assessment", "Interview", "Offer"),
    app("Applied", "Online Assessment", "Interview", "Offer"),
  ];

  test("counts how many applications reached each stage", () => {
    assert.deepEqual(counts(computeFunnel(SAMPLE)), {
      Applied: 10,
      "Online Assessment": 8,
      Interview: 5,
      Offer: 2,
    });
  });

  test("conversion rates: 8/10, 5/8, 2/5", () => {
    const result = computeFunnel(SAMPLE);
    assert.deepEqual(rates(result), [0.8, 0.625, 0.4]);
    assert.deepEqual(
      result.conversions.map((c) => `${c.from} -> ${c.to}`),
      ["Applied -> Online Assessment", "Online Assessment -> Interview", "Interview -> Offer"]
    );
  });

  test("rates are rounded to 4 decimal places (2/3 = 0.6667)", () => {
    const result = computeFunnel([
      app("Applied", "Online Assessment"),
      app("Applied", "Online Assessment"),
      app("Applied"),
    ]);
    assert.equal(result.conversions[0].rate, 0.6667);
  });

  test("a skipped stage still counts as passed (Applied to Interview)", () => {
    const result = computeFunnel([app("Applied", "Interview")]);
    assert.deepEqual(counts(result), { Applied: 1, "Online Assessment": 1, Interview: 1, Offer: 0 });
  });

  test("rejected after an interview still counts as reaching Interview", () => {
    const result = computeFunnel([app("Applied", "Online Assessment", "Interview", "Rejected")]);
    assert.equal(counts(result).Interview, 1);
    assert.equal(counts(result).Offer, 0);
  });

  test("moving back to an earlier stage keeps the furthest stage reached", () => {
    const result = computeFunnel([app("Applied", "Interview", "Online Assessment")]);
    assert.equal(counts(result).Interview, 1);
  });

  test("no applications: all counts 0 and rates 0 (no divide by zero)", () => {
    const result = computeFunnel([]);
    assert.deepEqual(counts(result), { Applied: 0, "Online Assessment": 0, Interview: 0, Offer: 0 });
    assert.deepEqual(rates(result), [0, 0, 0]);
  });

  test("an application with no history uses its current stage", () => {
    const result = computeFunnel([{ stage: "Interview", stageHistory: [] }]);
    assert.equal(counts(result).Interview, 1);
  });
});

describe("FR-7 GET /api/analytics", () => {
  async function move(token, id, ...stages) {
    for (const stage of stages) {
      await ctx.api.patch(`/api/applications/${id}/stage`).set(auth(token)).send({ stage });
    }
  }

  test("matches the sample: stage counts are current, funnel is reached", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const a = await createApplication(ctx.api, token, { company: "A" });
    const b = await createApplication(ctx.api, token, { company: "B" });
    const c = await createApplication(ctx.api, token, { company: "C" });
    const d = await createApplication(ctx.api, token, { company: "D" });
    await createApplication(ctx.api, token, { company: "E" });
    await move(token, a._id, "Online Assessment", "Interview", "Offer");
    await move(token, b._id, "Online Assessment", "Interview", "Rejected");
    await move(token, c._id, "Online Assessment");
    await move(token, d._id, "Online Assessment", "Rejected");

    const res = await ctx.api.get("/api/analytics").set(auth(token));
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 5);
    assert.deepEqual(res.body.stageCounts, {
      Applied: 1,
      "Online Assessment": 1,
      Interview: 0,
      Offer: 1,
      Rejected: 2,
    });
    assert.deepEqual(counts(res.body), { Applied: 5, "Online Assessment": 4, Interview: 2, Offer: 1 });
    assert.deepEqual(rates(res.body), [0.8, 0.5, 0.5]);
  });

  test("only counts the caller's own applications", async () => {
    const { token: alice } = await register(ctx.api, { email: "alice@example.com" });
    const { token: bob } = await register(ctx.api, { email: "bob@example.com" });
    await createApplication(ctx.api, alice);
    await createApplication(ctx.api, bob);
    await createApplication(ctx.api, bob);

    const res = await ctx.api.get("/api/analytics").set(auth(alice));
    assert.equal(res.body.total, 1);
  });

  test("empty account: total 0", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.get("/api/analytics").set(auth(token));
    assert.equal(res.body.total, 0);
    assert.deepEqual(rates(res.body), [0, 0, 0]);
  });

  test("date range filters by dateApplied, and 'to' includes that whole day", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await createApplication(ctx.api, token, { company: "Aug", dateApplied: "2026-08-31T12:00:00Z" });
    await createApplication(ctx.api, token, { company: "Sep1", dateApplied: "2026-09-01T00:00:00Z" });
    await createApplication(ctx.api, token, { company: "Sep30", dateApplied: "2026-09-30T23:30:00Z" });
    await createApplication(ctx.api, token, { company: "Oct", dateApplied: "2026-10-01T00:00:00Z" });

    const res = await ctx.api.get("/api/analytics?from=2026-09-01&to=2026-09-30").set(auth(token));
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 2);
  });

  test("from-only and to-only filters work", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    await createApplication(ctx.api, token, { dateApplied: "2026-08-15" });
    await createApplication(ctx.api, token, { dateApplied: "2026-10-15" });

    const fromOnly = await ctx.api.get("/api/analytics?from=2026-09-01").set(auth(token));
    const toOnly = await ctx.api.get("/api/analytics?to=2026-09-01").set(auth(token));
    assert.equal(fromOnly.body.total, 1);
    assert.equal(toOnly.body.total, 1);
  });

  test("invalid date returns 400", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.get("/api/analytics?from=yesterday").set(auth(token));
    assert.equal(res.status, 400);
  });

  test("from after to returns 400", async () => {
    const { token } = await register(ctx.api, { email: "alice@example.com" });
    const res = await ctx.api.get("/api/analytics?from=2026-10-01&to=2026-09-01").set(auth(token));
    assert.equal(res.status, 400);
    assert.match(res.body.error, /from must be on or before to/);
  });
});
