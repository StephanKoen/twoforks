# Two Forks, One Plate

Stephan and Meg's cookbook app. Plain HTML and JavaScript in `public/`, one Vercel Function in `api/index.js`, Postgres through `DATABASE_URL`.

- **Database:** add Neon from the project's Storage tab. Tables are created on the first request.
- **Claude:** `lib/ai.js` uses Vercel AI Gateway with the token Vercel gives each request, so there is no key to set. If the account may not use Claude (free credit only), it uses Gemini 2.5 Flash instead. Internet search needs paid credit.
- **First run:** open the app and enter the one-time setup code. Only its SHA-256 fingerprint is in the code. To change it, set `SETUP_HASH` to a new fingerprint.
- **Adding people:** Settings, then Invite. An invite for an existing name resets that person's password.
- **Starting recipes:** `lib/seed.json`, loaded once at setup.
- **After changing files in `public/`:** raise the number in `C` in `sw.js`.
- **Photos:** shrunk on the phone, stored in Postgres (`photos` table), served only to signed-in people. "Download all recipes" does not include them.
- **Recipe from a photo:** `POST /api/snap` sends up to 4 photos to Claude and returns a draft. The photos are not stored.
- **Avatars:** put image files in `public/avatars/` and list them in `AVATARS` in `public/app.js`.
