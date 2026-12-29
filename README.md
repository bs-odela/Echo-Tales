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

## Deploy the backend to Railway Free

Railway is the selected no-card starting option. The project already has a root `npm start` script; **no `railway.json` is added**, because Railway is deprecating Config as Code and stops reading those files on 2027-01-01. Set the build/start commands and volume in Railway's dashboard instead.

Railway Free currently includes $5 of monthly usage, requires no card, permits one 0.5 GB volume, and provides a public `*.up.railway.app` domain with TLS. Free services sleep after 5–10 minutes without outbound activity and wake on a new request; when the $5 usage is exhausted, services stop until the next cycle or plan upgrade. The volume persists, but **0.5 GB is a hard capacity limit on Free** and includes SQLite plus all audio and images. Monitor usage closely; the existing 50 MB per-audio upload limit means only a small catalog can fit. This is a limited launch/test tier, not a guarantee of always-on or high-traffic streaming.

1. Sign in to [Railway](https://railway.com/) and create a project from the GitHub repository `bs-odela/Echo-Tales`, branch `main`. Select the repository root as the service root.
2. Set the service build command to `npm run build` and start command to `npm start`. Railpack installs the root npm workspaces; do not run `npm ci` again as a custom build command. Keep one replica. The server uses Railway's injected `PORT`.
3. Add a volume attached to the backend service with mount path `/var/data`. Configure these service variables:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `CLIENT_URL` | `https://bs-odela.github.io` |
   | `JWT_SECRET` | A private random value at least 32 characters long |
   | `SQLITE_PATH` | `/var/data/echotales.db` |
   | `UPLOADS_DIR` | `/var/data/uploads` |

   Generate a secret locally with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` and paste it only into Railway's private Variables page. Never put it in GitHub or a `VITE_*` variable.
4. Generate a public domain in the service's **Settings → Networking → Public Networking**. Railway issues HTTPS automatically. Open `https://<generated-domain>/api/health`; it must return `{"status":"ok","database":"sqlite"}`.
5. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and create `VITE_API_URL` with the exact HTTPS API base, such as `https://<generated-domain>/api`. It is a public URL, not a secret.
6. In GitHub, select **Settings → Pages → Build and deployment → Source → GitHub Actions**. Then run the **Deploy EchoTales to GitHub Pages** workflow. It injects the API URL at build time, uses `/Echo-Tales/` as Vite's base path, and publishes a `404.html` route fallback.
7. The public frontend URL is `https://bs-odela.github.io/Echo-Tales/` (the account-root URL is not the project site). Verify signup/login, creator uploads, published playback, likes/comments, and notifications after both services deploy.

The backend and Socket.IO allow the exact Pages origin above. If you change the frontend domain, update `CLIENT_URL` in Railway as well. Railway's free service can sleep, so the first request after idle may take time; idle Socket.IO connections may disconnect. For always-on use, Railway Hobby is currently $5/month with $5 of usage included, plus usage over that amount; volume storage is $0.15/GB/month. Check the current plan in Railway before upgrading.

### Render alternative

The included [`render.yaml`](./render.yaml) remains an alternative. It configures one Node web service and a 1 GB persistent disk at `/var/data`; keep one instance because the disk and SQLite file are not shared across instances. Disk-backed deploys have a short interruption. Render supplies HTTPS and generates `JWT_SECRET`.

Render's current listed starting price is $7/month for the smallest always-on web service plus $0.25/GB/month for SSD, or about **$7.25/month** for this 1 GB disk before taxes/extra usage. Persistent disks require paid compute and a payment method. This matches the billing gate previously encountered in the Render workspace. The service's `CLIENT_URL` is configured for GitHub Pages.

### Hosting alternatives and limitations

| Provider | Node/Express and HTTPS | Persistent SQLite/uploads | Free tier and billing reality |
| --- | --- | --- | --- |
| [Render](https://render.com/pricing) | Yes; managed TLS | Yes, with a persistent disk; one instance only | Free web services have an ephemeral filesystem and spin down. Paid compute starts at $7/month plus disk; this workspace previously required a payment method. |
| [Railway](https://docs.railway.com/pricing) (selected Free option) | Yes; public domains support TLS | [Volumes persist](https://docs.railway.com/volumes/reference), one volume and one replica on Free | Free provides $5/month usage with no card, can sleep, and limits the volume to 0.5 GB. Hobby is $5/month with $5 usage included and $0.15/GB/month volume storage. |
| [Fly.io](https://fly.io/docs/about/pricing/) | Yes; managed certificates | Volumes persist and attach to Machines; use one app instance for SQLite | Usage-based, not a production free tier: current pricing lists a continuously running 256 MB shared machine at $2.19/month and volume storage at $0.15/GB/month, plus egress. Free-plan usage requires a card. More operational setup than Render. |
| GitHub Pages | Static files only; HTTPS | No backend, SQLite, or uploads | Free and suitable for the React frontend only. |

These are provider-published indicative prices, not a guaranteed invoice. A small persistent SQLite deployment is suitable for an initial single-instance launch and modest traffic. SQLite serializes writes; if usage grows or multiple backend replicas are needed, migrate database records to managed PostgreSQL and media to object storage before scaling. Don't attach one SQLite file to multiple instances.

### Preserve local data before first deployment

The local `server/data/echotales.db` contains existing records and must not be replaced without a backup. Before users begin creating production data, create a consistent SQLite backup with the online backup API (don't copy the live `.db` while WAL mode is active):

```powershell
node --input-type=module -e 'import Database from "better-sqlite3"; const db = new Database("server/data/echotales.db", { readonly: true }); await db.backup("echotales-deploy-backup.db"); db.close();'
```

The local uploads folders were empty when checked; the local database contains one user record. No account details were printed or committed. Keep an offline copy. To migrate the database, create and attach the Railway volume first, stop the backend before replacing any live database file, then use Railway CLI linked to the project/service:

```powershell
railway volume files upload .\echotales-deploy-backup.db /echotales.db
```

The remote destination is relative to the volume root; with mount path `/var/data`, the application reads it as `/var/data/echotales.db`. Upload media under `/uploads/` using the same volume file command if any local media exists. Do this before opening public registration; never upload the database or credentials to Git. Keep a second backup outside Railway.

For ongoing backups, download the SQLite database and uploaded media together from the disk-backed service and store the backup somewhere separate. A disk protects against routine restart/redeploy loss but is not a substitute for an independent backup.

## Deploy the static frontend to GitHub Pages

Pushing to `main` runs the GitHub Actions workflow in `.github/workflows/deploy-pages.yml`. Set the repository Actions variable `VITE_API_URL` to the deployed HTTPS backend URL ending in `/api` and configure GitHub Pages to use **GitHub Actions**. The workflow injects the URL at build time and copies the app entry point to `404.html` for client-side route fallback. The deployed project URL is `https://bs-odela.github.io/Echo-Tales/`.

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
