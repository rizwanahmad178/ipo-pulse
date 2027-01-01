# IPO Pulse live data setup

The static GitHub Pages site reads a small JSON snapshot from a Cloudflare Worker. The Worker fetches live IPO data at request time; it does not persist or mirror the provider's data.

## Required accounts and secrets

1. Create a free API key at https://fin.ejiapi.com/ipo (choose IPO API).
2. Create a Cloudflare account and a Workers API token with permission to deploy Workers.
3. In GitHub, open Settings → Secrets and variables → Actions → New repository secret. Add:
   - `EJI_API_KEY`: your EJI API key
   - `CLOUDFLARE_API_TOKEN`: your Cloudflare API token
   - `CLOUDFLARE_ACCOUNT_ID`: your Cloudflare account ID
4. Open Actions → Deploy IPO Pulse API Worker → Run workflow.
5. The Worker endpoint will be `https://ipo-pulse-api.<your-workers-subdomain>.workers.dev/api/snapshot`. Copy the actual URL from the Cloudflare Workers dashboard.

The website's API URL is configured separately after the Worker is deployed.

## Data and limitations

- Mainboard IPO calendar, price bands, dates, subscription snapshots and GMP observations are provided by EJI API.
- Attribution is displayed as `Data: EJI API`.
- GMP is unofficial, off-exchange and may be inaccurate, delayed or absent. It is not a listing-price forecast or investment advice.
- The provider's beta terms permit displaying results in your own app and keeping copies for up to 24 hours; this Worker proxies data at request time rather than committing provider data into Git history.
- Provider coverage is based on NSE data; BSE-only issues and BSE bids may be absent.
