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

The included [`render.yaml`](./render.yaml) configures one Node web service that builds and serves both the React app and API. Its persistent disk stores the SQLite database and uploaded media together at `/var/data`; keep this as a single service instance because SQLite and local files are not shared across instances. Render persistent disks require a paid service plan; a filesystem without a persistent disk can lose database and upload data on redeploy.

1. Push this repository to GitHub and sign in to [Render](https://render.com/).
2. Choose **New → Blueprint**, connect `bs-odela/Echo-Tales`, and deploy the `render.yaml` blueprint.
3. Keep the configured persistent disk attached. Render generates `JWT_SECRET`; no database or media-service credentials are needed.
4. After the first deploy, open the service URL and confirm `/api/health` reports `{"status":"ok","database":"sqlite"}`.

The blueprint builds the frontend with `VITE_API_URL=/api`, then serves it from Express so the UI, API, Socket.IO, and media use the same origin. If optional SMTP is configured later, set `CLIENT_URL` to the Render service URL for password-reset links.

## Deploy the static frontend to GitHub Pages

Pushing to `main` runs the GitHub Actions workflow in `.github/workflows/deploy-pages.yml` and publishes the frontend at `https://bs-odela.github.io/Echo-Tales/`. The workflow also configures a fallback page so client-side routes can load directly.

GitHub Pages hosts static files only. It does not run the Express API or provide SQLite, persistent uploads, authentication, drama streaming, or other backend functionality. Use the Render deployment above (or another full-stack host with persistent storage) for a fully functional application.

## Local data and media

The SQLite schema includes Users, AudioDramas, Likes, Comments, Notifications, ListeningHistory, Series, and Episodes with foreign keys and indexes. SQLite uses foreign-key enforcement and WAL mode. Removing a drama cascades its likes, comments, notifications, episode, and listening-history records; its local audio and cover files are also removed.

Audio upload validation checks content signatures, supports MP3/WAV and other accepted common formats, and limits audio to 50 MB. Cover images are limited to 5 MB. Files are served from `/uploads/` with HTTP range support so the browser can stream and seek.

The SQLite database and uploaded files are ignored by Git and remain on the local disk across server and computer restarts. Back them up together if needed.

## Existing MongoDB data

Switching to SQLite does not delete or alter any MongoDB data. There is no automatic import because a MongoDB connection and export were not available during this migration. If you have data in MongoDB, export users, dramas, likes, comments, notifications, history, series, and episodes before retiring that database; those records must be imported separately into the SQLite schema. Uploaded Cloudinary assets also need to be downloaded and placed in the local upload directories, with their drama URLs updated.

## Tests

```powershell
npm test
npm run build
```

The API tests use a temporary on-disk SQLite database and temporary local upload folders, exercise the HTTP API and Socket.IO notifications, and verify local file streaming and cleanup. They do not use in-memory MongoDB or Cloudinary.
