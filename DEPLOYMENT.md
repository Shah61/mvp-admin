# Deploying the whole system (free tier)

You will create four things, in this order:

| # | What | Where | Cost |
| --- | --- | --- | --- |
| 1 | Database | **Neon** (Postgres) | Free |
| 2 | Backend API | **Render** (from `backend/` in this repo) | Free |
| 3 | Admin website | **Vercel** (from `frontend/` in this repo) | Free (see note on commercial use) |
| 4 | Guest app + kitchen screen | **Firebase Hosting** or **Vercel** (the *Food-MVP* repo) | Free |

Plus the AI key you already have (OpenRouter).

Allow about 45 minutes the first time. Do it at least a day before a pitch, so you can test from your phone.

> **Monorepo in one sentence:** this one GitHub repository contains two apps. You connect the *same* repository to Render and to Vercel, and give each one a different **Root Directory** (`backend` for Render, `frontend` for Vercel). Each host then only looks inside its own folder, as if it were its own repository.

---

## 0. Put the code on GitHub

1. On GitHub, create a new **private** repository, for example `food-ordering-admin`. Don't add a README (we have one).
2. In a terminal:

```bash
cd ~/Desktop/food-ordering-admin
git add .
git status
```

3. Check the list. It must **not** contain any `.env` file (only `.env.example`), `node_modules`, `dist`, local assistant configuration, test reports or screenshots. The `.gitignore` excludes these artifacts.

```bash
git commit -m "Admin website and shared backend"
git remote add origin https://github.com/<your-user>/food-ordering-admin.git
git push -u origin main
```

---

## 1. Database: Neon

1. Sign up at **neon.com** (GitHub sign-in is fine). No card needed.
2. **Create project** → name `food-ordering`, Postgres version: the default, **Region: AWS Asia Pacific (Singapore)** (closest to Malaysia, and the same region as the Render service below).
3. On the project dashboard click **Connect**. Turn on **Connection pooling**, then copy the connection string. It looks like:

```
postgresql://neondb_owner:xxxxxxxx@ep-something-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

Keep it somewhere private (a password manager). It is a password. You don't need to create any tables: the backend does it on its first start, and also loads the sample menu.

---

## 2. Backend: Render

1. Sign up at **render.com** with GitHub. No card needed for the free plan.
2. **New → Web Service** → pick your `food-ordering-admin` repository.
3. Fill in:

| Setting | Value |
| --- | --- |
| Name | `food-ordering-api` (this becomes `https://food-ordering-api.onrender.com`; Render may add letters if the name is taken) |
| Region | **Singapore** |
| Branch | `main` |
| **Root Directory** | `backend` |
| Runtime | Node |
| **Build Command** | `npm ci --include=dev && npm run build` |
| **Start Command** | `npm start` |
| Instance Type | **Free** |

4. Under **Environment Variables**, add:

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` |
| `DATABASE_URL` | the Neon string from step 1 |
| `AUTH_SECRET` | a long random value. Run `openssl rand -hex 32` in a terminal and paste the result |
| `ADMIN_EMAIL` | the owner's sign-in email |
| `ADMIN_PASSWORD` | a unique password (at least 8 characters). Typed in here, never stored in GitHub. Used once to create the account; change it later in Settings |
| `OPENROUTER_API_KEY` | your OpenRouter key |
| `OPENROUTER_MODEL` | `openai/gpt-6-luna` (what we tested), or e.g. `google/gemini-2.5-flash` for Gemini |
| `PUBLIC_API_URL` | `https://food-ordering-api.onrender.com` (your service address, no slash at the end) |
| `ALLOWED_ORIGINS` | leave **empty for now**; you fill it in at step 5 |

5. Open **Advanced** → **Health Check Path** → `/api/health`.
6. **Create Web Service.** The first build takes 2–4 minutes. When the log says `listening on …(production)`, open `https://<your-service>.onrender.com/api/health`. You should see `{"ok":true,…}`. `…/api/health/db` also checks the database.

If the log says `[startup] failed: …`, the message tells you which setting is missing.

*Alternative: Railway.* New Project → Deploy from GitHub repo → in the service's **Settings** set **Root Directory** to `/backend` (the included `backend/railway.json` provides the build and start commands) and add the same variables. Railway has no free tier after the trial (Hobby is US$5/month), so Render is the default here.

*Alternative: Blueprint.* Render can read `render.yaml` from this repo (**New → Blueprint**). It creates the same service and asks you for the secret values.

---

## 3. Admin website: Vercel

1. Sign up at **vercel.com** with GitHub.
2. **Add New → Project** → import `food-ordering-admin` again (the same repository).
3. Fill in:

| Setting | Value |
| --- | --- |
| **Root Directory** | click *Edit* and choose `frontend` |
| Framework Preset | Vite (detected) |
| Build Command | `npm run build` (default) |
| Output Directory | `dist` (default) |

4. **Environment Variables:**

| Key | Value |
| --- | --- |
| `VITE_API_URL` | `https://food-ordering-api.onrender.com` |
| `VITE_CUSTOMER_APP_URL` | the guest app address from step 4 (fill it in later and redeploy if you don't know it yet) |

5. **Deploy.** You get an address like `https://food-ordering-admin.vercel.app`.

These two values are public by design (they end up in the browser). Never put a key or password in a `VITE_` variable.

---

## 4. Guest app and kitchen screen

This is the other repository (*Food-MVP*). Choose **one** of the two options.

### Option A: Firebase Hosting (keeps your existing setup)

`firebase.json` is already in the guest repo. Firebase builds on your computer, so the address of the backend goes in a local file:

```bash
cd ~/Desktop/MVP
printf 'VITE_API_URL=https://food-ordering-api.onrender.com\nVITE_AI_PROVIDER=openrouter\n' > .env.production.local
npm install
npm run build
npx firebase-tools login          # first time only
npx firebase-tools use --add      # pick your Firebase project, first time only
npx firebase-tools deploy --only hosting
```

The address is `https://<project-id>.web.app`. `.env.production.local` is git-ignored. It holds no secrets, only the API address. Hosting stays on the free **Spark** plan; nothing else in Firebase is used.

### Option B: Vercel

Import the *Food-MVP* repository in Vercel (Root Directory: leave as is), and add `VITE_API_URL=https://food-ordering-api.onrender.com` and `VITE_AI_PROVIDER=openrouter`. `vercel.json` is already there.

---

## 5. Connect the addresses (don't skip)

The backend only accepts browsers coming from your own websites.

1. Render → your service → **Environment** → set
   `ALLOWED_ORIGINS` = `https://<project-id>.web.app,https://food-ordering-admin.vercel.app`
   (your real addresses, comma-separated, no spaces, no slash at the end; add `https://<project-id>.firebaseapp.com` too if you use Firebase). Save: Render redeploys by itself.
2. If you skipped `VITE_CUSTOMER_APP_URL` in step 3, set it now in Vercel → admin project → Settings → Environment Variables, then **Deployments → ⋯ → Redeploy**.

## 6. Keep the backend awake for a demo (recommended)

A free Render service goes to sleep after 15 minutes without visitors; the first visit after that takes about a minute. The guest app and kitchen show a friendly "waking up" screen meanwhile, but in a pitch you don't want to wait.

- **Simplest:** open `https://<your-service>.onrender.com/api/health` about 2 minutes before the meeting.
- **Always on:** create a free monitor at **cron-job.org** or **UptimeRobot** that calls `https://<your-service>.onrender.com/api/health` every 10 minutes. Render's 750 free hours a month cover one service running all month (31 × 24 = 744 hours).

Use `/api/health`, **not** `/api/health/db`: the light check doesn't touch the database, so Neon can still sleep and stays well inside its free compute allowance.

## 7. Check it works (5 minutes)

1. Admin → sign in → **Menu & stock** → mark an item **Sold out**.
2. Guest app on your phone → `/table/12` → open the menu: the item shows *Sold out today*. Ask the AI waiter for it: it says it's sold out and suggests something else.
3. Set it back to **Available**, give it a stock of 2, order 2 from the phone → the admin shows 0 left and the item turns sold out by itself.
4. Kitchen tablet → `/kitchen` (no PIN) → the order is there. Tap **Start preparing**: the phone updates.
5. Admin → **Orders** → open the order → **Cancel order** with *Put items back in stock* on → stock returns to 2.

---

## Costs and free-tier limits (checked December 2026)

| Service | Free allowance that matters here | What happens at the limit | First paid step |
| --- | --- | --- | --- |
| **Neon** Postgres | 1 GB storage per project, 100 compute-hours per project per month, 5 GB data transfer; sleeps after 5 min idle, wakes in well under a second | No surprise bills. Compute pauses until next month, or writes fail once storage is full | Pay-as-you-go Launch plan |
| **Render** web service | 750 instance-hours/month, sleeps after 15 min idle, about 1 min to wake; no persistent disk | Service stops until next month if hours run out (one service can't run out) | Starter, about US$7/month: no sleep |
| **Vercel** Hobby | Generous for a static site | Hobby is for **personal, non-commercial** use. Fine for a pitch demo; for a paying client use Pro (US$20/month) or host the admin on Firebase/Netlify | Pro US$20/user/month |
| **Firebase Hosting** (Spark) | 10 GB storage, 360 MB/day transfer | Hosting stops serving until the next day | Blaze (pay-as-you-go) |
| **OpenRouter** | Pay per use | The key stops working when credit runs out | Our tests: about US$0.0008 per guest message with `openai/gpt-6-luna` |

**Estimated monthly cost for pitching:** US$0 for hosting, plus AI usage (a 10-message order is under one US cent with the tested model).

**Why this stack:**

- **Neon** because its free database never expires and never pauses the project. Render's own free Postgres is deleted after 30 days. Supabase pauses free projects after a week without activity, which is risky between pitches.
- **Postgres** because stock and orders need real transactions with row locks for the "two guests, one last portion" case.
- **Photos** are stored in the database (resized in the browser to ~100–300 KB each) and served with long caching. Firebase Storage now needs the paid Blaze plan, and Render's disk is wiped on every restart. About 2,000 photos fit within the 1 GB.

**When a client signs:** move the backend to Render Starter (no sleep), keep Neon (upgrade when you pass 1 GB), and put the admin on a paid Vercel plan or Firebase Hosting.

Sources: render.com/docs/free · neon.com/pricing · neon.com/faqs (free plan limits) · supabase.com/pricing and its free-project pausing FAQ · docs.railway.com/pricing/plans · vercel.com/docs/plans/hobby · firebase.google.com/pricing · openrouter.ai/models.

---

## Everyday tasks

- **Change the AI model:** Render → Environment → `OPENROUTER_MODEL` → save. No code change.
- **Start with a blank menu for a real client:** create a new Neon project, set `SEED_SAMPLE_MENU=false` and the new `DATABASE_URL`, then build the menu in the admin.
- **Forgot the admin password:** in Neon's SQL editor run `delete from admin_users;`, then restart the Render service. The account is created again from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
- **Back-ups:** Neon keeps a short restore window on the free plan. Before a client goes live, export with `pg_dump "<DATABASE_URL>" > backup.sql`.
