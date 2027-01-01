<p align="center">
  <img src="https://raw.githubusercontent.com/Estemobs/tvtracker/main/frontend/src/assets/logo.svg" width="72" height="72" alt="TVTracker logo" />
</p>

<h1 align="center">TVTracker</h1>

<p align="center">
  Track series, anime and movies, episode by episode, with friends, self-hosted.
</p>

<p align="center">
  <b>No API key</b> · <b>A single Docker container</b> · <b>Automatic update on every push</b> · <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0 license" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/detail.jpg" width="100%" alt="Detail page of a series, with its poster and the list of episodes" />
</p>

## Why

Mainstream trackers push you towards a subscription and ask for an API key just to show a poster. TVTracker does the opposite: one `docker run`, one admin account, and your friends sign up. Their data stays on your server, full stop.

## What you can do

<table>
<tr>
<td width="50%">

**📺 Series & Anime**
Check an episode or a whole season in one click, follow your progress, filter by in progress / completed.

**🎬 Movies**
To watch / watched list, personal rating, instant switch.

</td>
<td width="50%">

**🔍 Explore**
Live search, current trends, full cast with photos, "Already added" badge.

**👤 Profile**
Total watch time, top titles, import of your whole TV Time history from one file.

</td>
</tr>
</table>

<p align="center">
  <img src="docs/screenshots/series.jpg" width="49%" alt="List of series in progress, with progress bars" />
  <img src="docs/screenshots/explorer.jpg" width="49%" alt="Explore search with live results" />
</p>
<p align="center">
  <img src="docs/screenshots/films.jpg" width="49%" alt="List of watched movies" />
  <img src="docs/screenshots/profil.jpg" width="49%" alt="Profile page with watch statistics" />
</p>

Mobile-first interface (navigation at the bottom on phones, sidebar on desktop), dark theme. The interface is in English; the screenshots were taken with the older French version.

## Quick start

```bash
docker run -d --name tvtracker -p 3000:3000 \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  -e ADMIN_USERNAME=admin -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD=change-me \
  -v tvtracker_data:/data \
  ghcr.io/estemobs/tvtracker:latest
```

The application runs at **http://localhost:3000**. The admin account is created automatically on first start; your friends then sign up and show up in the Admin tab for approval.

Or with Docker Compose, by cloning the repository:

```bash
git clone https://github.com/Estemobs/tvtracker.git && cd tvtracker
cp .env.example .env      # then edit: JWT_SECRET, ADMIN_*
docker compose up -d --build
```

Every push to `main` publishes the image on GHCR again; on a server started with [`docker-compose.prod.yml`](docker-compose.prod.yml), Watchtower fetches it by itself within a few minutes, with no manual update.

### Environment variables

| Variable | Purpose | Required |
|---|---|---|
| `JWT_SECRET` | Signs the sessions; generate it with `openssl rand -hex 32` | ✅ |
| `COOKIE_SECURE` | `Secure` session cookie: `1` behind HTTPS, `0` for plain HTTP on the LAN | no (0) |
| `TRUST_PROXY` | Number of reverse proxies in front of the application: `1` behind a single proxy, `0` for direct access | no (0) |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | First admin account | ✅ |
| `PORT` | Exposed HTTP port | no (3000) |
| `MOVIE_PROVIDER` | Movie source: `cinemeta` (default) or `wikipedia` (way back during the migration) | no (cinemeta) |
| `BACKUP_KEEP` | Number of database backups to keep, `0` to disable them | no (7) |

> Behind an HTTPS reverse proxy, set `COOKIE_SECURE=1` so that the session cookie is marked `Secure`. With plain HTTP on the LAN, leave `0`, otherwise signing in breaks.
>
> Also set `TRUST_PROXY=1`: without it, all visitors seem to come from the proxy address and share the same sign-in limits. Never use a number larger than the real number of proxies, or a visitor could get around these limits.

Browser sessions use an `HttpOnly` cookie (`tvtracker_session`): the JWT is no longer stored in `localStorage`. Old `localStorage` tokens are removed on load. `POST /api/auth/login` no longer returns a `token` in the JSON; the middleware still accepts an existing Bearer token for compatibility, but new clients must use the session cookie.

## A catalog without an API key

| Content | Source |
|---|---|
| Series & anime | [TVmaze](https://www.tvmaze.com/api) : search, details, seasons/episodes, ratings |
| Movies: search | [Cinemeta](https://v3-cinemeta.strem.io), falling back to [iTunes](https://itunes.apple.com) |
| Movies: trends | [iTunes](https://itunes.apple.com) |

Cinemeta is an unofficial service and its titles are in English. The catalog itself is set for France: when iTunes knows a French entry, its localized title is used on the movie page, and the trends and platforms are the French ones.

**TV Time import**: the Profile page takes the GDPR export downloaded from [gdpr.tvtime.com](https://gdpr.tvtime.com/gdpr/self-service) directly. The import runs in the background with a progress bar, so there is nothing to type again by hand.

## Under the hood

```
┌─────────────────────────────────────────────────┐
│              Single Docker container             │
│                                                   │
│  React (static)   ──► Express (API + files)      │
│                          │                       │
│                          ├──► SQLite  ──┐        │
│                          │              ▼        │
│                          │        /data volume    │
│                          │      (DB + avatars)    │
│                          ▼                       │
│              TVmaze · Cinemeta · iTunes          │
│               (catalog, no API key)              │
└─────────────────────────────────────────────────┘
```

React + Vite + Tailwind on the client, Node.js + Express on the server (serves the API **and** the front end on the same port), SQLite in a single file. JWT + bcrypt authentication, with a lockout against brute force.

## Database backups

The application copies its database every day to `/data/backups` (`daily-YYYY-MM-DD.db`) and before every update that changes the database (`before-update-….db`). It keeps the last 7 copies of each kind (`BACKUP_KEEP`). If an update fails, the copy made before it stays under the name `before-update-pending.db`. Avatars are not included. These copies are on the same disk as the database: copy them elsewhere to protect yourself from a disk failure.

To restore a copy (adapt the volume name, shown by `docker volume ls`, and the file name):

```bash
docker compose -f docker-compose.prod.yml stop watchtower tvtracker
docker run --rm -v tvtracker_tvtracker_data:/data alpine ls -l /data/backups
docker run --rm -v tvtracker_tvtracker_data:/data alpine sh -c '
  cd /data && mkdir -p before-restore && mv tvtracker.db* before-restore/ &&
  cp -p backups/daily-2026-01-31.db tvtracker.db'
docker compose -f docker-compose.prod.yml up -d
```

The old database stays in `/data/before-restore`: delete it once you have checked the restore.

## Recovering movies after migration 010

Migration 010 in earlier versions could delete the movies saved by users. Version 1.0.1 fixes the migration for installations that have not run it yet; 1.0.2 completes the recovery, but no version can restore rows that are already erased. The script `backend/src/scripts/recover-user-movies.js` tries to find them in the SQLite file and its WAL.

The recovery is **best-effort**: it only finds pages that have not been reused yet. Make a backup before doing anything.

1. Back up the `/data` volume (adapt the volume name, shown by `docker volume ls`):

   ```bash
   docker run --rm -v tvtracker_tvtracker_data:/data -v "$PWD":/backup alpine \
     tar czf /backup/tvtracker-data-backup.tgz -C /data .
   ```

2. Keep Watchtower from restarting the container during the operation:

   ```bash
   docker compose -f docker-compose.prod.yml stop watchtower
   ```

3. Do not restart the application before the first dry run. The old container does not include the script: use the 1.0.2 image in a one-off container, with the same volume:

   ```bash
   docker compose -f docker-compose.prod.yml pull tvtracker
   docker compose -f docker-compose.prod.yml run --rm --no-deps -e DATA_DIR=/data \
     tvtracker node src/scripts/recover-user-movies.js
   ```

4. If the dry run finds rows, run it again with `--apply`:

   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps -e DATA_DIR=/data \
     tvtracker node src/scripts/recover-user-movies.js --apply
   ```

5. Restart the application and turn Watchtower back on:

   ```bash
   docker compose -f docker-compose.prod.yml up -d tvtracker
   docker compose -f docker-compose.prod.yml start watchtower
   ```

## Development

```bash
# Backend (Node 22; better-sqlite3 is a compiled native module)
cd backend && npm install
JWT_SECRET=dev ADMIN_EMAIL=admin@test.com ADMIN_USERNAME=admin ADMIN_PASSWORD=adminpass npm run dev

# Frontend (another terminal; proxies /api to :3000)
cd frontend && npm install
npm run dev
```

After updating from a version where movies came from Wikipedia, link their IMDb id and switch them to Cinemeta:

```bash
cd backend && npm run backfill:imdb          # --dry-run to preview
```

Ambiguous matches are listed at the end for you to decide by hand.

Versions before 1.1.1 could save the release date of another film of the same series. To correct them:

```bash
cd backend && npm run repair:dates -- --dry-run   # without --dry-run to save
```

```
backend/src/
  db/          SQLite connection + migrations (run at startup)
  routes/      auth, admin, shows, movies, explore, profile
  services/    tvmaze.js, cinemeta.js, itunes.js, catalog.js (cache)
frontend/src/
  pages/       Series, Movies, Explore, Profile, Admin
  components/  NavBar, PosterCard, ProgressBar
```
