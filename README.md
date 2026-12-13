# INFOCUS PO Tracker

The tracker runs as one Next.js application with PostgreSQL. Open [the local workspace](http://127.0.0.1:3210). The local setup uses a generated finance administrator account. Read its username and password from the private `.local-credentials.json` file on this machine.

## Run locally

Use Node.js 24 and PostgreSQL 17. From this directory:

```powershell
npm ci
npm run dev
```

For a production build, stop the development process, run `npm run build`, then `npm start`. Both modes bind to localhost on port 3210.

### Production deployment

Terminate TLS at a reverse proxy, set `APP_URL` to its exact public HTTPS origin and restrict inbound access to the Node and PostgreSQL ports. The proxy should enforce request timeouts and a body size limit that allows the 20 MiB document upload plus multipart overhead. Keep the app's PostgreSQL account limited to its tracker schema and use a separate, privileged account for migrations. Store uploaded files and secrets outside the web root, grant access only to the service account, and test restoring the database and documents together. The local `.local-credentials.json` file is for development and local verification.

Run `npm audit` against the lockfile during releases and keep Node.js, PostgreSQL, the reverse proxy and the host patched. The automated volume check uses an isolated database and tests data size. Capacity for simultaneous sign-ins and report requests depends on the deployment.

## First database setup

The configured local installation already has its own `infocus_po_tracker` schema in the existing PostgreSQL database. For a new installation, copy `.env.example` to `.env.local` and set the database connection. Run:

```powershell
npm run db:setup -- --local-admin
```

Add `--seed` to create the 11 example billing entries from June through August 2024 in an empty tracker workspace. For a clean operational installation, omit that option. The setup can also import the local database connection from the existing portal on first use via `--portal-env "<path to portal .env.local>"`.

## Use the tracker

Open **Settings → Users** to add an administrator with a name, email address and password. Use **Edit** beside an account to update its display name or sign-in email. After an email change, use the new address with the existing password. The original local administrator can keep their username or switch to an email through **Edit**. Every administrator has full workspace access and can reset any administrator’s password, including their own. A password reset signs that account out on every device.

Open **Companies**, choose a company, then select a person on the **Resources** tab. Their ledger links to individual monthly entries, assigned POs and shared documents. When creating or editing a purchase order, select the people it covers and attach its files in the same form. Each file is stored once on the PO and appears for every assigned person.

Deleting an entry or PO requires the exact PO number and the signed-in administrator’s password. Company deletion requires the exact company name and password and includes its resources, POs, entries and files. Deleting a single document requires the password and removes that attachment from every view of its PO.

Use the dashboard scope controls to review the whole workspace, one company, one person or a group. Year and month selections apply to each dashboard figure. Open a billing entry to see how worked days, billed days, cost, expenses, bonus and background verification affect its result. New entries use the company's tax and daily cost defaults, with an optional resource cost override. Each saved entry records its cost and tax.

Open **PO documents**, choose the purchase order, and upload a PDF, PNG or JPEG of up to 20 MiB. A newer upload becomes the next version on that PO. Earlier versions remain available for preview and download. Files live in `.private/po-documents` by default. PostgreSQL holds document metadata, assignments and version history. For a server installation, configure a persistent private `PO_DOCUMENT_DIR`, set `APP_URL` to the HTTPS origin and back up the database and document folder together. This project folder is in OneDrive. Choose a document location appropriate for the organization's sync and backup policy.

## Verification

```powershell
npm test
npm run typecheck
npm run build
npm run test:integration
npm run test:ui
```

The integration check exercises a local `infocus_po_tracker_test` schema against the built application. Browser verification expects a running tracker on port 3210. It uses installed Chrome or Edge, or an executable specified by `CHROME_PATH`. Set `TRACKER_SCREENSHOTS` to a directory to capture the login and workspace screens. People listed as resources are billing records. Workspace access is managed in **Settings → Users**.

