# Changelog

One section per version, newest first. Each version has a matching `vX.Y.Z` tag.

## 1.1.1 - 2027-01-01
### Fixed
- A movie no longer gets the release date, rating or JustWatch link of another film of the same series (#65). `npm run repair:dates` corrects the movies already saved.

## 1.1.0 - 2027-01-01
### Added
- The app and its documentation are in English (#60).
- The database is backed up every day and before each migration (#57).
- `TRUST_PROXY` setting, so login limits apply to each visitor behind a reverse proxy (#56).
### Fixed
- A movie added before the switch to Cinemeta can no longer be added a second time (#62).
- "Repair images" now replaces title logos, unrelated photos and dead links with the real poster (#62).
- The repair button of the admin page works again: every movie failed silently (#62).
- Completed shows reopen when new episodes come out (#54).
- Episodes ticked before they aired are unticked (#58).
### Security
- Avatars, HTTP timeouts and an httpOnly session cookie.

## 1.0.2 - 2026-10-28
- Movie recovery: documented procedure, and the script restores the source of each movie.
- Newly added and imported movies store their source.

## 1.0.1 - 2026-10-28
- Migration 010 no longer deletes the movies saved by users, and a recovery script is provided.

## 1.0.0
- First release.
