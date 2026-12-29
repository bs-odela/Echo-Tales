# EchoTales

EchoTales is a full-stack audio-drama platform. The client uses React/Vite; the Express API uses SQLite (`better-sqlite3`), JWT authentication, bcrypt password hashes, local media files, and Socket.IO notifications.

## Requirements

- Node.js 20 or newer
- npm

No MongoDB, Cloudinary, or other database/storage account is required. On first backend start, EchoTales creates `server/data/echotales.db` and its tables. Uploaded audio and cover images are stored under `server/uploads/audio/` and `server/uploads/images/`.

## Setup and run

From the project root:

```powershell
npm install
Copy-Item .env.example .env
```

Set `JWT_SECRET` in `.env` to a private random string of at least 32 characters. The database, upload directories, and tables are created automatically when the server starts.

```powershell
npm run dev
```

Open `http://localhost:5173`. The API listens on `http://localhost:5000`; `GET /api/health` checks the local SQLite database. To run only the API use `npm start`. To create the production client build use `npm run build`.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `JWT_SECRET` | Yes | Private signing secret, at least 32 characters |
| `PORT` | No | API port; defaults to `5000` |
| `CLIENT_URL` | No | Allowed frontend origin; defaults to `http://localhost:5173` |
| `VITE_API_URL` | No | Client API URL; defaults to `http://localhost:5000/api` |
| `SQLITE_PATH` | No | Override for the SQLite file; defaults to `server/data/echotales.db` |
| `UPLOADS_DIR` | No | Override for local media; defaults to `server/uploads/` |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | No | Optional SMTP delivery for password reset. Without it, that endpoint returns an explicit unavailable response. |

Never commit `.env` or expose `JWT_SECRET` in a `VITE_*` setting.

## Deploy to Render

The included [`render.yaml`](./render.yaml) configures one Node web service and a 1 GB persistent disk. SQLite and uploaded media both live under `/var/data`, so they survive service restarts and redeploys. The disk is attached to one instance only: do not scale this SQLite service horizontally. Disk-backed deploys also have a short maintenance interruption. Render supplies HTTPS and the blueprint generates `JWT_SECRET`.

**Current indicative cost:** Render lists the smallest always-on web service at **$7/month** and persistent SSD at **$0.25/GB/month**, so the configured 1 GB disk starts around **$7.25/month**, before taxes, extra bandwidth/build usage, or future price changes. Persistent disks require paid compute and a payment method. This matches the billing gate previously encountered in this Render workspace. Confirm the price shown in Render before creating the service.

1. Sign in to [Render](https://render.com/) and add billing information directly in Render if requested. Never send payment details in chat.
2. Select **New → Blueprint**, connect `bs-odela/Echo-Tales` on `main`, and use the repository's `render.yaml`.
3. Review the paid Starter service and persistent disk. Keep one service instance and the configured `/var/data` disk. Render generates `JWT_SECRET`; no database or media account is required.
4. After the first deploy, copy the service's HTTPS URL, for example `https://<service-name>.onrender.com`. Confirm `https://<service-name>.onrender.com/api/health` returns `{"status":"ok","database":"sqlite"}`.
5. In GitHub, open **Settings → Secrets and variables → Actions → Variables**, add repository variable `VITE_API_URL` with the exact value `https://<service-name>.onrender.com/api`, then run the **Deploy EchoTales to GitHub Pages** workflow. The value is a public endpoint, not a credential. The workflow fails rather than silently publishing a localhost API URL if this variable is missing.
6. In GitHub, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The workflow builds with the repository base path and copies `index.html` to `404.html` for client-side route refreshes.
7. Your Pages link is `https://bs-odela.github.io/Echo-Tales/` (not the account root `https://bs-odela.github.io`). Verify the UI, API health, signup/login, uploads, and streaming once both services are deployed.

The backend permits the Pages origin `https://bs-odela.github.io` through `CLIENT_URL`; the API and Socket.IO use the same allowlist. If you later add a custom frontend domain, update `CLIENT_URL` on Render as well.

### Hosting alternatives and limitations

| Provider | Node/Express and HTTPS | Persistent SQLite/uploads | Free tier and billing reality |
| --- | --- | --- | --- |
| [Render](https://render.com/pricing) (recommended for this repository) | Yes; managed TLS | Yes, with a persistent disk; one instance only | Free web services have an ephemeral filesystem and spin down. Paid compute starts at $7/month plus disk; this workspace previously required a payment method. |
| [Railway](https://docs.railway.com/pricing) | Yes; public domains support TLS | [Volumes persist](https://docs.railway.com/volumes/reference), but a volume-backed service has a single replica and redeploy downtime. Free plan volume is limited to 0.5 GB. | Free provides $5/month usage and can sleep; Hobby is $5/month with $5 usage included, and volume storage is $0.15/GB/month. Not a reliable forever-free media host; check current account billing requirements. |
| [Fly.io](https://fly.io/docs/about/pricing/) | Yes; managed certificates | Volumes persist and attach to Machines; use one app instance for SQLite | Usage-based, not a production free tier: current pricing lists a continuously running 256 MB shared machine at $2.19/month and volume storage at $0.15/GB/month, plus egress. Free-plan usage requires a card. More operational setup than Render. |
| GitHub Pages | Static files only; HTTPS | No backend, SQLite, or uploads | Free and suitable for the React frontend only. |

These are provider-published indicative prices, not a guaranteed invoice. A small persistent SQLite deployment is suitable for an initial single-instance launch and modest traffic. SQLite serializes writes; if usage grows or multiple backend replicas are needed, migrate database records to managed PostgreSQL and media to object storage before scaling. Don't attach one SQLite file to multiple instances.

### Preserve local data before first deployment

The local `server/data/echotales.db` contains existing records and must not be replaced without a backup. Before users begin creating production data, create a consistent SQLite backup (use SQLite's online backup API rather than copying the live `.db` file while WAL mode is active), then transfer that backup and any files under `server/uploads/` to the Render persistent disk. Restore them to `/var/data/echotales.db` and `/var/data/uploads/` before opening registration to the public. Keep an offline copy. The current local uploads directories were empty when checked; the local database contains one user record. No account data was printed or committed. Ask for help with the transfer if you want to migrate that account; do not put the database or credentials in Git.

For ongoing backups, download the SQLite database and uploaded media together from the disk-backed service and store the backup somewhere separate. A disk protects against routine restart/redeploy loss but is not a substitute for an independent backup.

## Deploy the static frontend to GitHub Pages

Pushing to `main` runs the GitHub Actions workflow in `.github/workflows/deploy-pages.yml` and publishes the frontend at `https://bs-odela.github.io/Echo-Tales/`. Configure GitHub Pages to use **GitHub Actions** and set the repository Actions variable `VITE_API_URL` to the deployed HTTPS backend URL ending in `/api`. The workflow injects it at build time and copies the app entry point to `404.html` so client-side routes can load directly.

GitHub Pages hosts static files only. It does not run the Express API or provide SQLite or persistent uploads. Authentication, drama streaming, likes, comments, and other backend functionality require the separately deployed backend.

## Local data and media

The SQLite schema includes Users, AudioDramas, Likes, Comments, Notifications, ListeningHistory, Series, and Episodes with foreign keys and indexes. SQLite uses foreign-key enforcement and WAL mode. Removing a drama cascades its likes, comments, notifications, episode, and listening-history records; its local audio and cover files are also removed.

Audio upload validation checks content signatures, supports MP3/WAV and other accepted common formats, and limits audio to 50 MB. Cover images are limited to 5 MB. Files are served from `/uploads/` with HTTP range support so the browser can stream and seek.

Published drama media is public by design. Draft and unpublished media URLs returned to their creator have a signed one-hour access token and are not served through a public static directory.

The SQLite database and uploaded files are ignored by Git and remain on the local disk across server and computer restarts. Back them up together if needed.

## Existing MongoDB data

Switching to SQLite does not delete or alter any MongoDB data. There is no automatic import because a MongoDB connection and export were not available during this migration. If you have data in MongoDB, export users, dramas, likes, comments, notifications, history, series, and episodes before retiring that database; those records must be imported separately into the SQLite schema. Uploaded Cloudinary assets also need to be downloaded and placed in the local upload directories, with their drama URLs updated.

## Tests

```powershell
npm test
npm run build
```

The API tests use a temporary on-disk SQLite database and temporary local upload folders, exercise the HTTP API and Socket.IO notifications, and verify local file streaming and cleanup. They do not use in-memory MongoDB or Cloudinary.
