<p align="center">
  <img src="https://raw.githubusercontent.com/Estemobs/tvtracker/main/frontend/src/assets/logo.svg" width="72" height="72" alt="Logo TVTracker" />
</p>

<h1 align="center">TVTracker</h1>

<p align="center">
  Le suivi de séries, animes et films — épisode par épisode, entre amis, auto-hébergé.
</p>

<p align="center">
  <b>Zéro clé d'API</b> · <b>Un seul conteneur Docker</b> · <b>Mise à jour automatique à chaque push</b> · <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-blue" alt="Licence AGPL-3.0" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/detail.jpg" width="100%" alt="Fiche détail d'une série, avec distribution et affiche" />
</p>

## Pourquoi

Les trackers grand public poussent vers un abonnement et demandent une clé d'API rien que pour afficher une affiche. TVTracker fait l'inverse : un `docker run`, un compte admin, et vos amis s'inscrivent — leurs données restent sur votre serveur, point final.

## Ce qu'on y fait

<table>
<tr>
<td width="50%">

**📺 Séries & Animes**
Cochez un épisode ou une saison entière en un clic, suivez votre progression, filtrez en cours / terminées.

**🎬 Films**
Liste à voir / vu, note personnelle, bascule instantanée.

</td>
<td width="50%">

**🔍 Explorer**
Recherche en temps réel, tendances du moment, distribution complète avec photos, badge « Déjà ajouté ».

**👤 Profil**
Temps de visionnage total, top contenus, import de tout votre historique TV Time en un fichier.

</td>
</tr>
</table>

<p align="center">
  <img src="docs/screenshots/series.jpg" width="49%" alt="Liste des séries en cours, avec barres de progression" />
  <img src="docs/screenshots/explorer.jpg" width="49%" alt="Recherche Explorer avec résultats en temps réel" />
</p>
<p align="center">
  <img src="docs/screenshots/films.jpg" width="49%" alt="Liste des films vus" />
  <img src="docs/screenshots/profil.jpg" width="49%" alt="Page profil avec statistiques de visionnage" />
</p>

Interface mobile-first (navigation en bas d'écran sur téléphone, sidebar sur desktop), thème sombre.

## Démarrage rapide

```bash
docker run -d --name tvtracker -p 3000:3000 \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  -e ADMIN_USERNAME=admin -e ADMIN_EMAIL=admin@exemple.com -e ADMIN_PASSWORD=changez-moi \
  -v tvtracker_data:/data \
  ghcr.io/estemobs/tvtracker:latest
```

L'application est sur **http://localhost:3000**. Le compte admin est créé automatiquement au premier démarrage ; vos amis s'inscrivent ensuite et apparaissent dans l'onglet Admin pour validation.

Ou avec Docker Compose, en clonant le dépôt :

```bash
git clone https://github.com/Estemobs/tvtracker.git && cd tvtracker
cp .env.example .env      # puis éditer : JWT_SECRET, ADMIN_*
docker compose up -d --build
```

Chaque push sur `main` republie l'image sur GHCR ; sur un serveur lancé avec [`docker-compose.prod.yml`](docker-compose.prod.yml), Watchtower la récupère toute seule au bout de quelques minutes — aucune mise à jour manuelle à faire.

### Variables d'environnement

| Variable | Rôle | Requis |
|---|---|---|
| `JWT_SECRET` | Signature des sessions — générer avec `openssl rand -hex 32` | ✅ |
| `COOKIE_SECURE` | Cookie de session `Secure` : `1` derrière HTTPS, `0` en HTTP LAN | non (0) |
| `TRUST_PROXY` | Nombre de reverse proxys devant l'application : `1` derrière un seul proxy, `0` en accès direct | non (0) |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Compte admin initial | ✅ |
| `PORT` | Port HTTP exposé | non (3000) |
| `MOVIE_PROVIDER` | Source des films : `cinemeta` (défaut) ou `wikipedia` (retour arrière pendant la migration) | non (cinemeta) |
| `BACKUP_KEEP` | Nombre de sauvegardes de la base à garder, `0` pour les désactiver | non (7) |

> Derrière un reverse proxy HTTPS, définissez `COOKIE_SECURE=1` pour que le cookie de session soit marqué `Secure`. En HTTP simple sur le LAN, laissez `0` pour ne pas casser le login.
>
> Définissez aussi `TRUST_PROXY=1` : sans cela, tous les visiteurs semblent venir de l'adresse du proxy et partagent les mêmes limites de connexion. Ne mettez jamais un nombre plus grand que le nombre réel de proxys, sinon un visiteur pourrait contourner ces limites.

Les sessions navigateur utilisent un cookie `HttpOnly` (`tvtracker_session`) : le JWT n'est plus stocké dans `localStorage`. Les anciens jetons `localStorage` sont supprimés au chargement. `POST /api/auth/login` ne renvoie plus de `token` dans le JSON ; le middleware accepte encore un Bearer existant pour compatibilité, mais les nouveaux clients doivent utiliser le cookie de session.

## Un catalogue sans clé d'API

| Contenu | Source |
|---|---|
| Séries & animes | [TVmaze](https://www.tvmaze.com/api) — recherche, fiches, saisons/épisodes, notes |
| Films — recherche | [Cinemeta](https://v3-cinemeta.strem.io) — repli [iTunes](https://itunes.apple.com) |
| Films — tendances | [iTunes](https://itunes.apple.com) |

Cinemeta est un service non officiel et ses titres sont en anglais ; quand iTunes connaît une fiche française, son titre localisé est utilisé sur la fiche du film.

**Import TV Time** : la page Profil accepte directement l'export RGPD téléchargé sur [gdpr.tvtime.com](https://gdpr.tvtime.com/gdpr/self-service) — l'import tourne en fond avec une barre de progression, pas besoin de tout ressaisir à la main.

## Sous le capot

```
┌─────────────────────────────────────────────────┐
│               Conteneur Docker unique            │
│                                                   │
│  React (statique) ──► Express (API + fichiers)   │
│                          │                       │
│                          ├──► SQLite  ──┐        │
│                          │              ▼        │
│                          │        volume /data    │
│                          │      (BDD + avatars)   │
│                          ▼                       │
│              TVmaze · Cinemeta · iTunes          │
│               (catalogue, sans clé d'API)        │
└─────────────────────────────────────────────────┘
```

React + Vite + Tailwind côté client, Node.js + Express côté serveur (sert l'API **et** le front sur le même port), SQLite dans un simple fichier. Auth par JWT + bcrypt, verrouillage anti brute-force.

## Sauvegardes de la base

L'application copie sa base chaque jour dans `/data/backups` (`daily-AAAA-MM-JJ.db`) et avant chaque mise à jour qui modifie la base (`before-update-….db`). Elle garde les 7 dernières copies de chaque sorte (`BACKUP_KEEP`). Si une mise à jour échoue, la copie d'avant reste sous le nom `before-update-pending.db`. Les avatars ne sont pas inclus. Ces copies sont sur le même disque que la base : copiez-les ailleurs pour vous protéger d'une panne de disque.

Pour restaurer une copie (adapter le nom du volume, visible avec `docker volume ls`, et celui du fichier) :

```bash
docker compose -f docker-compose.prod.yml stop watchtower tvtracker
docker run --rm -v tvtracker_tvtracker_data:/data alpine ls -l /data/backups
docker run --rm -v tvtracker_tvtracker_data:/data alpine sh -c '
  cd /data && mkdir -p before-restore && mv tvtracker.db* before-restore/ &&
  cp -p backups/daily-2026-01-31.db tvtracker.db'
docker compose -f docker-compose.prod.yml up -d
```

L'ancienne base reste dans `/data/before-restore` : supprimez-la une fois la restauration vérifiée.

## Récupération des films après la migration 010

La migration 010 des versions précédentes pouvait supprimer les films enregistrés par les utilisateurs. La version 1.0.1 corrige la migration pour les installations qui ne l'ont pas encore exécutée ; la 1.0.2 complète la récupération, mais aucune version ne peut restaurer les lignes déjà effacées. Le script `backend/src/scripts/recover-user-movies.js` tente de les retrouver dans le fichier SQLite et son WAL.

La récupération est **best-effort** : elle ne retrouve que les pages qui n'ont pas encore été réutilisées. Faites une sauvegarde avant toute opération.

1. Sauvegarder le volume `/data` (adapter le nom du volume, visible avec `docker volume ls`) :

   ```bash
   docker run --rm -v tvtracker_tvtracker_data:/data -v "$PWD":/backup alpine \
     tar czf /backup/tvtracker-data-backup.tgz -C /data .
   ```

2. Empêcher Watchtower de redémarrer le conteneur pendant l'opération :

   ```bash
   docker compose -f docker-compose.prod.yml stop watchtower
   ```

3. Ne pas redémarrer l'application avant le premier dry-run. L'ancien conteneur ne contient pas le script : utilisez l'image 1.0.2 dans un conteneur ponctuel, avec le même volume :

   ```bash
   docker compose -f docker-compose.prod.yml pull tvtracker
   docker compose -f docker-compose.prod.yml run --rm --no-deps -e DATA_DIR=/data \
     tvtracker node src/scripts/recover-user-movies.js
   ```

4. Si le dry-run trouve des lignes, relancer avec `--apply` :

   ```bash
   docker compose -f docker-compose.prod.yml run --rm --no-deps -e DATA_DIR=/data \
     tvtracker node src/scripts/recover-user-movies.js --apply
   ```

5. Redémarrer l'application et réactiver Watchtower :

   ```bash
   docker compose -f docker-compose.prod.yml up -d tvtracker
   docker compose -f docker-compose.prod.yml start watchtower
   ```

## Développement

```bash
# Backend (Node 22 — better-sqlite3 est un module natif compilé)
cd backend && npm install
JWT_SECRET=dev ADMIN_EMAIL=admin@test.com ADMIN_USERNAME=admin ADMIN_PASSWORD=adminpass npm run dev

# Frontend (autre terminal — proxy /api vers :3000)
cd frontend && npm install
npm run dev
```

Après une mise à jour depuis une version où les films étaient sourcés Wikipédia, associer leur identifiant IMDb et les rebasculer sur Cinemeta :

```bash
cd backend && npm run backfill:imdb          # --dry-run pour prévisualiser
```

Les correspondances ambiguës sont listées à la fin pour arbitrage manuel.

```
backend/src/
  db/          connexion SQLite + migrations (jouées au boot)
  routes/      auth, admin, shows, movies, explore, profile
  services/    tvmaze.js, cinemeta.js, itunes.js, catalog.js (cache)
frontend/src/
  pages/       Series, Movies, Explore, Profile, Admin
  components/  NavBar, PosterCard, ProgressBar
```
