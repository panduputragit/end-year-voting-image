# Yearbook — End-Year Photo Voting

Anonymous end-of-year photo album with an admin voting dashboard. Built with Next.js 16 App Router, React 19, TypeScript, and Tailwind CSS 4.

## Run locally

Configure an admin password and cookie-signing secret in `.env.local` before starting:

```env
ADMIN_PASSWORD=use-a-long-unique-password
ADMIN_SECRET=use-a-different-random-secret
# Local Supabase instance for npm run dev
SUPABASE_URL_LOCAL=http://127.0.0.1:54321
SUPABASE_SECRET_KEY_LOCAL=your-local-service-role-key

# Production Supabase project; used only when NODE_ENV=production
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-production-secret-key
```

Then run:

```bash
npm install
npm run dev
```

Open http://localhost:3000. Admin dashboard: http://localhost:3000/admin. `npm run dev` uses only `SUPABASE_URL_LOCAL` and `SUPABASE_SECRET_KEY_LOCAL`; production uses only `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. This keeps local uploads, images, votes, and settings in a separate Supabase project. Create the same schema, storage bucket, and RPC migrations in both environments. Missing local variables intentionally fail rather than falling back to production.

## Features

- Anonymous gallery and image uploads (JPG, PNG, WEBP; 4 MB max via Server Action).
- Server-side image signature/type validation, generated filenames, required photo names.
- One vote per visitor using HTTP-only cookie and server-side records.
- Admin-only voting ranking with total photos, total votes, and most-voted photo.

Anonymous votes are not identity-proof. Visitors can bypass the limit by clearing cookies, switching devices, or using automated clients. Local JSON files also lack cross-process locking; simultaneous requests or multiple instances can race. For stronger enforcement, use a database with unique constraints, rate limiting, and shared object storage.
