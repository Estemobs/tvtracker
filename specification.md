# Specification: web application to track series, anime and movies
*(working name: "TVTracker")*

---

## 1. Background and goals

The tracking application used until now is reaching its end of life. The goal is to build an equivalent one, as a responsive web application (comfortable on phone, tablet and PC), that lets a small group of users follow their progress on series, anime and movies.

**Main goals:**
- Follow each user's progress on their series and anime, episode by episode.
- Mark movies as watched.
- See personal statistics (watch time, completed titles).
- Discover and add new titles through an explorer.
- Control access: sign-ups must be approved by an administrator (the creator of the project).

---

## 2. Scope

### Included
- Responsive web interface (mobile-first).
- Authentication (login / register with admin approval).
- Series, anime and movies managed per user.
- Progress tracking per episode / season.
- Personal statistics.
- Editable profile page.
- Minimal administration panel (account approval).

### Excluded (v1)
- Native mobile application (iOS/Android).
- Social features (comments between users, following friends, feed).
- Push notifications / reminder emails for air dates.
- Streaming or playback (the app streams nothing, it only tracks).

---

## 3. Users and roles

| Role | Rights |
|---|---|
| **Visitor** | Access to the Login and Register pages only. |
| **Pending user** | Account created but not approved: cannot sign in, "account waiting for approval" message. |
| **Approved user** | Full access to the 4 menus (Series, Movies, Explore, Profile). Their data is private. |
| **Administrator** (you) | Everything a user can do + approve/refuse sign-ups + delete/disable accounts. |

---

## 4. Authentication

### 4.1 Register page
- Fields: username, email, password, password confirmation.
- On submit: the account is created with the **"pending"** status.
- The user sees a clear message: *"An administrator must approve your account before you can sign in."*
- (Optional) The admin gets a notification (badge in their interface).

### 4.2 Login page
- Fields: email (or username) + password.
- Cases handled:
  - Invalid credentials → generic error message.
  - Pending account → "waiting for approval" message.
  - Refused/disabled account → matching message.
- Persistent session ("stay signed in") through a token (JWT or server session).

### 4.3 Security
- Hashed passwords (bcrypt or argon2), never stored in clear text.
- Protection against brute force (limited attempts).
- HTTPS required in production.

---

## 5. Application structure: the 4 menus

Main navigation:
- **Mobile**: fixed navigation bar at the bottom (4 icons).
- **Desktop**: sidebar or horizontal header.

The 4 menus: **Series** · **Movies** · **Explore** · **Profile**

### 5.1 "Series" menu

This is the main screen. It gathers the **series and anime** the user follows.

**List:**
- Each entry shows the poster of the series, its title and a **progress bar** (watched episodes / total episodes, e.g. "34/62 — 55%").
- (Optional) Next episode to watch (e.g. "Up next: S03E05").
- Possible filters / tabs: *In progress* / *Completed* / *All*, and a split or filter *Series* / *Anime*.
- Sorting: last activity, alphabetical, progress.

**Series page (when a series is clicked):**
- Banner / poster, title, overall rating, genres, airing status.
- **Synopsis** of the series.
- **Review and rating**: the public rating (from the data API), and the user can give **their own rating** (e.g. out of 10) and possibly a personal written review.
- **List of episodes grouped by season**:
  - One accordion per season (Season 1, Season 2, ...).
  - Each episode: number, title, runtime, "watched" checkbox.
  - A **"Mark the whole season as watched"** button per season.
- Actions on the whole series:
  - **"Mark as fully watched"** (checks every episode, moves the series to "Completed").
  - **"Remove from my list"** (with confirmation), which also deletes the related progress.

**Progress rules:**
- Progress bar = checked episodes / existing episodes.
- Checking an episode records the watch date (useful for statistics).
- Unchecking an episode removes its time from the statistics.
- A series is "completed" when 100% of the aired episodes are checked (or when the user marks it as watched by hand).

### 5.2 "Movies" menu

- List of the user's movies, with poster + title.
- Two states: **To watch** / **Watched** (toggle button).
- Movie page on click: poster, synopsis, runtime, public rating + personal rating, "Mark as watched" button, "Remove from my list" button.
- Filters: To watch / Watched / All; sorting by date added, title, rating.

### 5.3 "Explore" menu

This is where you **search for and add** series, anime and movies.

- **Search bar** (live search) over the whole catalog.
- Tabs or filter by type: Series / Anime / Movies.
- Discovery sections: Trending, Popular, New releases, By genre.
- Each result: poster, title, year, rating.
- On click: presentation page (synopsis, rating, seasons/runtime) with an **"Add to my list"** button.
- If the title is already in the user's list, show it clearly ("Already added" badge).

**Data source (recommendation):** the **TMDB** API (The Movie Database), free for non-commercial use, provides posters, synopses, ratings, seasons, episodes and runtimes for series, anime and movies. Alternative/complement for anime: the Jikan API (MyAnimeList) or AniList.

### 5.4 "Profile" menu

**Personal information:**
- Avatar, username, email.
- Editing: change avatar, username, email, password (with confirmation of the old password).

**Statistics:**
- **Total watch time** (overall), detailed by type: series / anime / movies.
- Time spent **on each series / movie** (ranking, e.g. top 10 most watched titles in hours).
- Number of episodes watched, number of movies watched.
- (Optional) Charts: activity per month, breakdown by genre.

**Lists of completed titles:**
- List of **completed movies**.
- List of **completed series**.
- List of **completed anime**.
- Shown as poster grids, with a counter for each category.

---

## 6. Administration panel

Only for the admin account (extra menu or section in Profile):
- **List of pending sign-ups**: name, email, request date, **Approve** / **Refuse** buttons.
- List of existing users: an account can be disabled or deleted.
- (Optional, v2) Overall statistics of the instance.

---

## 7. Technical requirements

### 7.1 Responsive / UI
- **Mobile-first** approach, usual breakpoints (~640 px, ~1024 px).
- Mobile: navigation at the bottom of the screen, grids of 2-3 posters per row.
- Desktop: sidebar or header, grids of 5-6 posters per row.
- Dark theme by default (suits this kind of app), optional light theme.
- Lazy-loaded images, loading skeletons.

### 7.2 Proposed stack (to be confirmed)
- **Front end**: React (or Vue/Svelte) + Tailwind CSS, built as static files.
- **Back end**: Node.js (Express/Fastify), serves the REST API **and** the front-end files (single-container constraint).
- **Database**: **SQLite** (one file on the persistent volume), chosen for the all-in-one architecture.
- **Auth**: JWT or sessions.
- **Catalog data**: TMDB API (+ local metadata cache to limit calls and keep the history even if the API changes).

### 7.3 Data model (simplified)
- `users`: id, username, email, password_hash, avatar, role (user/admin), status (pending/active/disabled), created_at.
- `shows`: id, tmdb_id, type (series/anime), title, poster, synopsis, rating, number of seasons, number of episodes... (TMDB cache).
- `episodes`: id, show_id, season, number, title, runtime.
- `movies`: id, tmdb_id, title, poster, synopsis, runtime, rating.
- `user_shows`: user_id, show_id, status (in progress/completed), personal rating, personal review, date added.
- `user_episodes`: user_id, episode_id, watched (bool), watch date.
- `user_movies`: user_id, movie_id, status (to watch/watched), personal rating, watch date.

### 7.4 Performance and other points
- Lists load in < 1 s for ~200 titles per user.
- Marking an episode: optimistic update (instant on screen).
- Regular database backups.

### 7.5 Deployment: a single "all-in-one" container

The project must fit in **a single Docker container** to match the constraints of the host: one image to start, and the application is online.

**Architecture of the single image:**

| Element | Solution |
|---|---|
| Front end | Built as static files when the image is built (multi-stage), then served directly by the back end |
| Back end / API | Node.js server (or equivalent) that serves both the REST API and the front-end files on the same port |
| Database | **SQLite**: a plain file inside the container, no separate database service needed. More than enough for a small group of users |
| HTTPS | Handled by the host (platform reverse proxy); the container exposes a single HTTP port |

**Requirements:**
- **Multi-stage Dockerfile**: stage 1 builds the front end, stage 2 is the light final image (back end + static files).
- A single exposed port, configurable through an environment variable.
- All configuration goes through **environment variables** (TMDB API key, JWT secret, first admin credentials...), with no hardcoded secret.
- **Single persistent volume** mounted on a `/data` folder with the SQLite file + the uploads (avatars). It is the only thing to keep between updates.
- Database migrations run automatically when the container starts.
- Healthcheck included in the image.
- A sample `docker-compose.yml` is still provided (one service) to test locally and document the variables.
- README with the single start command (`docker run` or `docker compose up -d`).

**Accepted limit:** SQLite is fine for a few dozen users. If the project grew a lot, moving to PostgreSQL (separate container) would remain possible later.

### 7.6 Continuous deployment (CI/CD): automatic updates from GitHub

**Goal:** every `push` (or merge) to the `main` branch of the GitHub repository updates the production site **automatically**, with nothing to do by hand on the server.

**How it works (GitHub Actions + image registry):**
1. Push to `main` → starts a **GitHub Actions** workflow.
2. The workflow builds the single image and pushes it to **GHCR** (GitHub Container Registry, free) with the `latest` tag + a version tag.
3. The server applies the update, depending on what the host allows:
   - **Option A: redeployment webhook** *(if the hosting platform has one, the most common case)*: at the end of the build, GitHub Actions calls the webhook URL of the host, which pulls the new image and restarts the container. Immediate update, one container in total.
   - **Option B: Watchtower** *(if the host allows a second mini-container)*: Watchtower (~15 MB) watches the registry and redeploys automatically as soon as a new image appears, with no configuration on the GitHub side.

**Requirements:**
- The `/data` volume (SQLite + uploads) is never touched by a redeployment: no data loss during updates.
- Database migrations run automatically when the new version starts.
- Simple **rollback**: start the container again on the previous version tag.
- (Optional) The workflow runs the tests before building: if they fail, nothing goes to production.
- (Optional) A `dev` branch that publishes a `:dev` image for a test environment.

---

## 8. Typical user journey

1. A friend signs up → pending account.
2. You approve it from the admin panel.
3. They sign in, land on **Series** (empty), go to **Explore**, search for "One Piece" and add it.
4. The series appears in **Series** with a bar at 0%.
5. They open the page and check the watched episodes (or whole seasons); the bar moves forward.
6. Their hours add up in **Profile → Statistics**.
7. When everything is checked (or marked by hand), the series moves to their "Completed series/anime".

---

## 9. Split into batches (proposal)

| Batch | Content | Priority |
|---|---|---|
| **Batch 1: MVP** | Docker Compose + GitHub CI/CD pipeline, auth + admin approval, Series menu (list, page, episode/season checks, removal, progress), Explore (search + add through TMDB) | Essential |
| **Batch 2** | Movies menu, Profile (information + editing), basic statistics (total time, completed) | High |
| **Batch 3** | Personal ratings/reviews, detailed statistics per title, advanced filters and sorting, light theme | Medium |
| **Batch 4 (v2)** | New episode notifications, advanced charts, import of the existing history | Bonus |

---

## 10. Open questions

1. **Technical stack**: preference for Node/React, PHP/Laravel, something else?
2. **Expected number of users** (sizes the hosting and the database).
3. ~~**Hosting**~~ → decided: **single Docker container** (back end + front end + SQLite in one image, persistent `/data` volume). Still to check: does your host offer a **redeployment webhook** (Option A), or is a Watchtower mini-container needed (Option B)?
4. **Import of the existing history**: do you want to bring back your existing history (CSV export)? If so, include it in batch 1 or 2.
