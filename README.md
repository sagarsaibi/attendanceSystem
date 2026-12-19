# Rollcall

Face-recognition attendance for students. A student stands in front of the Rollcall scanner, the phone
sends one photo to your server, and the server matches it against registered **active** students and
toggles check-in or check-out. Administrators register students, watch the day's roll, and export
attendance reports from a separate authenticated admin desk.

The repository has three parts:

| Folder    | What it is                                                                                   |
| --------- | -------------------------------------------------------------------------------------------- |
| `server/` | FastAPI + SQLite API, face detection/recognition (OpenCV YuNet + SFace), serves the admin app |
| `admin/`  | React + Vite apps: the admin desk (`admin/dist` → `/admin/`) and the standalone public browser scanner (`admin/scanner` → `admin/dist-user` → `/user`) |
| `mobile/` | Standalone Expo React Native scanner app (Rollcall), buildable as an Android APK               |

There are two scanners sharing one scan API: the **browser scanner** at `/user` (a standalone public
app, nothing to install) and the **mobile app** (`mobile/`), which can be built and installed as an APK.

## How a scan works

1. An admin registers a student with one clear face photo. The server detects the single face,
   extracts a 128-number SFace embedding, L2-normalises it and stores only that vector. **Photos are
   never written to disk.**
2. The scanner takes a photo and uploads it to `POST /api/attendance/scan`.
3. The server checks the photo has exactly one usable face, then compares its embedding with every
   **active** student's embedding using cosine similarity. The best match must reach
   `MATCH_THRESHOLD` (default `0.40`) and beat the runner-up by `MATCH_MARGIN` (default `0.05`);
   otherwise the scan is reported as `unrecognized`. Inactive students are never matched.
4. For a match, the server toggles attendance:
   - no open session today → **check in** (new session, event `check_in`)
   - an open session today → **check out** (session closed, event `check_out`)
   - a repeat scan inside `DUPLICATE_WINDOW_SECONDS` (default 45s) → returns the previous action with
     `duplicate: true` and does not toggle, so a double tap cannot check someone straight back out.
5. Attendance days and report times use `APP_TIMEZONE` (default `Asia/Kolkata`).

Operational face outcomes (`no_face`, `multiple_faces`, `face_too_small`, `invalid_image`,
`unrecognized`) are ordinary HTTP 200 responses with a `result` field. Auth, kiosk-key, upload-size
and server errors use HTTP error codes with `{"detail": {"code": ..., "message": ...}}`.

## Quick start

### 1. Server

Requires Python 3.12+ (tested with 3.12) and internet access once to download the two ONNX models.

```bash
cd server
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python scripts/download_models.py     # YuNet detector + SFace recogniser into server/models/
cp .env.example .env                            # then edit secrets and settings
.venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

On first boot the server creates `server/data/attendance.db` and one admin account from
`ADMIN_USERNAME` / `ADMIN_PASSWORD` (defaults: `admin` / `admin123`). Change the password from the
admin **Account** page after signing in, or change the env vars before the very first boot.

- Admin desk: <http://localhost:8000/admin/>
- Browser scanner: <http://localhost:8000/user> (standalone public page; no sign-in required)
- API docs (Swagger): <http://localhost:8000/docs>
- Health check: <http://localhost:8000/api/health> → `{"status":"ok","models_ready":true,"timezone":"Asia/Kolkata","database":"sqlite"}`

`.env` values (also see `server/.env.example`):

| Variable                  | Default                              | Purpose                                                               |
| ------------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| `DATABASE_PATH`           | `data/attendance.db`                 | SQLite file, relative to `server/`; ignored when `DATABASE_URL` is set |
| `DATABASE_URL`            | empty (use SQLite)                   | PostgreSQL URL (`postgresql://user:password@host:5432/dbname`); requires `requirements-postgres.txt` |
| `MODELS_DIR`              | `models`                             | Folder holding the two ONNX models                                    |
| `ADMIN_DIST`              | `../admin/dist`                      | Built admin app served at `/admin`                                    |
| `USER_DIST`               | `../admin/dist-user`                 | Built standalone public scanner served at `/user`                     |
| `ADMIN_USERNAME`          | `admin`                              | First admin only (created when the database has no admins)           |
| `ADMIN_PASSWORD`          | `admin123`                           | First admin password                                                  |
| `ADMIN_NAME`              | `Administrator`                      | Display name shown in the admin desk                                  |
| `JWT_SECRET`              | dev placeholder                      | Signing key for admin tokens; **set a long random value** (`openssl rand -hex 32`) |
| `JWT_EXPIRE_MINUTES`      | `720`                                | Admin session lifetime                                                |
| `APP_TIMEZONE`            | `Asia/Kolkata`                       | Timezone for attendance dates, report times and CSV                   |
| `MATCH_THRESHOLD`         | `0.40`                               | Minimum cosine similarity for a match (SFace baseline is 0.363)       |
| `MATCH_MARGIN`            | `0.05`                               | Minimum gap between best and second-best student                      |
| `DUPLICATE_WINDOW_SECONDS`| `45`                                 | Repeat scans inside this window do not toggle attendance              |
| `KIOSK_KEY`               | empty (disabled)                     | Shared key scanners must send in `X-Kiosk-Key`                        |
| `MAX_UPLOAD_MB`           | `8` (`4` on Vercel)                  | Largest accepted photo; Vercel request bodies cap at 4.5 MB            |

### Database: SQLite now, PostgreSQL when you need it

Rollcall ships on SQLite (zero setup) and has a PostgreSQL backend behind the same code, so the switch
is a configuration change plus a one-command data copy. `DATABASE_URL` decides which engine is used:
leave it empty for SQLite at `DATABASE_PATH`, or point it at PostgreSQL and `DATABASE_PATH` is ignored.
`GET /api/health` reports the active backend as `"database": "sqlite"` or `"postgres"`.

**How compatibility is kept** (`server/app/database.py`):

- Routes and services talk to one small connection facade. SQL is written with `?` placeholders; on
  PostgreSQL the facade rewrites them to psycopg's `%s` style, returns rows as plain dicts from either
  driver, and translates driver constraint errors (unique/FK/check) into one `IntegrityError`.
- Queries stay in the portable subset: `LOWER(col) LIKE LOWER(?) ESCAPE '\'` for case-insensitive and
  wildcard-safe search (replacing SQLite `LIKE`/`IFNULL`), `COALESCE`, `INSERT ... RETURNING id`
  instead of `lastrowid`, Python-side duration averaging instead of `julianday()`, and ISO-8601 UTC
  timestamps stored as `TEXT` on both engines.
- Case-insensitive uniqueness uses `UNIQUE INDEX ... (LOWER(column))` on both backends instead of
  SQLite's `COLLATE NOCASE`, so `username` and `student_id` cannot differ only by case on PostgreSQL
  either.
- Attendance toggling takes SQLite's `BEGIN IMMEDIATE` write lock on SQLite, and locks that student's
  row (`SELECT ... FOR UPDATE`) inside the transaction on PostgreSQL so two simultaneous scans cannot
  both open a session.
- Startup DDL is generated per backend from one table definition (SQLite `INTEGER PRIMARY KEY
  AUTOINCREMENT`, PostgreSQL `INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY`). The PostgreSQL
  driver (`psycopg[binary]`) is imported lazily, so SQLite installations do not need it.

**Running on PostgreSQL:**

```bash
cd server
.venv/bin/pip install -r requirements-postgres.txt        # adds psycopg[binary] to the venv
createdb rollcall                                          # or create the database in your provider's console
export DATABASE_URL="postgresql://rollcall:secret@localhost:5432/rollcall"
.venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

On startup the tables, indexes and first admin are created automatically (`CREATE TABLE IF NOT EXISTS`).
`postgres://` and `postgresql+psycopg://` URLs are accepted and normalised, and credentials are masked in
the startup log.

**Migrating existing SQLite data to PostgreSQL:**

1. Stop the API server so no new scans arrive during the copy, and keep a backup of
   `server/data/attendance.db` (for example `cp data/attendance.db data/attendance.db.backup`).
2. Create an empty PostgreSQL database and install `requirements-postgres.txt` as above.
3. Preview what will be copied (reads the SQLite file only):
   `.venv/bin/python scripts/migrate_sqlite_to_postgres.py --sqlite data/attendance.db --dry-run`
4. Run the migration with the target URL in `DATABASE_URL` (or `--postgres postgresql://...`):
   `.venv/bin/python scripts/migrate_sqlite_to_postgres.py --sqlite data/attendance.db`
   The copy runs in one PostgreSQL transaction. It keeps primary keys, password hashes (existing admin
   logins keep working), face templates and attendance history; it resets the id sequences so the next
   student, scan and event continue after the imported ids; and it compares per-table row counts before
   committing. It refuses to write into a database that already has Rollcall rows unless you add
   `--replace`, which clears the five Rollcall tables first.
5. Start the server with the same `DATABASE_URL`, open `/admin/`, sign in, and check
   `GET /api/health` reports `"database": "postgres"` plus a recent scan or report. Afterwards the
   SQLite file is only a historical backup; new attendance is written to PostgreSQL.

### 2. Admin desk

```bash
cd admin
npm install
npm run build          # builds admin/dist (admin desk, served at /admin/) and admin/dist-user (scanner, served at /user)
```

Restart the API server if it was already running before the first build (the `/admin/assets` and
`/user/assets` mounts are registered at startup). For front-end development with hot reload:

```bash
# admin/.env.local  ->  VITE_API_TARGET=http://127.0.0.1:8000
npm run dev            # admin desk: http://localhost:5173/admin/
npm run dev:scanner    # public scanner: http://localhost:5174/user/ (proxies /api to VITE_API_TARGET)
```

Pages: **Dashboard** (today's totals, 7-day chart, recent scans, on-campus list; refreshes every 15s),
**Students** (search, status filter, pagination, register/edit/remove, replace face), **Attendance**
(date range, status, student search, URL-synced filters, CSV export), **Reports** (attendance totals
grouped by student, department or year for any date range, with CSV export) and **Account** (change
password). The top bar also has a **Scanner** link that opens the standalone public scanner at `/user`
in a new tab.

**Reports** has three tabs, all sharing a date-range filter (default: the last 7 days in the campus
timezone, up to 366 days) and URL-synced state:

- **By student** — every registered student with sessions, days present, time on campus (completed
  visits), average visit and last seen; sorted by visits, searchable by name, student ID or email, and
  paginated. Students with no visits in the range still appear with zeros, and inactive students are
  tagged.
- **By department** — the same totals rolled up by the student's department: groups, registered and
  active students, students present, sessions, time on campus and average visit. Blank departments are
  grouped under "Not specified".
- **By year** — the same rollup grouped by the student's year or class ("3rd Year, Section A", ...).

Each tab shows a totals strip (for example students present of registered, sessions completed or on
campus, total time on campus, average visit) and exports the current grouping and filters as CSV.

### 3. Browser scanner at `/user`

The mobile-style scanner is a **standalone public app outside the admin section**, so it can be
bookmarked or launched full-screen on a shared kiosk, tablet or phone without exposing the admin desk:

- Open <http://localhost:8000/user>. It serves the scanner directly (no redirect, no sign-in) with its
  own HTML, JS bundle and stylesheet under `/user/assets/*`, built from `admin/scanner/` into
  `admin/dist-user/`. It does not load admin routes, the admin API client, the admin auth context or
  the admin session token, and its page has no links into `/admin`. Old `/admin/user` links redirect
  to `/user`.
- Tap **Start camera** and allow camera access, line the student's face up with the oval and tap
  **Scan face**. Check-in, check-out, duplicate, unrecognised and error outcomes appear as the same
  cards as the mobile app, with a recent-scans list kept in this browser.
- The page posts to the server that served it, so there is no server address to enter. If the server
  sets `KIOSK_KEY`, open **Scanner settings** from the status pill or gear icon and save the kiosk key
  in this browser. A pairing error card offers the same shortcut.
- For a public device, open `/user` in a fresh browser profile or kiosk mode. If an admin signs in to
  `/admin/` in that same browser profile, the admin token stays in that profile's storage (the scanner
  page neither reads nor uses it); use a separate profile for the kiosk if the device is shared.
- Camera states are handled explicitly: idle start panel, starting, live viewfinder with camera flip,
  blocked permission, missing/busy camera, insecure origin, and unexpected camera errors.
- Browsers only expose cameras on secure origins. Use `https://` in production or `localhost` for local
  testing. A phone opening `http://<lan-ip>:8000/user` can load the page, but the browser will refuse
  the camera until the server is behind HTTPS (a reverse proxy or tunnel such as Caddy, Cloudflare
  Tunnel or ngrok); otherwise install the Android APK instead.
- Both scanners use the same public `POST /api/attendance/scan` endpoint, so toggling, duplicate
  protection and timezone rules are identical everywhere.

### 4. Mobile scanner and Android APK

```bash
cd mobile
npm install
npx expo start         # open in Expo Go or a development build
```

Set the server address in one of two ways:

- **At runtime:** tap the server status pill or gear icon in the scanner header → **Scanner settings**.
  Enter the server base address (for example `http://192.168.1.20:8000`), optionally the kiosk key, tap
  **Test connection**, then **Save settings**. Settings and the recent-scan list stay on the device.
- **At build time:** put `EXPO_PUBLIC_API_URL=http://192.168.1.20:8000` in `mobile/.env` (see
  `mobile/.env.example`; the fallback is `http://localhost:8000`, which only reaches a server running on
  the same simulator/computer).

#### Export an installable Android APK

The scanner in `mobile/` is a standalone Android app (app name **Rollcall**, package
`edu.rollcall.scanner`). Two ways to produce an APK:

**Option A: EAS cloud build (no Android SDK needed)**

```bash
cd mobile
npx eas-cli@latest login                          # free Expo account, one-time
npx eas-cli@latest build -p android --profile apk
# or simply: npm run apk
```

The first build asks to create and link an EAS project. `mobile/eas.json` defines the `apk` profile as
an internal-distribution build with `buildType: "apk"`, so it finishes with a download link and QR code
for the `.apk`. Open the file on the phone and allow "Install unknown apps" for the browser or file
manager when Android asks. (The `production` profile builds an `.aab` for Google Play instead.)

**Option B: build locally on this machine**

Requires JDK 17, the Android SDK from Android Studio (with the SDK platform, build-tools and NDK that
Gradle asks for) and `ANDROID_HOME` pointing at that SDK. No Expo account is needed.

```bash
cd mobile
npm run apk:local
# equivalent to: npx expo prebuild --platform android
#                cd android && ./gradlew assembleRelease
```

The APK is written to `mobile/android/app/build/outputs/apk/release/app-release.apk` (the generated
`android/` folder is git-ignored). That local release build is signed with the template's debug keystore,
which is fine for sideloading and testing; use EAS or your own keystore for store distribution.

A local release build from this source is already kept at
`mobile/dist/rollcall-scanner-1.0.0.apk` (86 MB, `edu.rollcall.scanner` version 1.0.0, minSdk 24,
targetSdk 36, built for arm64-v8a, armeabi-v7a, x86 and x86_64; SHA-256
`37bd06ad100de6d7ddf5d56690bf7cef9b15556a8f70a2e54a292d7dee88d4f5`). `mobile/dist/` is git-ignored.

Android build configuration worth knowing:

- `app.json` uses the `expo-camera` plugin for the camera permission only (no microphone or audio
  permission) and `expo-build-properties` with `usesCleartextTraffic: true` so the APK can reach a LAN
  server over plain `http://`. Prefer HTTPS on untrusted networks.
- Bump `expo.android.versionCode` in `mobile/app.json` for each new APK you distribute.
- The bundle has no baked-in server address unless you set `EXPO_PUBLIC_API_URL` in `mobile/.env` before
  building; otherwise point it at your server from the in-app Scanner settings.

Notes:

- Use the computer's LAN address, not `localhost`, on a physical phone, and make sure the phone and
  server are on the same network (open port 8000 in the firewall if needed). Android emulators reach the
  host machine at `http://10.0.2.2:8000`.
- The scanner asks for camera permission on first use. It shows a result card for check-in, check-out,
  duplicate scan, unrecognised face, no face, multiple faces, face too small, unreadable photo, kiosk
  mismatch, missing models, server errors and network/timeout failures, with matching haptic feedback.

## Deploying on Vercel

The repository root is a ready Vercel project. Vercel's FastAPI preset loads the ASGI app from
`index.py` (which re-exports `server/app/main.py`), and that single Vercel Function handles every path:
the API, `/admin/` admin desk and the standalone `/user` browser scanner. Root `pyproject.toml`
is the Vercel manifest: it declares the runtime dependencies, points `[tool.vercel] entrypoint` at
`index:app`, and wires `[tool.vercel.scripts] build` to `scripts/vercel-build.sh` (also set as
`buildCommand` in `vercel.json`). `uv.lock` pins the resolved Python packages (regenerate it with
`uv lock` or delete it to let Vercel resolve again after editing dependencies), and root
`requirements.txt` mirrors the same runtime pins for tools that read requirements files.

**Requirements**

- **PostgreSQL reachable from Vercel** (Neon, Supabase, Vercel Postgres, RDS, ...). Vercel Functions
  have a read-only, per-instance filesystem, so SQLite cannot be used there. Without `DATABASE_URL` the
  app refuses to boot on Vercel with an actionable error. A pooled connection string from your provider
  works: the app opens short-lived connections per request and disables server-side prepared statements
  so transaction poolers (PgBouncer, Supavisor) are safe.
- `JWT_SECRET` (long random value) and first-boot admin values, as in the table above.
- A Vercel account, or the Vercel CLI. Project Root Directory = repository root; no overrides are needed.

**Deploy**

1. Push the repository to GitHub/GitLab/Bitbucket, or run `npx vercel@latest deploy --prod` from the
   repository root. `.vercelignore` keeps local-only files (`.venv`, `server/data`, `server/.env`,
   `admin/node_modules`, `mobile/`, caches) out of the upload.
2. Migrate existing data if you have some (commands from `server/`; see the database section above):
   `DATABASE_URL="postgresql://..." .venv/bin/python scripts/migrate_sqlite_to_postgres.py --sqlite data/attendance.db`
3. In the Vercel project, add Environment Variables for Production and Preview:

   | Variable | Needed | Notes |
   | --- | --- | --- |
   | `DATABASE_URL` | yes | `postgresql://user:password@host:5432/rollcall?sslmode=require` (keep any provider query string) |
   | `JWT_SECRET` | yes | `openssl rand -hex 32` |
   | `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME` | first boot only | creates the first admin when `admins` is empty |
   | `APP_TIMEZONE`, `DUPLICATE_WINDOW_SECONDS`, `MATCH_THRESHOLD`, `MATCH_MARGIN`, `KIOSK_KEY` | optional | same meaning as self-hosted |
   | `MAX_UPLOAD_MB` | optional | keep at or below `4`; Vercel rejects request bodies over 4.5 MB, and Vercel deployments default to 4 |

4. Import the repository on Vercel (or run the CLI deploy). The project's **Framework Preset** must be
   **FastAPI** (Project → Settings → Build & Deployment → Framework Preset, or
   `npx vercel project update <project> --framework fastapi`). If the project was first created while a
   `services` block was in `vercel.json`, Vercel saved its preset as **Services**, which rejects a
   single-function config with "Project framework is set to services, but no services are declared" —
   switch it back to FastAPI. Keep Root Directory at the repository root and leave the build command
   from `vercel.json` untouched. Tables, indexes and the first admin are created on first boot.
5. Open `https://<project>.vercel.app/admin/` for the admin desk and `/user` for the browser scanner.
   `GET /api/health` should return `"database": "postgres"` and `"models_ready": true`.

**What the build does and what gets bundled**

- `scripts/vercel-build.sh` runs `npm ci` + `npm run build` in `admin/` (producing `admin/dist` for the
  admin desk and `admin/dist-user` for the standalone `/user` scanner) and makes sure the two ONNX
  models exist in `server/models`: they are git-ignored in this repository, so on a Git-based build the
  script downloads them with `curl`; when already present they are reused.
- `pyproject.toml` and root `requirements.txt` list only the function's runtime packages (including
  `psycopg[binary]` for PostgreSQL and no uvicorn or dev tools). All of them have Linux x86_64 wheels
  for Python 3.12, which `.python-version` pins. `server/pyproject.toml` is only for the self-hosted
  server (project metadata and pytest settings); it is not used by the root Vercel build.
- `vercel.json` configures the `index.py` function with `maxDuration: 60` and `excludeFiles` (a single
  glob string, which Vercel limits to 256 characters) that strips `mobile/`, `admin/src/`,
  `admin/scanner/`, `admin/node_modules/`, `server/.venv/`, `server/tests/`, `server/data/` and caches
  from the bundle while keeping `server/app`, `server/models`, `admin/dist` and `admin/dist-user`. The
  Python build log reports roughly
  345 MB before optimisation (OpenCV headless, NumPy, Pillow, models), within the 500 MB standard
  Python function limit. A local `vercel build` writes `_uv/` (the uv binary) into the working tree;
  it is git-ignored and regenerated on each build.
- Cold starts: the first request in a fresh instance takes a few extra seconds while OpenCV and the ONNX
  models load into memory. Pick a Function Region close to your database. Photos are handled in memory
  only, which suits the read-only filesystem; `mobile/` is not deployed to Vercel and its Android APK is
  still built separately with EAS or `npm run apk:local`.
- `vercel dev` also sets `VERCEL=1`, so give it a PostgreSQL `DATABASE_URL`; for day-to-day local work
  keep using `uvicorn` with SQLite.

Self-hosted usage (`uvicorn`, SQLite or PostgreSQL) is unchanged.

## API summary

Admin routes need `Authorization: Bearer <token>` from `POST /api/auth/login`.

| Method   | Path                            | Auth  | Purpose                                                                 |
| -------- | ------------------------------- | ----- | ----------------------------------------------------------------------- |
| `GET`    | `/api/health`                   | none  | Liveness, `models_ready`, timezone                                      |
| `POST`   | `/api/auth/login`               | none  | `{username, password}` → token, expiry, admin profile                   |
| `GET`    | `/api/auth/me`                  | admin | Current admin                                                           |
| `POST`   | `/api/auth/change-password`     | admin | `{current_password, new_password}`                                      |
| `GET`    | `/api/students`                 | admin | `search`, `status=all|active|inactive`, `page`, `limit`                  |
| `POST`   | `/api/students`                 | admin | multipart: `student_id`, `full_name`, optional `email`, `department`, `year`, `photo` |
| `GET`    | `/api/students/{id}`            | admin | One student                                                             |
| `PATCH`  | `/api/students/{id}`            | admin | Update name, email, department, year, status                            |
| `PUT`    | `/api/students/{id}/face`       | admin | multipart `photo` → replace face template                               |
| `DELETE` | `/api/students/{id}`            | admin | Remove the student with their face templates and full attendance history |
| `POST`   | `/api/attendance/scan`          | none* | multipart `image`; optional `X-Kiosk-Key`; toggles attendance           |
| `GET`    | `/api/reports/overview`         | admin | Today's totals, 7-day series, recent scans, on-campus students          |
| `GET`    | `/api/reports/attendance`       | admin | `from`, `to`, `student_id`, `search`, `status=all|open|closed`, `page`, `limit` |
| `GET`    | `/api/reports/attendance.csv`   | admin | Same filters, CSV download (UTF-8 BOM, formula-injection guarded cells) |
| `GET`    | `/api/reports/by-student`       | admin | Per-student totals for `from`, `to` (`search`, `page`, `limit`): visits, days present, time on campus, average visit, last seen, plus report summary |
| `GET`    | `/api/reports/by-department`    | admin | Per-department rollup for `from`, `to`: registered/active/present students, sessions, time on campus, average visit |
| `GET`    | `/api/reports/by-year`          | admin | Per-year or class rollup with the same figures as by-department |
| `GET`    | `/api/reports/by-student.csv`, `/api/reports/by-department.csv`, `/api/reports/by-year.csv` | admin | CSV downloads of the three breakdown reports (same date range and search filters) |

\* Open by default; when `KIOSK_KEY` is set, callers must send the matching `X-Kiosk-Key` header.

## Tests and checks

```bash
cd server && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest -q   # API + face engine tests
cd admin  && npm run build                                                                      # tsc + Vite production build
cd mobile && npx tsc --noEmit && npx expo-doctor                                                # scanner typecheck + config checks
```

The server tests use small public-domain portraits in `server/tests/fixtures/` (also used by the
project's own QA) and never touch the real `server/data` database.

To run the whole API suite and the SQLite-to-PostgreSQL migration tests against PostgreSQL, install
`requirements-postgres.txt` and point `TEST_DATABASE_URL` at a **disposable** database (the tests drop
and recreate its `public` schema between cases):

```bash
cd server
TEST_DATABASE_URL="postgresql://rollcall:secret@localhost:5432/rollcall_test" .venv/bin/python -m pytest -q
```

Without `TEST_DATABASE_URL` the suite runs on SQLite and the PostgreSQL-only migration tests are skipped.

## Security and limitations

- **No liveness detection.** A printed photo or a screen showing a registered student's face can pass a
  scan. Use supervised kiosks or add a liveness step before relying on Rollcall for high-stakes
  attendance.
- **Registered-only matching.** Unregistered faces are rejected; registration quality (lighting,
  front-facing, single face) drives accuracy. Tune `MATCH_THRESHOLD` / `MATCH_MARGIN` with your own
  students before rolling out.
- **Kiosk key is a shared secret, not user auth.** It keeps unpaired phones and browsers from posting
  scans when `KIOSK_KEY` is set; anyone with the key can submit photos. The browser scanner at `/user`
  is public like the mobile scanner and accepts the same key. Sessions do not identify individual
  scanners. The scanner is a separate app with no admin links or token handling, but a shared device
  browser that was used to sign in to `/admin/` still holds an admin token in that browser profile;
  use a dedicated kiosk profile or clear site data before handing a device to the public.
- **Single admin, single node.** One admin account and one database suit a department or single campus
  server. Back up `server/data/attendance.db` (or `pg_dump` the PostgreSQL database); there are no
  multi-admin roles or sync layer. Each request opens its own database connection, so for a
  high-traffic PostgreSQL deployment put a pooler such as PgBouncer (or psycopg's pool) in front later.
  Startup schema creation only adds missing tables and indexes; when you change columns in the future,
  ship an explicit migration for both engines.
- **Production hardening:** set a strong `JWT_SECRET`, change the default admin password, serve over
  HTTPS, keep `.env`, the database and models out of version control (root `.gitignore` covers them),
  and restrict `/docs` or the port at your reverse proxy if the API should not be public.
- **Privacy:** the server stores embeddings, not photos; the scanner keeps only its settings and the
  last few result summaries on the device. Camera photos are uploaded for matching only.

## Project layout

```
index.py          Vercel FastAPI entrypoint: re-exports the app from server/app/main.py
pyproject.toml    Vercel manifest: runtime deps, [tool.vercel] entrypoint = "index:app", build script
uv.lock           pinned Python package versions resolved from pyproject.toml
vercel.json       Vercel build command + function settings (maxDuration, excludeFiles)
requirements.txt  the same runtime packages for requirements-based tooling (includes psycopg)
.python-version   pins Python 3.12 for Vercel
.vercelignore     keeps local-only files out of Vercel uploads
scripts/
  vercel-build.sh builds admin/dist + admin/dist-user and ensures the ONNX models exist for Vercel
server/
  app/            FastAPI app: config, database, face engine, attendance logic, routes
    database.py   SQLite/PostgreSQL facade: schema DDL, placeholder + row adapters, transactions
    migrate.py    transactional SQLite -> PostgreSQL data copy used by the CLI script
  models/         YuNet + SFace ONNX files (downloaded, git-ignored)
  scripts/        download_models.py, migrate_sqlite_to_postgres.py (dry-run, --replace, count checks)
  tests/          pytest suite + portrait fixtures + PostgreSQL/migration tests (TEST_DATABASE_URL)
  requirements-postgres.txt   optional psycopg[binary] driver for the PostgreSQL backend
  data/           SQLite database (created at runtime, git-ignored)
admin/
  vite.config.ts      admin SPA build: base /admin/, output admin/dist
  vite.user.config.ts standalone scanner build: base /user/, root scanner/, output admin/dist-user
  scanner/            public scanner app (separate entry, bundle and CSS, no admin imports)
    index.html        /user document (title: Rollcall Scanner)
    src/              main.tsx, ScannerPage, ScannerResultCard, ScannerSettingsDialog, BrandMark,
                      scan.ts (public scan + health client), scanner.css
  src/pages/      Login, Dashboard, Students, StudentEditor, Attendance, Reports, Account, NotFound
  src/components/ AppShell, FaceCapture, ConfirmDialog, Feedback, Brand, RequireAuth
  src/lib/        typed API client and shared contracts
  src/styles/     design tokens, base styles, admin entry stylesheet
mobile/
  App.tsx         scanner screen (permissions, camera, scan flow, history, settings sheet)
  app.json        Expo config: camera-only permissions, Android package, cleartext LAN traffic
  eas.json        EAS build profiles (apk = internal APK, production = app bundle)
  scripts/        build-local-apk.sh (prebuild + Gradle assembleRelease)
  .env.example    optional EXPO_PUBLIC_API_URL default server address
  src/api.ts      scan + health client and outcome mapping
  src/config.ts   server URL normalisation and EXPO_PUBLIC_API_URL default
  src/storage.ts  AsyncStorage for settings and recent scans
  src/components/ FaceGuide, ResultCard, SettingsSheet
  src/theme.ts    shared Coral palette and type scale
```
