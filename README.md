# Yearbook — End-Year Photo Voting

Anonymous end-of-year photo album with an admin voting dashboard. Built with Next.js 16 App Router, React 19, TypeScript, and Tailwind CSS 4.

## Run locally

Configure an admin password and cookie-signing secret in `.env.local` before starting:

```env
ADMIN_PASSWORD=use-a-long-unique-password
ADMIN_SECRET=use-a-different-random-secret
```

Then run:

```bash
npm install
npm run dev
```

Open http://localhost:3000. Admin dashboard: http://localhost:3000/admin. Uploaded images and JSON records live in `public/uploads/` and `data/`; both are git-ignored. Use a persistent writable filesystem and a single Node server/container. Local JSON storage is not suitable for serverless or multiple instances.

## Features

- Anonymous gallery and image uploads (JPG, PNG, WEBP; 8 MB max).
- Server-side image signature/type validation, generated filenames, required photo names.
- One vote per visitor using HTTP-only cookie and server-side records.
- Admin-only voting ranking with total photos, total votes, and most-voted photo.

Anonymous votes are not identity-proof. Visitors can bypass the limit by clearing cookies, switching devices, or using automated clients. Local JSON files also lack cross-process locking; simultaneous requests or multiple instances can race. For stronger enforcement, use a database with unique constraints, rate limiting, and shared object storage.
