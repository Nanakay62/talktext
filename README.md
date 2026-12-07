# Adei's TalkText (English MVP)

A calm, high-contrast live-captioning Progressive Web App (PWA) built for a reader with a hearing impairment on iPhone.

- **One-phone mode (default):** Full-screen captions with a liquid-glass floating top status pill and bottom action bar (`Start / Pause`, `Keyboard`, `Add a phone`), `en-GH` default speech recognition (switchable in Settings to `en-US` / `en-GB`), Light and Dark themes, a `Reduce transparency` accessibility toggle, and **zero sign-in or database dependency**.
- **Extra speaker phones (1–8, atomic turn-taking):** Speakers open `/join?code=123456` (via QR code or Share link) with no install or account needed, wait for approval, and tap **Tap to talk**. Only one speaker holds the turn at a time; other phones see `<name> is speaking` with their talk button disabled. Turns release on tap, after 10 seconds of silence, on disconnect, or when the reader taps **End turn**. The reader's mic pauses automatically whenever a speaker holds a turn.

---

## 1. Local Development

```bash
npm install
npm run dev
```

Run automated unit & component tests and production build checks:

```bash
npm test
npm run build
```

> **Note:** One-phone mode works immediately without any `.env.local` file.

---

## 2. Supabase Free Plan Setup (Needed Only for Extra Phones)

1. Create a free project at [supabase.com](https://supabase.com).
2. Enable **Anonymous Sign-Ins**:
   - Open **Authentication → Sign In / Providers** (or **Auth → Settings**) and turn ON **Allow anonymous sign-ins**.
3. Run the 4 SQL migration files in order inside the **SQL Editor**:
   1. [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql)
   2. [`supabase/migrations/002_rls_and_functions.sql`](supabase/migrations/002_rls_and_functions.sql)
   3. [`supabase/migrations/003_realtime_policies.sql`](supabase/migrations/003_realtime_policies.sql)
   4. [`supabase/migrations/004_turn_taking.sql`](supabase/migrations/004_turn_taking.sql)
4. Copy your **Project URL** and **public `anon` / publishable key** (Settings → API) into `.env.local`:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY
   ```
   **Never** put the `service_role` or secret key in the frontend or `.env`.

### Supabase Free Plan Inactivity Notice
Supabase Free Plan projects automatically pause after **7 days of Postgres database inactivity** (API/Auth pings alone do not reset the timer).
- **One-phone mode keeps working** even when Supabase is paused or unreachable.
- If extra-phone mode stops connecting after an unused week, open your Supabase Dashboard and click **Resume Project** (restores in a couple of minutes without data loss).

---

## 3. Deploying to Vercel Free Plan (HTTPS Required for Microphone)

1. Push this repository to GitHub/GitLab/Bitbucket and import it into [vercel.com](https://vercel.com).
2. Framework preset: **Vite** (`npm run build`, output directory `dist`). `vercel.json` is already included for `/join` routes.
3. Add environment variables in Vercel Project Settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy. HTTPS is provisioned automatically.

---

## 4. Real-Device Acceptance Checklist

1. **One-phone isolation & Liquid Glass check:** Confirm Home (`/`) captions, pauses, toggles the keyboard tray, resizes (`>= 28px`), switches Light/Dark themes, and toggles `Reduce transparency` with no sign-in or room. Check Safari blur over scrolling captions.
2. **Cross-network extra phones:** Reader on Wi-Fi, speaker on mobile data (4G/5G).
3. **Security & approval:** Verify an unapproved phone cannot read or write room data; verify a **Removed** phone immediately stops receiving/sending and cannot re-subscribe; verify 6 wrong codes in a row trigger the rate limit.
4. **Atomic turn-taking (3 speakers):** Join 3 speaker phones with distinct names; tap **Tap to talk** on Speaker 1 and verify Speakers 2 & 3 see `<name> is speaking` with their talk button disabled. Confirm turn releases on tap, after ~10 seconds of silence, on disconnect, or when the reader ends the turn.
5. **No double-captioning:** Turn on a speaker phone turn while the reader phone is listening; confirm the reader status switches to `<name> is speaking` automatically (without tapping Pause) and resumes when the turn ends.
6. **Recovery:** Pause and resume; lock and unlock the iPhone screen; toggle Airplane Mode for 10 seconds while a speaker sends a message and confirm missed captions catch up on reconnect.
7. **QR code & Share link:** Verify `/join?code=123456` pre-fills the code on iPhone and Android, with and without the PWA installed.
8. **iPhone Safari vs Home Screen PWA:** Test microphone and speech recognition in Safari first, and separately after **Add to Home Screen**. If the Home Screen PWA hits iOS speech restrictions, verify the Safari fallback banner appears.
9. **End session cleanup:** Tap **End multi-phone session** in **Add a phone** and confirm the room, members, and messages are deleted in Supabase.
