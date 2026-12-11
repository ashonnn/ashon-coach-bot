# Ashon Coach — Telegram accountability bot

A strict-coach Telegram bot that gives me a daily plan, checks in during the day and keeps a simple income/expense log. It runs 24/7 for free on **Cloudflare Workers** with a **D1 (SQLite)** database — no server, no computer left on.

## What it does

- **08:00** — sends the day's tasks (Python, English, master's research, sport) from a weekly plan; unfinished tasks from yesterday are carried over
- **13:00 / 19:00** — check-ins: mark tasks done with `/done 1 3`
- **21:00** — reminds me if the daily report (`/report ...`) is missing
- **Sunday 20:00** — weekly summary: completion rate and spending by category
- Money log straight from chat: `-2500 food`, `+81000 salary`, `/undo` removes the last entry

## Stack

- JavaScript (ES modules) on Cloudflare Workers
- Telegram Bot API via webhook (requests verified with a secret header)
- Cloudflare D1 (SQLite) — schema in [`schema.sql`](schema.sql)
- Cron Triggers for scheduled messages (5 cron jobs, see [`wrangler.toml`](wrangler.toml))

## Run it yourself

```bash
npm install
npx wrangler d1 create coach-db            # put the id into wrangler.toml
npx wrangler d1 execute coach-db --remote --file=schema.sql
npx wrangler secret put BOT_TOKEN          # token from @BotFather
npx wrangler secret put WEBHOOK_SECRET     # any random string
npx wrangler deploy
```

Then point the Telegram webhook at the worker URL with the same secret:

```
https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<WORKER_URL>&secret_token=<WEBHOOK_SECRET>
```

Secrets are never stored in the code: they live in Wrangler secrets (and in `.dev.vars` locally, which is git-ignored).
