# Deploying Elsku to Cloudflare (₦0 / $0 Free Tier)

This guide deploys Elsku to **Cloudflare Workers + D1 (SQLite) + R2 (Media Storage)** with a free HTTPS URL (`https://kora-social.<your-subdomain>.workers.dev`) — no paid domain or credit card required to start.

---

## 1. Prerequisites
1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Install dependencies & Cloudflare CLI:
   ```bash
   npm install
   npm install -D wrangler @opennextjs/cloudflare
   ```
3. Authenticate Wrangler:
   ```bash
   npx wrangler login
   ```

---

## 2. Create the Free D1 Database
```bash
npx wrangler d1 create kora-db
```
Copy the `database_id` printed in the terminal and paste it into `wrangler.jsonc` under `d1_databases[0].database_id`.

Apply the schema migration:
```bash
npx wrangler d1 migrations apply kora-db --remote
```

---

## 3. Create the Free R2 Media Bucket
```bash
npx wrangler r2 bucket create kora-media
```

---

## 4. (Optional) Configure Telegram Backup & Ops Secrets
Only if you want secondary Telegram channel alerts/backups:
```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_LOG_CHANNEL_ID
npx wrangler secret put TELEGRAM_BACKUP_CHANNEL_ID
npx wrangler secret put TELEGRAM_ALERT_CHANNEL_ID
```
*(Skip this step if you don't need Telegram — Elsku runs 100% fine without it.)*

---

## 5. Build & Deploy to Cloudflare Workers
```bash
npx @opennextjs/cloudflare build
npx wrangler deploy
```
Wrangler will output your live HTTPS URL (e.g., `https://kora-social.yourname.workers.dev`).

---

## 6. Custom Domain (Optional Later)
When you purchase a domain later, go to **Cloudflare Dashboard → Workers & Pages → kora-social → Settings → Domains & Routes → Add Custom Domain**. HTTPS certificates are provisioned automatically for free.

## 7. Rollback Procedure
If a deployment has an issue, roll back instantly to the previous version:
```bash
npx wrangler rollback
```
