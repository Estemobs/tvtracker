# Contribution

Thank you for wanting to contribute to TVTracker!

## Bugs and ideas

- Open an issue with a clear title and the steps to reproduce.
- Say which version you use (Docker image or commit).

## Development

```bash
# Backend (Node 22)
cd backend && npm install
JWT_SECRET=dev ADMIN_EMAIL=admin@test.com ADMIN_USERNAME=admin ADMIN_PASSWORD=adminpass npm run dev

# Frontend (another terminal)
cd frontend && npm install
npm run dev
```

## Pull requests

1. Describe the problem you solve and test locally.
2. Keep the PR small and focused.
3. Check that the application starts with `docker compose up -d --build`.
4. Mention the related issue in the description.

The code style follows the existing conventions (see `backend/src/` and `frontend/src/`).
