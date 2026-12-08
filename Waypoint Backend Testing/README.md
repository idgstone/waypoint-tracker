# Waypoint

An application-tracking platform for job and internship seekers, built for CSCE 3444 (Software Engineering) at the University of North Texas.

Waypoint centralizes a user's job/internship applications into a single Kanban-style pipeline (Applied → Online Assessment → Interview → Offer/Rejected), with a secondary Mentor role that can view a linked applicant's pipeline and leave feedback.

## Team — Group 8

| Name | Role |
|---|---|
| Dung Nguyen | Backend |
| Mairesse Nkundizanye | Frontend |
| Oguz M. | Testing / QA + Non-Functional Requirements |
| Michael | Backend Support |

## Tech Stack

- **Frontend:** React
- **Backend:** Node.js, Express
- **Database:** MongoDB
- **Email:** Transactional email service (e.g., SendGrid/AWS SES) for deadline reminders

This is the **MERN** stack — chosen to keep the team working in a single language (JavaScript) across the frontend and backend.

## Project Structure

```
waypoint-tracker/
├── client/          # React frontend
├── server/          # Node/Express API
├── README.md
└── .gitignore
```

## Getting Started

### Prerequisites
- Node.js (v18+)
- npm
- A MongoDB connection (local or Atlas)

### Setup

```bash
# Clone the repo
git clone https://github.com/<your-username>/waypoint-tracker.git
cd waypoint-tracker

# Install server dependencies
cd server
npm install
npm run dev

# In a separate terminal, install client dependencies
cd client
npm install
npm run dev
```

The API runs on `http://localhost:5000` by default; the client runs on `http://localhost:5173` (Vite dev server).

### Running the backend tests

```bash
cd server
npm install
npm test
```

`npm test` runs the unit tests in `server/tests/` (one file per FR group). Each
test file starts its own throwaway in-memory MongoDB, so no `.env` or Atlas
connection is needed. The first run downloads a MongoDB binary and can take a
minute. Emails are intercepted, so nothing is really sent.

To run against an existing MongoDB server instead, set `TEST_MONGODB_URI`
(PowerShell: `$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017/'`). Each test
file uses its own `waypoint_test_*` database and drops it afterwards.

Use real MongoDB (local, Atlas or in-memory) for tests. FerretDB 1.x ignores
`$pull` with a condition, so deleting a note returns 204 there but the note
stays, and the notes test fails.

`npm run smoke` (end-to-end, 59 checks) still works as before and needs
`MONGODB_URI` in `server/.env`.

## Documentation

- **Software Requirements Specification (SRS):** see project Information Sheet
- **UI Design / Wireframes:** see project Information Sheet
- **Production Plan:** see project Information Sheet

## Course

CSCE 3444 — Software Engineering, University of North Texas
Instructor: Prof. Hadiseh Gooran

## Frontend navigation and optional previews

Successful sign-in replaces the login URL with the role dashboard: Applicant
`/board`, Mentor `/mentor/students`, or Administrator `/admin/users`. Header
navigation uses the History API; refresh restores the session before resolving
protected routes. Production hosting must serve `client/dist/index.html` for
frontend deep links (and keep `/api` routed to the backend).

Landing-page previews are hidden by default, including in development. To opt in
for a local development session only, start Vite from `client/` in PowerShell:

```powershell
$env:VITE_ENABLE_PREVIEWS = 'true'
npm run dev
```

Stop Vite and remove the opt-in with `Remove-Item Env:VITE_ENABLE_PREVIEWS` before
restarting for a clean demo. Production builds never enable preview entry points,
even if the variable is set. Preview fixtures and browser storage remain separate
from authenticated records.

## Deployment

- **API**: Render web service, root directory `server`, build `npm install`,
  start `npm start`. Environment: `MONGODB_URI`, `JWT_SECRET`,
  `CLIENT_URL` (the Vercel URL), optional `EMAIL_SERVICE_API_KEY` and
  `EMAIL_FROM_ADDRESS`. Atlas Network Access must allow `0.0.0.0/0`
  because Render's outbound IPs change.
- **Client**: Vercel project, root directory `client` (Vite preset).
  `client/vercel.json` forwards `/api/*` to the Render API, so the client
  keeps calling `/api` exactly as in development. If the Render URL is
  not `waypoint-api-0sfj.onrender.com`, update it in `client/vercel.json`.
- The free Render plan sleeps after ~15 minutes idle; the first request
  afterwards takes up to a minute. Open `<api-url>/api/health` before a demo.
