# Deploy Main to Vercel

| Setting | Value |
| --- | --- |
| GitHub repository | `GFA26SE39-FA26SE103/Front-End` |
| Production branch | `main` |
| Project name | `supermarketops` |
| Framework preset | Vite |
| Root directory | `./` (this repository root) |
| Node.js | `24.x` (pinned in `package.json`) |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Frontend domain | `supermarketops.kitsuracloud.com` |
| Backend origin | `https://supermarket-api.kitsuracloud.com` |

## 1. Import and deploy

1. In Vercel, select **Add New / Create New → Project** and connect GitHub.
2. Grant the Vercel GitHub integration access to the Front-End repository. If it is not listed, check the selected GitHub account/organization and integration access.
3. Import Front-End, name the project `supermarketops`, and confirm the settings above. The checked-in `vercel.json` supplies the framework/build/output settings and SPA fallback.
4. Before selecting **Deploy**, add this variable for **Production**:

   ```env
   VITE_API_URL=https://supermarket-api.kitsuracloud.com
   ```

   Use the origin without `/api`: the application supplies endpoint paths. Vite embeds this value at build time, so changing it requires a new deployment. `.env.production.example` is a reference, not an automatically loaded env file. Do not upload backend `api.env` or server secrets to this frontend project.

5. Deploy, then confirm **Settings → Git / Environments** identifies `main` as the Production branch. Future pushes to that branch deploy Production automatically.

Keep `VITE_WEBRTC_USE_APP_TOKEN` disabled/default unless MediaMTX is configured to validate the application's JWT. Camera playback uses the HTTPS stream URL supplied by the API; a working live camera source is still required.

## 2. Attach the domain

1. Open **Project → Settings → Domains** and add `supermarketops.kitsuracloud.com` to Production.
2. Copy the **exact CNAME target shown by this Vercel project**.
3. DNS checked on 2026-12-09 is hosted by P.A Vietnam (`dnssec1.pavietnam.vn`, `dnssec2.pavietnam.vn`, `dnssecbak.pavietnam.net`). The hostname currently has a CNAME to `kitsuracloud.ddns.net`. In P.A Vietnam, edit that existing `supermarketops` record to the Vercel target, rather than adding a second CNAME for the same host:

   | Field | Value |
   | --- | --- |
   | Name / Host | `supermarketops` |
   | Type | `CNAME` |
   | Target / Value | The exact target Vercel supplies |
   | TTL | Provider default, or `3600` |

4. If Vercel requests domain ownership verification, also add its exact TXT record. Wait for **Valid Configuration** and the HTTPS certificate to become ready.

Do not point this frontend hostname at the backend VM or change the existing API/stream records. A single subdomain can use Vercel while the rest of the domain stays with the current DNS provider; changing nameservers is unnecessary. If P.A Vietnam is only the registrar, edit the records at the provider identified by the domain's active nameservers.

## 3. Main API CORS

The Main API must allow the exact browser origin:

```text
https://supermarketops.kitsuracloud.com
```

Its persistent runtime setting is an indexed `Cors__Origins__N` entry in `/opt/capstone/backend-main/api.env`. Preserve existing origins and use the next unused index; do not enable a wildcard for Vercel preview hosts. Back up the private env file on the VM, recreate only the Main API with the current image/Compose configuration, and verify readiness and CORS preflight. No database change is needed.

The generated `vercel.app` hostname does not become an allowed API origin automatically. Use the configured custom domain for acceptance testing. Additional preview origins require an explicit CORS decision.

Main runtime verified on 2026-12-09: `Cors__Origins__2` allows the custom domain, both prior localhost origins remain allowed, and an unrelated origin receives no CORS permission. The API was recreated with the same image; the SQL Server container and mounts were unchanged. A private env backup remains on the VM.

## 4. Verify

- Open `https://supermarketops.kitsuracloud.com` and sign in with an authorized demo account.
- Open Schedule or another permitted page, then refresh it: the SPA fallback must prevent a hosting 404.
- In browser Network, API requests must target `https://supermarket-api.kitsuracloud.com`, with no localhost or Dev API calls.
- Check a floor-map image, a notification view and a live camera when its RTSP source is online. Confirm no browser CORS or mixed-content errors.

Local preparation checks:

```powershell
$env:VITE_API_URL = 'https://supermarket-api.kitsuracloud.com'
npm run build
npm run lint
```

References: [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), [custom domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain), [environment variables](https://vercel.com/docs/environment-variables), [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).
