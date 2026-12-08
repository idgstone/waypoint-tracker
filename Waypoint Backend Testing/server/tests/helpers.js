/**
 * Shared setup for the backend unit tests (npm test).
 *
 * Database:
 *   - By default each test file starts its own throwaway in-memory MongoDB
 *     (mongodb-memory-server). The first run downloads a MongoDB binary,
 *     so it can take a minute.
 *   - Set TEST_MONGODB_URI to use an existing server instead (local MongoDB,
 *     Atlas, FerretDB). Each test file then uses its own database, named
 *     waypoint_test_<file>_<pid>, and drops it when done. Real data is never
 *     touched.
 *
 * Email: outgoing SendGrid calls are intercepted and recorded in
 * `sentEmails`; nothing is actually sent.
 */
import { after, before, beforeEach } from "node:test";
import path from "node:path";
import mongoose from "mongoose";
import request from "supertest";

import { createApp } from "../src/app.js";
import { UserFactory } from "../src/lib/userFactory.js";
import User from "../src/models/User.js";
import Application from "../src/models/Application.js";
import MentorLink from "../src/models/MentorLink.js";
import Feedback from "../src/models/Feedback.js";

process.env.JWT_SECRET ||= "unit-test-secret";
process.env.SESSION_INACTIVITY_MINUTES ||= "30";
// A fake key turns sending on; the fetch stub below catches every request.
process.env.EMAIL_SERVICE_API_KEY = "unit-test-key";

// Keep test output readable: the app logs stage changes and email skips.
console.log = () => {};
console.warn = () => {};

// --- intercept outgoing email ---
export const sentEmails = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).includes("api.sendgrid.com")) {
    const body = JSON.parse(opts.body);
    sentEmails.push({ to: body.personalizations[0].to[0].email, subject: body.subject });
    return new Response(null, { status: 202 });
  }
  return realFetch(url, opts);
};

export const PASSWORD = "Password1";

/**
 * Call once at the top of every test file. Connects to a fresh database
 * before the file's tests, empties every collection before each test, and
 * cleans up after the file. Returns an object whose `api` property is a
 * supertest client for the app.
 */
export function useTestDatabase(testFileUrl) {
  const ctx = { api: null };
  let memoryServer = null;
  const fileName = path.basename(new URL(testFileUrl).pathname, ".test.js");

  before(async () => {
    let uri = process.env.TEST_MONGODB_URI;
    if (!uri) {
      const { MongoMemoryServer } = await import("mongodb-memory-server-core");
      memoryServer = await MongoMemoryServer.create();
      uri = memoryServer.getUri();
    }
    mongoose.set("strictQuery", true);
    await mongoose.connect(uri, { dbName: `waypoint_test_${fileName}_${process.pid}` });
    await mongoose.connection.db.dropDatabase();
    await Promise.all([User.init(), Application.init(), MentorLink.init(), Feedback.init()]);
    ctx.api = request(createApp());
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    await Promise.all([
      User.deleteMany({}),
      Application.deleteMany({}),
      MentorLink.deleteMany({}),
      Feedback.deleteMany({}),
    ]);
  });

  after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
    if (memoryServer) await memoryServer.stop();
  });

  return ctx;
}

/** Registers an applicant or mentor through the API. Returns { token, user }. */
export async function register(api, { name = "Test User", email, password = PASSWORD, role } = {}) {
  const res = await api
    .post("/api/auth/register")
    .send({ name, email, password, ...(role ? { role } : {}) });
  if (res.status !== 201) {
    throw new Error(`register failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

/** Admins cannot self-register, so they are created like createAdmin.js does. */
export async function createAdmin(api, email = "admin@example.com") {
  await UserFactory.create("admin", { name: "Admin", email, password: PASSWORD });
  const res = await api.post("/api/auth/login").send({ email, password: PASSWORD });
  return res.body;
}

/** Creates an application for the given applicant token. Returns the saved document. */
export async function createApplication(api, token, fields = {}) {
  const res = await api
    .post("/api/applications")
    .set(auth(token))
    .send({ company: "Acme", position: "Software Engineer Intern", ...fields });
  if (res.status !== 201) {
    throw new Error(`create application failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

/**
 * Sets up an applicant with an accepted mentor link.
 * Returns { applicant, mentor, link } where applicant and mentor are { token, user }.
 */
export async function linkMentor(api) {
  const applicant = await register(api, { name: "Alice Applicant", email: "alice@example.com" });
  const mentor = await register(api, { name: "Mona Mentor", email: "mona@example.com", role: "mentor" });
  const invite = await api
    .post("/api/mentors/invite")
    .set(auth(applicant.token))
    .send({ mentorEmail: "mona@example.com" });
  const accept = await api.post(`/api/mentors/invitations/${invite.body._id}/accept`).set(auth(mentor.token));
  if (accept.status !== 200) {
    throw new Error(`mentor accept failed (${accept.status}): ${JSON.stringify(accept.body)}`);
  }
  return { applicant, mentor, link: accept.body };
}

export function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

/** A valid-looking ObjectId that does not exist in the database. */
export function missingId() {
  return new mongoose.Types.ObjectId().toString();
}
