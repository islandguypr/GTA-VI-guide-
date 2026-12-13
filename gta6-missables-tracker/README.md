# 🌴 GTA VI — Vice City Missables Guide & Chapter Tracker

A neon Vice City–themed **Grand Theft Auto VI** missable mission, unique weapon, custom vehicle, collectible card, and manual save-slot tracker based on IGN's GTA 6 chapter-by-chapter missables guide.

Built for **Cloudflare Workers + Static Assets + Cloudflare KV** with automatic **GitHub Actions** deployment.

## Features

- **All 5 Chapters Covered (IGN Guide):**
  - **Ch. 01 — Just Like Paradise** *(Key Lento)*: Donnie's H&L .38 Revolver & Aviators, Shirley's questline, Find the Lost Drugs, Ring the Bell! & Rusty Anchor gear, Lucia's yacht sunglasses, Tomás Necklace, Andy's Jacket, Macizo Cigars, Balcony Meditation, and the \$5,000 BuckMe Family Savings cutoff before *Tourist Trap*.
  - **Ch. 02 — Paradise Lost** *(Port Gellhorn / Starlet Motel)*: *Ambulance Chaser* before *Slam Dunk*, all 3 Starlet Motel collectible cards (Vicki, Victor Maravilla, Bryson Powers), Motel books, Vicki's *Delights* stage dance, Wyman's parking-lot car encounters, Lucia's Ch. 2 hair warning, and Port Gellhorn optional strands before *Checking Out*.
  - **Ch. 03 — Tits, Ass, Drug Money** *(Vice City / Bayside Apartments)*: Vanessa's Pink Pfister Growler & Del Rio Blvd Garage laptop puzzle, Monty's 1922 Gold Pistol (*The Missing Link*), Gil's Kalinga .50 Pistol (*Safe Word*), *Dubious Provenance* & Crowex Watch, *Race Against Yago*, Cartel Heist prep, Cut-Off Tool, Snap Gun & Randy's Wish List.
  - **Ch. 04 — Vice City, Baby** *(Ocean Beach / Y Hotel)*: *Bad Driver!* & Felipe's Declasse '80 Impaler before *Power Play*, Shayna's hourglass call (*This Is a Free Call From...*), Francisco's LMG 6 (*VCIA Takedown*), Free Nola Attire choice (*Watch It*), Eddie Acosta's rooftop party, and *Sunset* front-desk cutoff.
  - **Ch. 05 — Top of the World, Ma** *(Endgame & Post-Game)*: *VC Baby* decision, pre-finale manual save outside Lucretia Law Group before *Protective Custody*, ending branches, and post-game free-roam safety net.
- **Vice City Neon UI & UX:**
  - Radial overall completion HUD + per-chapter progress bars
  - Instant search + Category, Risk Level, Protagonist, Hide Completed, and **Spoiler-Safe Blur** filters
  - Dedicated **Manual Save Slots** tab for all 6 IGN-recommended hard save checkpoints
  - **Cloudflare KV Cloud Sync** (optional username + PIN profile synced across phone, tablet, and PC) + offline-first `localStorage` + JSON backup export/import
  - Mobile-ready PWA with auto-generated neon **VI** Home Screen icon

## Live Cloudflare Workers URL

- Production Worker: `https://gta6-missables.islandguypr.workers.dev`
- Cloudflare Account ID: `bd54d08c2a3c3dc8f80fb2dab267fa16`
- KV Namespace (`GTA6_TRACKER_KV`): `ca6a92d3346349398c445de53e41394b`

## Push to GitHub & Enable Auto-Deploy

1. Create a new GitHub repository (e.g. `gta6-missables-tracker`).
2. Push this local repository to GitHub:
   ```bash
   cd gta6-missables-tracker
   git remote add origin https://github.com/<YOUR_USERNAME>/gta6-missables-tracker.git
   git push -u origin main
   ```
3. To auto-deploy on every push to `main`, choose **either**:
   - **Option A (Cloudflare Dashboard Git Integration — easiest):** In the Cloudflare Dashboard → **Workers & Pages** → **gta6-missables** → **Settings** → **Build**, connect your GitHub repo (Build command: leave empty, Deploy command: `npx wrangler deploy`).
   - **Option B (GitHub Actions workflow already included):** In your GitHub repo → **Settings → Secrets and variables → Actions**, add:
     - `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit + KV Edit token)
     - `CLOUDFLARE_ACCOUNT_ID` = `bd54d08c2a3c3dc8f80fb2dab267fa16`
