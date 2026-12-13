# INFOCUS PO Tracker deployment

Use these steps to deploy the tracker on Ubuntu at **https://potracker.infocuscs.com**. The application runs from `/opt/PO_Tracker` on `127.0.0.1:3210`. Nginx handles public HTTPS.

- **First installation on a VM** — start at Step 1.
- **Updating the existing VM** — start at [Step 8](#step-8--deploy-a-later-release). Portal and Servit have their own directories, ports and services.

## Step 1 — Connect to the VM and check the prerequisites

- Connect from **PowerShell**. Use your VM's current public IP if it changes.

```powershell
ssh -i "$HOME\Downloads\INFOCUS_PORTAL_VM.pem" ubuntu@54.172.16.206
```

- Run the remaining server commands in the **Ubuntu SSH terminal**. Check the running sites and ports first.

```bash
sudo ls -l /etc/nginx/sites-enabled
sudo ss -ltnp | grep -E ':(80|443|3200|3210|5000|5432)\b'
```

  On the shared VM, Portal uses `3200` and Servit uses `5000`. Port `3210` should be free for a first installation. A new VM may have no Nginx directory yet.

- On a **new VM**, update the package index and install the prerequisites.

```bash
sudo apt update
sudo apt install -y nginx postgresql postgresql-client git curl ca-certificates build-essential snapd nano
sudo systemctl enable --now nginx postgresql
```

  For a full OS upgrade on a new VM, run `sudo apt upgrade` before hosting applications. Schedule OS upgrades separately on a shared production VM.

- Verify Nginx and PostgreSQL.

```bash
nginx -v
psql --version
pg_isready
sudo systemctl is-active nginx postgresql
```

  Expected results include `accepting connections` and `active`.

## Step 2 — Create the tracker accounts and database

- Create the two Linux service accounts once. The app runs as `potracker`. Database setup runs as `potracker_migrator`.

```bash
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin potracker
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin potracker_migrator
```

- Open the PostgreSQL administrator console.

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres
```

- At the **psql prompt**, create the roles and the tracker's dedicated database, then exit.

```sql
CREATE ROLE potracker LOGIN;
CREATE ROLE potracker_migrator LOGIN;
CREATE DATABASE infocus_po_tracker OWNER potracker_migrator;
REVOKE ALL ON DATABASE infocus_po_tracker FROM PUBLIC;
GRANT CONNECT ON DATABASE infocus_po_tracker TO potracker;
\connect infocus_po_tracker
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
\q
```

- Back in **Bash**, test both accounts. This installation uses PostgreSQL peer authentication over the local Unix socket. PostgreSQL verifies the matching Linux account.

```bash
sudo -u potracker_migrator psql -X -d infocus_po_tracker -c 'SELECT current_database(), current_user;'
sudo -u potracker psql -X -d infocus_po_tracker -c 'SELECT current_database(), current_user;'
```

  Both commands should show database `infocus_po_tracker` and their respective usernames.

## Step 3 — Install Node.js 24

- Check what is already installed. If `/usr/bin/node` reports `v24.x.x` and npm is available, continue to Step 4.

```bash
/usr/bin/node -v
npm -v
git --version
```

- On a new VM that needs Node.js 24, configure the NodeSource repository and install Node.js. Keep the shared VM's existing Node installation when it already meets the requirement.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource-setup.sh
sudo bash /tmp/nodesource-setup.sh
sudo apt install -y nodejs
/usr/bin/node -v
command -v npm
```

## Step 4 — Clone the application and configure it

- Clone `main` into an empty tracker directory as the `ubuntu` deployment user.

```bash
sudo install -d -m 0755 -o ubuntu -g ubuntu /opt/PO_Tracker
cd /opt/PO_Tracker
git clone --branch main --single-branch https://github.com/Aravindh-29/PO_Tracker.git .
git log -1 --oneline
ls -d package.json package-lock.json src public database scripts
```

- Create a persistent upload directory and a private runtime configuration file.

```bash
sudo install -d -m 0700 -o potracker -g potracker /var/lib/potracker /var/lib/potracker/documents
sudo install -d -m 0755 /etc/potracker
sudo install -m 0600 -o root -g root /dev/null /etc/potracker/runtime.env
sudo nano /etc/potracker/runtime.env
```

- Paste these settings. In Nano, press **Ctrl+O**, **Enter**, then **Ctrl+X**.

```dotenv
NODE_ENV=production
NEXT_TELEMETRY_DISABLED=1
APP_URL=https://potracker.infocuscs.com
DATABASE_SCHEMA=infocus_po_tracker
DATABASE_URL=postgresql:///infocus_po_tracker?host=/var/run/postgresql&user=potracker
PO_DOCUMENT_DIR=/var/lib/potracker/documents
```

- Verify the file permissions. Expected output is `600 root:root`.

```bash
sudo stat -c '%a %U:%G' /etc/potracker/runtime.env
```

## Step 5 — Build the app, run the migrations and create the admin

### Build and test

- Run this block from the cloned application directory. It installs the locked dependencies, runs the tests and builds the Linux application. CPU and memory limits keep resources available for the other apps on the VM.

```bash
sudo systemd-run --unit=potracker-release-build --collect --wait --pipe \
  --uid=ubuntu --gid=ubuntu -p WorkingDirectory="$(pwd -P)" \
  -p Nice=10 -p CPUWeight=20 -p CPUQuota=110% -p MemoryMax=1850M \
  --setenv=HOME=/home/ubuntu --setenv=NEXT_TELEMETRY_DISABLED=1 \
  /bin/bash -ec 'npm ci --include=dev --no-fund --no-audit && npm test && npm run build'
```

- After the build succeeds, verify the output, give the service access to its cache, and check the dependency audit.

```bash
test -s .next/BUILD_ID && cat .next/BUILD_ID
sudo install -d -m 0750 -o potracker -g potracker .next/cache
sudo chown -R potracker:potracker .next/cache
npm audit
```

### First migration and admin login

- For the first installation, run the following block in the SSH terminal. When prompted, type the initial password you want for the **`admin` application login**. Input is hidden. Use 8–200 characters. The setup stores a salted password hash in PostgreSQL.

```bash
cd /opt/PO_Tracker
sudo -u potracker_migrator bash -ec '
  read -r -s -p "Initial tracker admin password: " BOOTSTRAP_ADMIN_PASSWORD </dev/tty
  echo
  export BOOTSTRAP_ADMIN_PASSWORD BOOTSTRAP_ADMIN_USERNAME=admin
  export DATABASE_SCHEMA=infocus_po_tracker
  export DATABASE_URL="postgresql:///infocus_po_tracker?host=/var/run/postgresql&user=potracker_migrator"
  exec /usr/bin/node scripts/db-setup.mjs
'
```

  Expected output includes `Tracker database ready. Schema: infocus_po_tracker`. A fresh deployment starts with zero POs. Later migrations preserve existing accounts and passwords.

### Grant runtime access

- Run this block after migrations, including on later releases. It lets the service use the application tables and keeps migration bookkeeping with the migration owner.

```bash
sudo -u potracker_migrator psql -X -v ON_ERROR_STOP=1 -d infocus_po_tracker <<'SQL'
GRANT USAGE ON SCHEMA infocus_po_tracker TO potracker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA infocus_po_tracker TO potracker;
REVOKE ALL ON infocus_po_tracker.migrations FROM potracker;
REVOKE UPDATE, DELETE ON infocus_po_tracker.audit_events FROM potracker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA infocus_po_tracker TO potracker;
SQL
```

- Verify the applied migrations and the administrator.

```bash
sudo -u potracker_migrator psql -X -d infocus_po_tracker -c 'SELECT count(*) AS applied_migrations FROM infocus_po_tracker.migrations;'
sudo -u potracker psql -X -d infocus_po_tracker -c 'SELECT username, name FROM infocus_po_tracker.operators;'
```

  The initial release has 17 migrations and creates `admin` with display name `Finance Admin`.

## Step 6 — Start PO Tracker as a systemd service

- Open the service file.

```bash
sudo nano /etc/systemd/system/potracker.service
```

- Paste the unit below and save. The systemd manager loads the root-owned environment file before starting the app as `potracker`.

```ini
[Unit]
Description=INFOCUS PO Tracker
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=simple
User=potracker
Group=potracker
WorkingDirectory=/opt/PO_Tracker
EnvironmentFile=/etc/potracker/runtime.env
ExecStart=/usr/bin/node /opt/PO_Tracker/node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3210
Restart=on-failure
RestartSec=4
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
ReadWritePaths=/var/lib/potracker /opt/PO_Tracker/.next/cache
CapabilityBoundingSet=
MemoryHigh=768M
MemoryMax=1G

[Install]
WantedBy=multi-user.target
```

- Load the service, enable it on boot, and check the login page from inside the VM.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now potracker
sudo systemctl status potracker --no-pager
curl --retry 5 --retry-connrefused -fsSI -H 'Host: potracker.infocuscs.com' http://127.0.0.1:3210/login
```

  Expected results are `active (running)` and HTTP `200`. To inspect startup errors, run `sudo journalctl -u potracker -n 50 --no-pager`.

## Step 7 — Configure DNS, Nginx and HTTPS

- Point the DNS **A** record `potracker.infocuscs.com` to the VM's public IPv4 address. Allow inbound TCP `80` and `443` in the AWS security group and any active host firewall. Keep `3210` internal. Check DNS on the VM.

```bash
getent ahostsv4 potracker.infocuscs.com
```

  The current VM address is `54.172.16.206`. If UFW is active, run `sudo ufw allow 'Nginx Full'`. From a Windows terminal, verify the public DNS record with `nslookup potracker.infocuscs.com`.

- On a **first installation**, create the ACME challenge directory and a separate Nginx site for the tracker.

```bash
sudo install -d -m 0755 /var/www/potracker-acme
sudo nano /etc/nginx/sites-available/potracker
```

- Paste this temporary HTTP configuration and save it. Certbot will use it to prove control of this hostname.

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name potracker.infocuscs.com;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/potracker-acme;
        try_files $uri =404;
    }
    location / { return 503; }
}
```

- Enable only the tracker site. Test the complete Nginx configuration before reloading.

```bash
sudo ln -s /etc/nginx/sites-available/potracker /etc/nginx/sites-enabled/potracker
sudo nginx -t && sudo systemctl reload nginx
```

- If `/snap/bin/certbot` is missing, install it with `sudo snap install --classic certbot`. Request the tracker certificate. On a new Certbot installation, enter your renewal email when prompted.

```bash
sudo /snap/bin/certbot certonly --webroot -w /var/www/potracker-acme \
  --cert-name potracker.infocuscs.com -d potracker.infocuscs.com --agree-tos
```

- Reopen `sudo nano /etc/nginx/sites-available/potracker`. Replace the temporary contents with the complete site configuration below. Save the file.

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name potracker.infocuscs.com;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/potracker-acme;
        try_files $uri =404;
    }
    location / { return 301 https://potracker.infocuscs.com$request_uri; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name potracker.infocuscs.com;

    ssl_certificate /etc/letsencrypt/live/potracker.infocuscs.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/potracker.infocuscs.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 22m;

    access_log /var/log/nginx/potracker-access.log;
    error_log /var/log/nginx/potracker-error.log;

    location / {
        proxy_pass http://127.0.0.1:3210;
        proxy_http_version 1.1;
        proxy_set_header Host potracker.infocuscs.com;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Connection "";
        proxy_read_timeout 90s;
    }
}
```

- Test and apply. Verify the HTTP redirect, public login page and protected API. Expected status codes are **301**, **200** and **401**, respectively.

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -sSI http://potracker.infocuscs.com/login
curl -fsSI https://potracker.infocuscs.com/login
curl -sS -o /dev/null -w '%{http_code}\n' https://potracker.infocuscs.com/api/workspace
```

- Configure Nginx to load the new certificate after each successful tracker renewal. Then test renewal for this hostname.

```bash
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
sudo tee /etc/letsencrypt/renewal-hooks/deploy/potracker-nginx >/dev/null <<'HOOK'
#!/bin/sh
set -eu
if [ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/potracker.infocuscs.com ]; then
    /usr/sbin/nginx -t && /usr/bin/systemctl reload nginx
fi
HOOK
sudo chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/potracker-nginx
sudo /snap/bin/certbot renew --cert-name potracker.infocuscs.com --dry-run
systemctl list-timers --all | grep certbot
```

- Open **https://potracker.infocuscs.com/login**. Sign in as `admin` with the password entered in Step 5. To change it, open **Settings → Users → Reset password**.

## Step 8 — Deploy a later release

- Check what changed on GitHub from the Ubuntu terminal.

```bash
cd /opt/PO_Tracker
git fetch origin main
git diff --name-status HEAD..origin/main
```

  If the only changed file is `README.md`, run `git merge --ff-only origin/main` and you're done. If any application, dependency or migration files changed, continue below.

- For an application release, clone and build a new copy while the current tracker keeps serving requests. Keep this SSH terminal open for the remaining steps.

```bash
release=$(sudo mktemp -d /opt/PO_Tracker.release-XXXXXXXX)
sudo chown ubuntu:ubuntu "$release"
chmod 0755 "$release"
git clone --branch main --single-branch https://github.com/Aravindh-29/PO_Tracker.git "$release"
cd "$release"
git log -1 --oneline
```

- Run both command blocks under [Build and test](#build-and-test) from this new directory. Continue only after both succeed. The following short maintenance window applies to **PO Tracker**.
- Stop the tracker and take a matching database and document backup. Keep the backup directory and the previous release until you have verified the new version.

```bash
sudo systemctl stop potracker
backup=$(mktemp -d "$HOME/potracker-backup-XXXXXXXX")
sudo -u postgres pg_dump -Fc infocus_po_tracker > "$backup/database.dump" &&
  sudo tar -C /var/lib/potracker -czf - documents > "$backup/documents.tar.gz"
```

- When the backup succeeds, run migrations from the new release. An existing workspace uses its saved users.

```bash
cd "$release"
sudo -u potracker_migrator env DATABASE_SCHEMA=infocus_po_tracker \
  'DATABASE_URL=postgresql:///infocus_po_tracker?host=/var/run/postgresql&user=potracker_migrator' \
  /usr/bin/node scripts/db-setup.mjs
```

- Run the [runtime grants](#grant-runtime-access) from Step 5. If the backup or migration fails, stop here and start the existing tracker with `sudo systemctl start potracker`. The migration script rolls back a failed transaction.
- After a successful migration and grants, switch the two directories and start the new version.

```bash
cd /opt
previous="/opt/PO_Tracker.previous-$(date -u +%Y%m%dT%H%M%SZ)"
sudo mv -T /opt/PO_Tracker "$previous" &&
  sudo mv -T "$release" /opt/PO_Tracker &&
  sudo systemctl start potracker
```

- Verify the deployed commit, service and HTTPS response. Open the public site and sign in to check the dashboard.

```bash
git -C /opt/PO_Tracker rev-parse --short HEAD
sudo systemctl is-active potracker
curl --retry 5 --retry-all-errors -fsSI https://potracker.infocuscs.com/login
sudo journalctl -u potracker -n 20 --no-pager
```

  If the new version fails, the previous code is in `$previous`. Confirm the previous release supports the migrated schema before switching back. For an incompatible schema, restore the matching database and document backup during the maintenance window.

## Local development on Windows

- For a separate local PostgreSQL database, copy `.env.example` to `.env.local` and set its `DATABASE_URL` and local `APP_URL` there. Run with Node.js 24.

```powershell
npm ci
npm run db:setup -- --local-admin
npm run dev
```

- Open **http://127.0.0.1:3210**. The local setup creates credentials in the private `.local-credentials.json` file. Use `npm test` to run the unit tests.
