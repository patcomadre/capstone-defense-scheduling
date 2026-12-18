# 1. Capstone Defense Scheduling System

Schedules capstone defenses without booking panelists who are in class or at another defense.

**Live URL:** https://capstone-defense-scheduling.onrender.com · **Architecture:** `/architecture` ([docs/architecture.html](docs/architecture.html)) · **Before/after:** `/compare.html`

ELEC3 Case Study CS-05 · BSIT IV · Pangasinan State University · SY 2026-2027

---

## 2. Problem statement, objectives and intended users

**Problem.** Coordinators schedule defenses by hand. They often book panelists who already have classes or another defense, and they double-book rooms.

**Objectives**
1. Let panelists record when they are free, so the system knows when they have classes.
2. Check every new or edited defense automatically against panelist availability, other defenses, the room, the group and Philippine public holidays.
3. Assign rooms and a three-member panel without conflicts.
4. Publish schedules to students and panelists only when the coordinator is ready.
5. Give each panelist a printable schedule and a calendar (.ics) file.

**Intended users**

| Role | What they do |
|---|---|
| Admin / Coordinator | Manage rooms, student groups and availability; create, edit, publish and delete defenses; print any panelist's schedule |
| Panelist | Submit availability windows; view, print and download their published defenses |
| Student | Sign up and view published defense schedules |

## 3. Features

| Feature | Where |
|---|---|
| Panelist availability entry (with overlap check) | Availability page · `POST /api/availability` |
| Automatic conflict checking: availability, panelist, room, group and holiday | `src/services/scheduling.service.js` |
| Automatic panel of 3, least-busy first; manual change for drafts | `pickPanelists()` · Manage panelists button |
| Room assignment with double-booking check | `checkRoom()` |
| Schedule publishing (draft → published) | Publish button · `PATCH /api/defenses/:id/publish` |
| Printable schedule per panelist + .ics calendar | Printable schedule page · `GET /api/my-schedule.ics` |
| Colour coding by room (one colour per room, like Google Calendar) on the dashboard list, Defense Schedules table, printable schedule and email; status stays a separate badge | `public/js/room-colors.js` |
| Email my schedule (PDF and .ics attached) to the address on the account | Send to my email button · `POST /api/my-schedule/email` (Brevo, Gmail SMTP or Resend) |
| Printable schedule as a colour-coded PDF (A4 landscape, made on the server with PDFKit) | Download PDF button · `GET /api/my-schedule.pdf` · `GET /api/panelists/:id/schedule.pdf` |
| Philippine holidays from Nager.Date | Dashboard · `GET /api/holidays` |
| Sign-up for panelists and students | Login page → Create an account |

| Dashboard | Defense schedules |
|---|---|
| ![Dashboard](public/compare/after-dashboard-desktop.jpg) | ![Defense schedules](public/compare/after-schedules-desktop.jpg) |
| **Conflict check refusing a slot with no available panelists** | **Printable schedule per panelist** |
| ![Create defense conflict](public/compare/after-create-defense-conflict.jpg) | ![Printable schedule](public/compare/after-printable-schedule.jpg) |

Phone layout: ![Phone dashboard](public/compare/after-dashboard-phone.jpg)

## 4. Tech stack

| Part | Choice |
|---|---|
| Language / runtime | JavaScript, Node.js 22+ (ES Modules) |
| Framework | Express 4 |
| Database | PostgreSQL 14+ via `pg` |
| Frontend | HTML, vanilla JS, Tailwind CSS (CDN) and `public/css/style.css` |
| npm packages | express, pg, bcryptjs, jsonwebtoken, express-validator, helmet, cors, dotenv, pdfkit (schedule PDF), nodemailer (Gmail) |
| Testing | Node.js built-in test runner (`node:test`, `node:assert`) |
| Hosting | Render (planned) |

## 5. System architecture

See [docs/architecture.html](docs/architecture.html), also served at `/architecture`.

```
Users (coordinator, panelist, student)
   │ HTTPS
Frontend  public/index.html + js/app.js
   │ fetch · JSON · Bearer JWT
Backend   Express: middleware → routes → services → utils
   │ SQL (pg)                     │ HTTPS fetch (5 s timeout, 24 h cache)
PostgreSQL                        Nager.Date holiday API
```

**Not built yet / limits**

- Two coordinators saving the same slot at the same instant are guarded by row locks only. A PostgreSQL exclusion constraint would make this airtight.
- No password reset or email notices yet (planned: Resend or Brevo).

## 6. Course topics map

| Syllabus topic | File and function |
|---|---|
| Variables, data types, operators, conditionals, loops, arrays, objects | `src/utils/conflicts.js` (`timeToMinutes`, `overlaps`, `findConflicts`); `src/db/seed.js` (`main` loops) |
| Functions, arrow functions, string/array/object methods | `src/utils/conflicts.js` (`pickPanelists`: `sort`, `slice`, `map`; `isCoveredByAvailability`: `some`); `src/services/ics.service.js` (`buildIcs`) |
| Callback functions | `src/middleware/logger.js`: `fs.mkdir` / `fs.appendFile` callbacks and `logEvents.on(...)` EventEmitter listeners; array callbacks across `src/utils/conflicts.js` |
| Sync vs async, non-blocking | Async: database calls in `scheduling.service.js`, the holiday fetch and non-blocking log writes in `logger.js`. Sync: the pure helpers in `conflicts.js`, which only do small in-memory math |
| Promises: `.then/.catch/.finally`, async/await | `.then().catch().finally()` chain in `src/services/holidays.service.js` (`getPhHolidays`); async/await in `findHoliday`, all routes and services |
| Error handling: throw, try/catch/finally, async errors | `src/utils/errors.js` (`AppError`, `toHttpError`); `withTransaction()` try/catch/finally in `scheduling.service.js`; `src/middleware/error-handler.js` (single JSON error handler) |
| ES Modules (CommonJS awareness) | `"type": "module"` in `package.json`; `import`/`export` in every file. CommonJS would use `require`/`module.exports` |
| npm and package.json | `package.json` scripts: `prestart`, `start`, `dev`, `test`, `seed`, `db:setup` |
| Built-in modules | `fs`, `path`, `events`, `crypto` (`randomUUID` in `logger.js`, `createHash` in `ics.service.js`), `url` (`fileURLToPath` in `app.js`) |
| Web server, HTTP methods, REST, JSON | `src/app.js`, `src/routes/api.routes.js` (GET, POST, PUT, PATCH, DELETE) |
| Middleware: built-in, custom, third-party, error | `express.json()`; `requestLogger`, `authenticate`, `authorize`, `validate`; `helmet`, `cors`; `errorHandler` (`src/app.js`) |
| Git and GitHub | This repository (section 16, Contributors) |

## 7. RESTful API

All responses are JSON. Errors always look like `{ "error": "message" }` (validation errors also include `fields`). Send `Authorization: Bearer <token>` on every route except health, register and login.

| Method | Path | Description | Request body | Sample response | Role |
|---|---|---|---|---|---|
| GET | `/api/health` | Health check | – | `200 {"status":"ok"}` | Public |
| POST | `/api/auth/register` | Create a panelist or student account | `{full_name, email, password, role}` | `201 {token, user}` · `409` duplicate email | Public |
| POST | `/api/auth/login` | Sign in | `{email, password}` | `200 {token, user}` · `401` | Public |
| GET | `/api/auth/me` | Current user from token | – | `200 {user}` | Any |
| GET | `/api/overview` | Dashboard counts | – | `200 {groups, panelists, rooms, defenses, drafts, published}` | Admin, coordinator |
| GET | `/api/holidays?year=2027` | PH public holidays (Nager.Date, cached) | – | `200 {year, holidays:[{date,name}]}` · `503` | Any |
| GET | `/api/rooms` | Active rooms | – | `200 [{id,name,location,capacity}]` | Any |
| GET | `/api/rooms/:id` | One room | – | `200 {...}` · `404` | Any |
| POST | `/api/rooms` | Add a room | `{name, location?, capacity}` | `201 {...}` · `400` | Admin, coordinator |
| PUT/PATCH | `/api/rooms/:id` | Edit a room | same as POST | `200 {...}` · `404` | Admin, coordinator |
| DELETE | `/api/rooms/:id` | Delete an unused room | – | `200 {message}` · `409` in use | Admin, coordinator |
| GET | `/api/groups` | Student groups | – | `200 [...]` | Any |
| GET | `/api/groups/:id` | One group | – | `200 {...}` · `404` | Any |
| POST | `/api/groups` | Add a group | `{group_name, project_title, adviser?, student_names?}` | `201 {...}` | Admin, coordinator |
| PUT/PATCH | `/api/groups/:id` | Edit a group | same as POST | `200 {...}` · `404` | Admin, coordinator |
| DELETE | `/api/groups/:id` | Delete a group with no defense | – | `200 {message}` · `409` | Admin, coordinator |
| GET | `/api/panelists` | Panelists with availability/defense counts | – | `200 [{id,full_name,email,availability_count,defense_count}]` | Admin, coordinator |
| GET | `/api/panelists/:id/schedule` | One panelist's published schedule (printable) | – | `200 {panelist, defenses}` · `404` | Admin, coordinator |
| GET | `/api/panelist-suggestions?defense_date&start_time&end_time&exclude_id?` | Panelists eligible for a slot | – | `200 {panel_size:3, panelists:[...]}` | Admin, coordinator |
| GET | `/api/availability` | Own windows (panelist) or all (coordinator) | – | `200 [...]` | Panelist, admin, coordinator |
| POST | `/api/availability` | Add a window | `{available_date, start_time, end_time, panelist_id?}` | `201 {...}` · `409` overlap | Panelist, admin, coordinator |
| DELETE | `/api/availability/:id` | Remove a window | – | `200 {message}` · `404` | Owner panelist, admin, coordinator |
| GET | `/api/defenses` | All defenses (others see published only) | – | `200 [{..., panelists:[{id,name}]}]` | Any |
| GET | `/api/defenses/:id` | One defense | – | `200 {...}` · `404` | Any |
| POST | `/api/defenses` | Create a draft and auto-assign the panel | `{group_id, room_id, defense_date, start_time, end_time, notes?, panelist_ids?}` | `201 {..., assigned_panelists, assigned_panelist_names, warning}` · `400` · `409` conflict/holiday | Admin, coordinator |
| PUT/PATCH | `/api/defenses/:id` | Edit and re-check a defense | same as POST | `200 {...}` · `404` · `409` | Admin, coordinator |
| DELETE | `/api/defenses/:id` | Delete a defense | – | `200 {message}` · `404` | Admin, coordinator |
| PATCH | `/api/defenses/:id/panelists` | Change a draft's panel by hand | `{panelist_ids:[...]}` | `200 {message, panelist_ids}` · `409` | Admin, coordinator |
| PATCH | `/api/defenses/:id/publish` | Publish a draft | – | `200 {...status:"published"}` · `404` | Admin, coordinator |
| PATCH | `/api/defenses/:id/status` | Set draft/published/completed/cancelled | `{status}` | `200 {...}` | Admin, coordinator |
| GET | `/api/my-schedule` | Signed-in panelist's published defenses (all published for others) | – | `200 [...]` | Any |
| GET | `/api/my-schedule.ics` | Same schedule as a calendar file | – | `200 text/calendar` | Any |
| GET | `/api/my-schedule.pdf` | Same schedule as a colour-coded PDF | – | `200 application/pdf` | Any |
| GET | `/api/panelists/:id/schedule.pdf` | One panelist's printable schedule as a PDF | – | `200 application/pdf` · `404` | Admin, coordinator |
| POST | `/api/my-schedule/email` | Emails the same schedule (colour-coded HTML, PDF and .ics attached) to the account email; once per minute | – | `200 {message, to}` · `429` · `502` · `503` | Any |

Status codes: 200 OK, 201 created, 400 validation, 401 not signed in, 403 wrong role, 404 not found, 409 conflict, 500 server error, 503 holiday service down.

## 8. External APIs

| API | Link | Used for | Key needed |
|---|---|---|---|
| Nager.Date Public Holidays v3 | https://date.nager.at | Blocks defenses on PH public holidays; dashboard list | No |
| Brevo transactional email API | https://developers.brevo.com/reference/sendtransacemail | Sends a user their schedule by email (used first when set) | Yes, `BREVO_API_KEY` |
| Gmail SMTP (Nodemailer) | https://support.google.com/accounts/answer/185833 | Email sender when Brevo is not set; needs a host that allows SMTP | Yes, a Google App Password |
| Resend email API | https://resend.com | Fallback email sender | Yes, `RESEND_API_KEY` |

- Called only from the server (`src/services/holidays.service.js`) with a 5-second timeout.
- Cached per year for 24 hours.
- If the API fails, the dashboard shows a notice and `/api/holidays` returns 503. Scheduling still works, and the response carries a `warning`.
- Nager.Date has announced that its v3 endpoints end on 31 January 2027. Check the current version before then; the base URL can be changed with `HOLIDAY_API_URL`.
- Email is sent only from the server (`src/services/email.service.js`). It uses Brevo when `BREVO_API_KEY` and `BREVO_SENDER` are set (HTTPS, any recipient, 300 emails a day free), else Gmail SMTP with `GMAIL_USER` and `GMAIL_APP_PASSWORD`, else Resend. Render's free plan blocks outgoing SMTP, so the live site uses Brevo. With neither, the endpoint answers 503 with a clear message. Without a verified domain, Resend only sends from `onboarding@resend.dev` to the email of the Resend account owner; verify a domain and set `EMAIL_FROM` to email every user.

**Payments:** none. The system does not collect money.

## 9. Installation and run

```powershell
git clone <repository-url>
cd capstone-defense-scheduling
copy .env.example .env      # then edit DATABASE_URL and JWT_SECRET
npm install
npm run db:setup            # create the tables
npm run seed                # load the sample data
npm run dev                 # http://localhost:3000, restarts when you save
npm start                   # installs dependencies, then starts (used on Render)
npm test                    # 68 tests
```

## 10. Environment variables

| Variable | Example | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port (hosting platforms set their own) |
| `NODE_ENV` | `development` | `production` turns on database SSL |
| `DATABASE_URL` | `postgresql://postgres:password@localhost:5432/capstone_defense` | PostgreSQL connection |
| `DB_SSL` | `false` | Force database SSL on (`true`) or off (`false`) |
| `JWT_SECRET` | long random string | Signs login tokens |
| `JWT_EXPIRES_IN` | `1d` | Token lifetime |
| `PANEL_SIZE` | `3` | Panelists per defense |
| `HOLIDAY_API_URL` | `https://date.nager.at/api/v3/PublicHolidays` | Holiday API base URL |
| `BREVO_API_KEY` | `xkeysib-...` (secret) | Brevo API key for emailing schedules (optional) |
| `BREVO_SENDER` | `you@example.com` | Sender email verified in Brevo under Senders (optional) |
| `GMAIL_USER` | `defenseflow.sched@gmail.com` | Gmail account that sends schedules (optional) |
| `GMAIL_APP_PASSWORD` | 16-letter Google App Password (secret) | Needs 2-Step Verification on that account (optional) |
| `RESEND_API_KEY` | `re_...` (secret) | Resend key, used when Gmail is not set (optional) |
| `EMAIL_FROM` | `Defense Scheduler <schedule@your-domain.com>` | Sender; defaults to `onboarding@resend.dev` (optional) |

## 11. Database setup and sample data

Schema: [database/schema.sql](database/schema.sql)

```
users ─┬─< panelist_availability
       └─< defense_panelists >── defenses >── student_groups
                                     └──────── rooms
```

Run `npm run seed` to seed an empty database, or `npm run seed -- --reset` to wipe it and start over. All names are made up and every password is stored as a bcrypt hash.

| Table / role | Sample records |
|---|---|
| Users: admin | 20 |
| Users: coordinator | 20 |
| Users: panelist | 20 |
| Users: student | 20 |
| rooms | 20 |
| student_groups | 24 |
| panelist_availability | 270 (panelists have "class days" with no window) |
| defenses | 22 (16 published, 5 draft, 1 completed), 66 panel assignments |

**Test accounts (test only; do not reuse these passwords):**

| Role | Email | Password |
|---|---|---|
| Admin | `andrea.dizon.admin1@defense.test` | `Admin12345!` |
| Coordinator | `ferdie.quiambao.coordinator1@defense.test` | `Coord12345!` |
| Panelist | `maricel.tolentino.panelist2@defense.test` | `Panel12345!` |
| Student | `rodel.hernandez.student1@defense.test` | `Student12345!` |

Every seeded user of a role uses that role's password. The seed prints the list when it finishes.

## 12. Testing

Run `npm test` (Node.js built-in test runner). The latest output is saved in [docs/test-results.txt](docs/test-results.txt) and currently shows 68 passing, 0 failing.

| File | Covers |
|---|---|
| `test/conflicts.test.js` | Business logic: time parsing, overlaps, conflict finder, availability coverage, panel selection. Each has a positive, a negative and a boundary case |
| `test/holidays.test.js` | External API with `mock.method(globalThis, 'fetch')`: resolved Promise, cache, rejected Promise (500 and network error), invalid year |
| `test/ics.test.js` | Calendar file builder |
| `test/api.test.js` | Starts the app on a random port and calls it with fetch: 200/201, 400 validation, 401, 403, 404, 409 room conflict, 409 holiday, 409 not enough panelists, 503 API down, and the availability rules (403 for students, 409 overlap, a panelist can only add their own window), emailing the schedule (Brevo, Gmail and Resend mocked: 200, 401, 429, 502, 503), and the PDF (200, 401, 403, 404, page break). The database is mocked, so no PostgreSQL is needed |

Comparison with the AI slop version: `npm run test:slop` (slop passes 3/9, engineered passes 9/9).

Screenshot of the full run: 68 tests in 14 suites, all passing. The `--test-reporter=spec` flag only prints one line per test instead of TAP; it runs the same `node --test`.

![npm test: 68 tests, 68 pass, 0 fail](docs/screenshots/npm-test.png)

## 13. Deployment

Platform: **Render** (free web service + free PostgreSQL), described in [render.yaml](render.yaml).

**Live URL:** https://capstone-defense-scheduling.onrender.com (health check: [/api/health](https://capstone-defense-scheduling.onrender.com/api/health))

Sample logins on the live site (seeded test accounts, not real people):

| Role | Email | Password |
|---|---|---|
| Coordinator | `ferdie.quiambao.coordinator1@defense.test` | `Coord12345!` |
| Panelist | `maricel.tolentino.panelist2@defense.test` | `Panel12345!` |
| Student | `rodel.hernandez.student1@defense.test` | `Student12345!` |

1. Push the repository to GitHub.
2. On Render choose **New → Blueprint** and paste the public repository URL. `render.yaml` creates the web service (health check `/api/health`) and the free PostgreSQL database, and it generates `JWT_SECRET`. The start command `npm run seed ; npm start` creates the tables and sample data on the first start and skips seeding after that, so no database password ever has to leave Render.
3. Alternatively, create the Web Service by hand with start command `npm start` and add every variable from section 10 with `NODE_ENV=production`.
4. Because the repository is linked by public URL, pushes do not deploy by themselves: open the service and choose **Manual Deploy → Deploy latest commit**.
5. Open the live URL a few minutes before presenting. The free tier sleeps after 15 minutes.

Free-tier limits we ran into:
- A Render account can have only **one** free PostgreSQL database. Our first account already had one for another project, so the Blueprint failed with "cannot have more than one active free tier database"; we deployed from a second account.
- The free web service **sleeps after 15 minutes** without traffic; the first request after that takes about 50 seconds.
- The free PostgreSQL database **expires 30 days** after it is created, so the live data is for the presentation period only.

## 14. AI Slop vs. engineered comparison

The unreviewed version is in [ai-slop/](ai-slop/) (dashboard `index.html`, feature `scheduler.js` + `server.js`). It is never deployed. The in-app Compare page is at `/compare.html`.

| Before (AI slop) | After (engineered) |
|---|---|
| ![Slop dashboard](public/compare/slop-dashboard-desktop.jpg) | ![Engineered dashboard](public/compare/after-dashboard-desktop.jpg) |
| ![Slop phone](public/compare/slop-dashboard-phone.jpg) | ![Engineered phone](public/compare/after-dashboard-phone.jpg) |

Tests on both versions (`npm run test:slop`): **AI slop 3/9 pass, engineered 9/9 pass.** The slop version fails the availability check, back-to-back slots, fair panel choice, too-few-panelists and the end-before-start checks.

| Aspect | AI slop version | Engineered version |
|---|---|---|
| Code structure | One server file, in-memory arrays | Routes → services → utils; middleware split by job |
| Readability | Comments repeat the function name; logic stubbed out | Small named functions, comments on why |
| Validation | None; end before start is accepted | express-validator on every POST/PUT + client checks |
| Error handling | `{ success: false }` with status 200 | `AppError` + one JSON error handler; correct 4xx codes |
| Security | Hard-coded JWT secret; any email logs in | bcrypt, JWT, role checks, helmet, parameterised SQL, no secrets in code |
| Accessibility | Low-contrast text, emoji-only icons | Labels on every field, `role="alert"` messages, focus outlines |
| Responsiveness | Fixed 1200 px width breaks on phones | Sidebar collapses on phones; tables scroll |
| Performance | Fine only because nothing is saved | Holiday cache, indexed queries, non-blocking logging |
| Tests | None (3/9 in the comparison run) | 68 `node:test` tests |
| Documentation | None | This README + architecture page |

## 15. AI usage disclosure

| Tool | Used for |
|---|---|
| Claude Code (Anthropic) | Reviewing the code against the case study, fixing the availability-based conflict checking, adding tests, the seed script, the holiday API, the printable schedule, the login and dashboard redesign, the architecture and compare pages, the Render deployment, this README, and generating the one-prompt AI slop version in `ai-slop/` |

Claude Code was the only AI tool the group used. Every member reviewed the generated code and can explain it.

## 16. Contributors

| Name | GitHub username | Role |
|---|---|---|
| John Patrick Comadre | [@patcomadre](https://github.com/patcomadre) | Project lead; backend, scheduling and conflict logic, database, Render deployment |
| Rizalyn Cantong | [@rizalyncantong5-cloud](https://github.com/rizalyncantong5-cloud) | Documentation (README, architecture page), testing and the AI slop comparison |
| Maricar Vinluan | [@maricarvinluan](https://github.com/maricarvinluan) | Frontend and UI/UX (login, dashboard, printable schedule), responsive layout |
