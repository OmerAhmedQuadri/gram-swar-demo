# Gram Swar demo

A Telugu voice bot that takes village complaints, and a dashboard where officials act on them.

## Start it

```
pnpm install
pnpm check        # tests the key, the Telugu greeting and the bot
pnpm dev
```

Before `pnpm check`, copy `.env.example` to `.env.local` and add `GEMINI_API_KEY`. Works on Windows, WSL, Linux and Mac with Node 20.9 or newer. Run `pnpm install` again if you move the folder between Windows and WSL.

- Dashboard: http://localhost:3000
- Villager's phone: http://localhost:3000/call

Use Chrome and earphones. Without earphones the bot can hear itself and stop mid-sentence.

## Run the demo

1. On the villager's phone, press **Call** and report a problem in Telugu.
2. The complaint appears on the dashboard. Open it and assign an official.
3. Add a photo and press **Mark as fixed**. The villager's phone rings after 5 seconds.
4. Answer it. "Yes" closes the complaint. "No" or "partly" opens it again.
5. To show duplicates, call again before closing it and report the same problem.

**Start a new demo** clears the complaints, so the next take begins at 00001. The language menu has Hindi and English for testing without Telugu.

## Change things

| What | Where |
| --- | --- |
| Panchayat name, wards, officials, categories, fixed Telugu lines | `gram.config.js` |
| How the bot behaves, and what it can do | `lib/bot.js` |
| Ticket rules and data | `lib/db.js` |
| The web call | `lib/voice.js` |

## Put it online

The server keeps no data. Complaints, photos and call recordings all go to Supabase, and the tables are created on the first visit.

1. Create `.env.local` with `GEMINI_API_KEY`, `DEMO_PASSCODE` and `DATABASE_URL` (Supabase "Session pooler" string).
2. Install, check the database and build: `pnpm install && pnpm check:db && pnpm build`
3. Keep it running: `pm2 start node_modules/next/dist/bin/next --name gram-swar -- start -p 3001 -H 127.0.0.1 && pm2 save`
4. Point nginx at `http://127.0.0.1:3001`, set `client_max_body_size 10m;` for photos, and add https with certbot. The microphone only works on `https` links.

To update later: `git pull && pnpm install && pnpm build && pm2 restart gram-swar`

## The phone line (Sarvam)

Villagers call a normal number. Sarvam answers it and uses this app to save the complaint.

- `GET /api/bot/setup` gives the instructions to paste into the agent. Add `?kind=callback` for the agent that calls back.
- `POST /api/bot` runs a tool: `{ "tool": "review_complaint", "phone_call_id": "...", "caller_number": "...", "category": "...", ... }`
- `POST /api/bot/call-ended` receives every finished call, with its words.
- Send `BOT_SECRET` in the `x-bot-secret` header for all three.

"Mark as fixed" rings the villager's own phone once every Sarvam value in `.env.example` is filled in. Provider code is in `lib/phone.js`. The number shown on the dashboard is `phoneNumber` in `gram.config.js`.

## Tests

`pnpm check` talks to the real bot, and `pnpm check spam` checks that it recognises an advertisement. `pnpm test` checks the ticket rules. `pnpm test:phone` plays the part of the phone provider. `pnpm test:browser` runs the full demo in Chrome with a stand-in for Google's voice service (Linux or WSL only).
