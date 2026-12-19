# siddhartha-profile-mailer

Private Cloudflare Worker ($0) that holds the Cloudflare Email Routing `send_email` binding for `siddharthaudatala.com`.

- `workers_dev: false` and `preview_urls: false` — no public internet URL exists.
- Bound to Cloudflare Pages (**Production only**) as a Service Binding named **`MAILER`**.
- Can only ever deliver to the verified `destination_address` in `wrangler.jsonc`.

## One-time deploy
```bash
npx wrangler deploy -c workers/mailer/wrangler.jsonc
```
