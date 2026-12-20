# QUANT — Standalone Deployment Guide

This package contains the full source code, TypeScript config (`tsconfig.json`), Vite config (`vite.config.ts`), Netlify config (`netlify.toml`), compiled frontend bundle (`dist/`), and Express backend (`server.ts`).

> **Security note:** No real API keys, `.env` files, database passwords, or private uploaded files are included in this archive. Set your secrets in your host's **Environment Variables** dashboard using `.env.example` as a checklist.

---

## Important: Netlify vs. Full-Stack Hosting

QUANT includes a persistent **Node.js + Express backend** (`server.ts`) that:
- Stores uploaded books (PDF, EPUB, DOCX, TXT) and cached TTS audio on disk (`./storage`).
- Connects to **PostgreSQL** via Drizzle ORM.
- Calls server-side voice & AI APIs (Speechify, Gemini, OpenRouter).

**Netlify alone only hosts static frontends and short-lived serverless functions**—it cannot run `server.ts` continuously or keep uploaded book files on local disk.

---

## Option A — Recommended: Single Full-Stack Host (Render / Railway / Fly.io / Cloud Run)

Deploy the entire app (frontend + backend together) on one Node.js service:

1. Upload/push this project to your host.
2. Attach a **PostgreSQL** database and a **persistent disk** mounted at `./storage`.
3. Set all variables listed in `.env.example` inside the host's **Environment Variables** panel.
4. Run database migrations once:
   ```bash
   npx drizzle-kit push --config src/db/drizzle.config.ts
   ```
5. Build and start commands:
   - **Build:** `npm install && npm run build`
   - **Start:** `npm start`
6. Check TypeScript at any time with:
   ```bash
   npm run lint
   ```

---

## Option B — Frontend on Netlify + Backend Hosted Elsewhere

1. Deploy the backend (`server.ts`) using **Option A** above and copy its HTTPS URL (for example, `https://quant-api.onrender.com`).
2. Open `netlify.toml`, uncomment the `[[redirects]]` block for `/api/*`, and replace `https://YOUR-BACKEND-HOST.example` with your backend URL.
3. Deploy this folder (or connect your repo) to **Netlify**:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
4. Add your Netlify domain under **Firebase Console → Authentication → Settings → Authorized domains** so Google sign-in works on the live domain.
5. Make sure your backend environment variable `APP_URL` matches your live site URL.

---

## Local Development

```bash
cp .env.example .env
# Fill in your own credentials inside .env
npm install
npx drizzle-kit push --config src/db/drizzle.config.ts
npm run dev
```

The app runs on `http://localhost:3000`.
