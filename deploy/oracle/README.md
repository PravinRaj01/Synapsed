# The Synapsed API on a free Oracle server

The API runs in Docker on an Oracle Cloud **Always Free** ARM server in Singapore, next to the Neon database. Caddy in front of it gets the HTTPS certificate. The website stays on Vercel. Merging to `main` redeploys the API.

```
browser -> Vercel (site, auth proxy) -> https://api-<ip>.sslip.io -> Caddy -> API container -> Neon (database, files)
```

## Getting the server (once)
Oracle's free ARM machines are often "out of host capacity", so `claim_instance.py` asks every couple of minutes until it gets one.

```
python -m venv ~/.oci/venv && ~/.oci/venv/Scripts/pip install oci     # once
python deploy/oracle/claim_instance.py --ssh-public-key ~/.ssh/oracle-synapsed.key.pub --interval 120
python deploy/oracle/open_ports.py                                      # ports 80 and 443
```
It needs `~/.oci/config` (an API key from the Oracle console) and the SSH key pair. It only ever asks for the free shape. Keep the laptop awake while it runs; it prints the public IP and beeps when it succeeds.

## First setup
```
scp -i ~/.ssh/oracle-synapsed.key deploy/oracle/setup_server.sh ubuntu@<ip>:
ssh -i ~/.ssh/oracle-synapsed.key ubuntu@<ip> "bash setup_server.sh"
```
Then, in `/opt/synapsed` on the server: `compose.yml`, `Caddyfile`, `deploy.sh` (the workflow copies them on every deploy) and **`.env`**, created by hand with mode 600:

- the API settings from `backend/.env` **except `DATABASE_URL_ADMIN`** (never on a server),
- `FRONTEND_ORIGIN`, `ATLASSIAN_CLIENT_ID`, `ATLASSIAN_CLIENT_SECRET`, `ATLASSIAN_REDIRECT_URI`, and `INTEGRATIONS_SECRET_KEY` (the same value as before, or stored Jira connections cannot be read),
- `API_HOST=api-<ip with dashes>.sslip.io` (a free name that points at the server's IP; Caddy uses it for the certificate).

## Automatic deploys
`.github/workflows/deploy-api.yml` builds the image on GitHub's arm64 runner, pushes it to `ghcr.io/pravinraj01/synapsed-api`, copies the compose files and runs `deploy.sh` on the server, then checks `/health` from outside. It needs:

| Where | Name | What |
| --- | --- | --- |
| Repository secret | `ORACLE_SSH_KEY` | a deploy-only private key (authorised on the server) |
| Repository secret | `ORACLE_HOST_KEY` | the server's host key line (`ssh-keyscan -t ed25519 <ip>`) |
| Repository secret | `ORACLE_HOST` | the server's public IP |
| Repository variable | `API_HOST` | the same value as `API_HOST` above (this also switches the workflow on) |

## Looking after it
```
ssh -i ~/.ssh/oracle-synapsed.key ubuntu@<ip>
cd /opt/synapsed
docker compose ps                      # is it up?
docker compose logs -f --tail 100 api  # what is it doing?
docker compose restart api             # restart the API
IMAGE_TAG=latest bash deploy.sh        # redeploy by hand
```
- **If it is down:** `docker compose up -d`; if the server itself is unreachable, reboot it from the Oracle console (Compute, Instances, Reboot). A free uptime monitor on `/health` (for example UptimeRobot) emails you.
- **Reclaimed or lost:** Oracle may stop a mostly idle Always Free server. Nothing precious lives on it (data is in Neon): get a new one with `claim_instance.py`, run `setup_server.sh`, put `.env` back, deploy.
- **Secrets** live only in `/opt/synapsed/.env` on the server and in GitHub's secrets. To change one, edit `.env` and `docker compose up -d`.
- **Disk:** `deploy.sh` removes old images; `docker system df` shows what is used.
