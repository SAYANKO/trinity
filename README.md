# 🔱 Trinity MCP Servers

> *"Follow the white rabbit."* 🐇 Talk to your Microsoft 365 and Azure tenant in plain language from any MCP client (VS Code, Claude Desktop, ...). 🗣️➡️☁️

[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)
[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)

<p align="center">
  <img src="docs/sharepoint-coming-soon.svg" alt="Trinity-SharePointOnline, coming soon" width="900">
</p>

<p align="center">
  <img src="docs/trinity-how-it-works.svg" alt="How Trinity works: VS Code or Claude calls a Trinity MCP server on your computer, which signs in with Microsoft Entra ID and calls Microsoft Graph, Azure, Defender, Exchange Online, Security &amp; Compliance and SharePoint Online" width="900">
</p>

| 📦 Package | 🎯 What it does | 🔑 Main API | 📖 Details |
|---|---|---|---|
| 🟦 **trinity-microsoft** | Microsoft Graph and Azure management | `graph.microsoft.com`, Azure Resource Manager | [![npm](https://img.shields.io/npm/v/@sayanko/trinity-microsoft?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-microsoft) |
| 🛡️ **trinity-defender** | Defender alerts, incidents, advanced hunting, endpoints | Graph Security, Defender for Endpoint, Microsoft 365 Defender | [![npm](https://img.shields.io/npm/v/@sayanko/trinity-defender?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-defender) |
| 📬 **trinity-exchangeonline** | Any Exchange Online cmdlet: mailboxes, shared mailboxes, DL/DDL, M365 groups, contacts, rooms, equipment, bulk creation | Exchange admin REST endpoint | [![npm](https://img.shields.io/npm/v/@sayanko/trinity-exchangeonline?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonline) |
| 🐚 **trinity-exchangeonlineshell** | The real ExchangeOnlineManagement PowerShell module, including **Purview sensitivity labels**, DLP and retention | Local PowerShell 7 session | [![npm](https://img.shields.io/npm/v/@sayanko/trinity-exchangeonlineshell?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonlineshell) |
| 🗂️ **trinity-sharepointonline** | SharePoint administration and governance, with approval before changes and an audit trail | Graph, SharePoint REST, PnP PowerShell, SPO Management Shell | [![npm](https://img.shields.io/npm/v/@sayanko/trinity-sharepointonline?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-sharepointonline) |

> ⚠️ **Access is limited only by the permissions you grant the signed-in user or app.** There is no read-only mode (🗂️ SharePoint asks for your approval before changes). Grant the narrowest roles you can. 🔒

### 🧭 Which one should I use?

| 🎯 I want to... | ✅ Use |
|---|---|
| Manage users, groups, devices, licences, Azure resources | 🟦 trinity-microsoft |
| Triage alerts, run hunting queries, inspect devices | 🛡️ trinity-defender |
| Create mailboxes, shared mailboxes, DLs, DDLs, rooms, contacts | 📬 trinity-exchangeonline |
| Work with sensitivity labels, DLP, retention, or any cmdlet the REST endpoint can't run | 🐚 trinity-exchangeonlineshell |
| Audit and manage SharePoint sites, permissions and sharing | 🗂️ trinity-sharepointonline |

🤝 Start with 📬 **trinity-exchangeonline** for Exchange work (faster, no PowerShell). Switch to 🐚 **trinity-exchangeonlineshell** when it can't handle a cmdlet.

---

## ✅ 1. Prerequisites (new device)

- 🟢 **Node.js 20.11 or newer** (22 LTS recommended)
- 🧰 An MCP client: **VS Code** (Copilot Agent mode) or **Claude Desktop**
- 🏢 A Microsoft Entra **app registration** (or an admin account for interactive sign-in)
- 🐚 **Only for trinity-exchangeonlineshell:** PowerShell 7 and the ExchangeOnlineManagement module
- 🗂️ **Only for trinity-sharepointonline:** PowerShell 7.4+ and PnP.PowerShell (Windows also: SharePoint Online Management Shell, for `spo_shell`)

Install Node on a Mac:

```bash
brew install node
```

Check it:

```bash
node --version
npx --version
```

For the 🐚 shell server:

```bash
brew install powershell
pwsh -Command "Install-Module ExchangeOnlineManagement -Scope CurrentUser"
pwsh -Command "Install-Module PnP.PowerShell -Scope CurrentUser"   # 🗂️ SharePoint
```

---

## 🚀 2. Add the servers to your MCP client

### 💻 VS Code (uses the `servers` key)

Command Palette ➡️ **MCP: Open User Configuration**, then paste:

```json
{
  "servers": {
    "Trinity-Microsoft": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-microsoft@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    },
    "Trinity-Defender": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-defender@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    },
    "Trinity-ExchangeOnline": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-exchangeonline@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CERTIFICATE_PATH": "/Users/<you>/certs/trinity-exo.pem",
        "EXO_ORGANIZATION": "contoso.onmicrosoft.com"
      }
    },
    "Trinity-ExchangeOnlineShell": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-exchangeonlineshell@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "EXO_ORGANIZATION": "contoso.onmicrosoft.com",
        "CERTIFICATE_PATH": "/Users/<you>/certs/trinity-exo.pem",
        "USE_CERTIFICATE": "true"
      }
    },
    "Trinity-SharePointOnline": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-sharepointonline@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "SPO_TENANT_NAME": "contoso",
        "CERT_PEM_PATH": "/Users/<you>/certs/app.pem",
        "CERT_PFX_PATH": "/Users/<you>/certs/app.pfx",
        "CERT_PFX_PASSWORD": "<pfx-password>"
      }
    }
  }
}
```

🐚 Running the shell server from a local build instead? Use:

```json
"command": "node",
"args": ["/full/path/Trinity-ExchangeOnlineShell/build/main.js"]
```

### 🖥️ Claude Desktop (uses the `mcpServers` key)

Config file location:

- 🍎 Mac: `~/Library/Application Support/Claude/claude_desktop_config.json`
- 🪟 Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Use the same entries as above, but under `"mcpServers"` and without `"type"`.

### 🔄 Apply the change

- 💻 VS Code: **MCP: List Servers** ➡️ select the server ➡️ **Restart**. In Copilot Chat, switch to **Agent** mode and enable the tools.
- 🖥️ Claude Desktop: quit it fully and reopen.

> 🔐 Never commit real secrets. Use placeholders in anything you share.

---

## 🔑 3. Set up authentication

### 🟦🛡️ Microsoft and Defender (client secret)

1. Entra admin center ➡️ **App registrations** ➡️ **New registration**
2. Copy the **Tenant ID** and **Client ID**
3. **Certificates & secrets** ➡️ **New client secret** ➡️ copy the value
4. **API permissions** ➡️ add **Application permissions** ➡️ **Grant admin consent**
5. ☁️ For Azure resources: assign the app a role (for example **Reader**) in the subscription's **Access control (IAM)**

| 🛡️ Defender API (under "APIs my organization uses") | `apiType` | Example permissions |
|---|---|---|
| Microsoft Graph | `graph` | `SecurityAlert.Read.All`, `SecurityIncident.Read.All`, `ThreatHunting.Read.All` |
| WindowsDefenderATP | `mde` | `Machine.Read.All`, `Alert.Read.All`, `AdvancedQuery.Read.All` |
| Microsoft Threat Protection | `m365d` | `Incident.Read.All`, `AdvancedHunting.Read.All` |

### 📬🐚 Exchange Online (certificate)

Exchange app-only access uses a certificate, not a secret. 📜 Both Exchange servers can share the same certificate and app.

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 730 -subj "/CN=Trinity-ExchangeOnline"
cat key.pem cert.pem > trinity-exo.pem
```

1. ⬆️ Upload **`cert.pem`** (public certificate only) in **Certificates & secrets** ➡️ **Certificates**
   - If rejected, convert it: `openssl x509 -in cert.pem -outform DER -out trinity-exo.cer`
2. ➕ **API permissions** ➡️ **Office 365 Exchange Online** ➡️ **Application permissions** ➡️ `Exchange.ManageAsApp` ➡️ **Grant admin consent**
3. 👤 **Entra ➡️ Roles and administrators**: assign the app's service principal the roles it needs:
   - 📬 Exchange tasks: **Exchange Administrator** (or a narrower role such as **Recipient Management**)
   - 🐚 Security & Compliance tasks (labels, DLP, retention): a compliance role such as **Compliance Administrator**
4. 📍 Point `CERTIFICATE_PATH` at **`trinity-exo.pem`** (certificate plus private key), not at the `.cer`

> 🚫 Never upload or share `key.pem` or `trinity-exo.pem`. Keep them out of git.

> 🔬 App-only sign-in for Security & Compliance (🐚 `compliance` service) depends on your module version and roles. If it fails, try interactive sign-in as a Compliance or Security administrator first.

### 🗂️ SharePoint Online (certificate)

```bash
openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -subj "/CN=Trinity-SharePointOnline" -keyout key.pem -out cert.cer
cat key.pem cert.cer > app.pem
openssl pkcs12 -export -inkey key.pem -in cert.cer -out app.pfx
rm key.pem
```

1. ⬆️ Upload **`cert.cer`** in **Certificates & secrets**
2. ➕ Add `Sites.FullControl.All` as an application permission for both **SharePoint** and **Microsoft Graph** ➡️ **Grant admin consent**
3. 📍 Point `CERT_PEM_PATH` at `app.pem` and `CERT_PFX_PATH` at `app.pfx`

### 🙋 Interactive sign-in (no app secret)

Not available for 🗂️ SharePoint, which uses a certificate only.

Add `"USE_INTERACTIVE": "true"` to `env` and remove the secret or certificate settings. You sign in as yourself, so you are limited to your own roles. 👤 For the 🐚 shell server, also set `EXO_USER_PRINCIPAL_NAME`.

---

## 🧪 4. Test it

Ask your assistant:

- 💬 *"Run get-auth-status on Trinity-Defender."*
- 💬 *"List the 10 most recent high-severity alerts."*
- 💬 *"Run Get-AcceptedDomain with Trinity-ExchangeOnline."*
- 💬 *"Run get-shell-status on Trinity-ExchangeOnlineShell."*
- 💬 *"Run spo_capabilities on Trinity-SharePointOnline."*

You should see your roles or scopes in `tokenStatus.scopes` ✅

---

## 🧩 5. Handy examples

🟦 **Microsoft**

- 💬 *"List the first 20 users with their job titles."*
- 💬 *"List my Azure subscriptions and their resource groups."*

🛡️ **Defender**

- 💬 *"Run an advanced hunting query for failed sign-ins in the last day."*
- 💬 *"Show the open incidents with severity high."*

📬 **Exchange**

- 💬 *"Create a shared mailbox called Support with the address support@contoso.com."*
- 💬 *"Who are the members of the distribution list Sales-All?"*
- 💬 *"Create room mailboxes Room-101 to Room-120."* (uses the bulk tool)

🐚 **Shell (Purview labels)**

- 💬 *"List the sensitivity labels in the tenant."*
- 💬 *"Show the settings of the label 'Trusted people'."*
- 💬 *"Create a label named SMD using the settings of 'Trusted people'."*

🗂️ **SharePoint**

- 💬 *"Which sites have had no changes in 180 days?"*
- 💬 *"Which sites allow external sharing?"*
- 💬 *"Audit permissions on the Finance site."*

---

## ⚙️ 6. Environment variables

| Variable | Used by | Purpose |
|---|---|---|
| `TENANT_ID` | 🟦🛡️📬🗂️ | Directory (tenant) ID |
| `CLIENT_ID` | all | App registration (client) ID, must be a GUID |
| `CLIENT_SECRET` | 🟦🛡️ (📬 prefers a certificate) | Client secret |
| `CERTIFICATE_PATH` | all | Path to the `.pem` with certificate and private key (🐚 also accepts a `.pfx`) |
| `CERTIFICATE_PASSWORD` | all | Only if the private key or `.pfx` has a password |
| `CERTIFICATE_THUMBPRINT` | 🐚 | Alternative to a certificate file (certificate in the OS store) |
| `USE_INTERACTIVE` | all | `true` for browser or device-code sign-in |
| `USE_CERTIFICATE` | all | `true` to force certificate mode. Recommended for 📬🐚 so a missing value gives an error instead of a browser |
| `USE_CLIENT_TOKEN` / `ACCESS_TOKEN` | 🟦🛡️📬 | Let the MCP client provide tokens |
| `REDIRECT_URI` | 🟦🛡️📬 | Redirect URI for interactive sign-in |
| `USE_GRAPH_BETA` | 🟦🛡️ | `false` to use Graph v1.0 instead of beta |
| `DEFENDER_REGION` | 🛡️ | `us`, `eu`, `uk`, `au`, `swa` or `ina` |
| `DEFENDER_GRAPH_PATH_PREFIXES` | 🛡️ | Optional restriction, e.g. `/security,/identityProtection` |
| `EXO_ORGANIZATION` | 📬 (optional), 🐚 (required for certificate mode) | Tenant domain, e.g. `contoso.onmicrosoft.com` |
| `EXO_USER_PRINCIPAL_NAME` | 🐚 | Account to sign in with (interactive) |
| `EXO_DEVICE_CODE` | 🐚 | `true` for device-code sign-in |
| `EXO_ENVIRONMENT` | 🐚 | Sovereign cloud name (untested) |
| `PWSH_PATH` | 🐚 | Path to `pwsh` if it isn't on the PATH |
| `EXOSHELL_TIMEOUT_SECONDS` | 🐚 | Per-cmdlet timeout (default 120) |
| `SPO_TENANT_NAME` | 🗂️ | `contoso` for `contoso.sharepoint.com` |
| `CERT_PEM_PATH` | 🗂️ | Certificate and key for Graph and REST |
| `CERT_PFX_PATH`, `CERT_PFX_PASSWORD` | 🗂️ | Certificate for PowerShell |
| `CERT_THUMBPRINT` | 🗂️ | Windows alternative to the PFX for PowerShell |
| `AUDIT_USER`, `AUDIT_DIR` | 🗂️ | Name in audit records, audit folder |
| `CONSENT_MODE` | 🗂️ | `dialog` to always use the OS dialog |

---

## 🛠️ 7. Troubleshooting

| 😵 Problem | 💡 Fix |
|---|---|
| `sh: <name>: command not found` (exit code 127) | The published package has no `build/main.js`. Rebuild, check `npm pack --dry-run`, republish, then `rm -rf ~/.npm/_npx` |
| `npx` not found in VS Code (Mac) | Run `which npx` and use the full path as `command` |
| Server doesn't show Start/Stop links in VS Code | Use the `servers` key, not `mcpServers` |
| Certificate rejected by Entra | Upload `cert.pem` or the `.cer`, never the private key |
| `AADSTS700027` | The `.pem` doesn't match the certificate you uploaded. Rebuild it |
| `AADSTS500011` | That API (Defender) isn't available in the tenant |
| `AADSTS90013` or "Invalid scope" (🐚) | Malformed `CLIENT_ID` or `EXO_ORGANIZATION`. The sign-in settings are logged to `mcp-server.log` |
| 403 on a call | Missing API permission, missing Exchange or compliance role, or no admin consent |
| `Invalid response body ... incorrect header check` (📬) | Update to the latest version (it uses Node's built-in `fetch`) |
| `Get-Label` or `New-Label` "terminated" (📬) | Security & Compliance cmdlets aren't served by the REST endpoint. Use 🐚 trinity-exchangeonlineshell |
| `PowerShell 7 ('pwsh') was not found` (🐚) | `brew install powershell`, or set `PWSH_PATH` |
| `ExchangeOnlineManagement module is not installed` (🐚) | `Install-Module ExchangeOnlineManagement -Scope CurrentUser` |
| Server exits at startup (🐚) | Read the first line of the error. It names the bad value |
| Browser opens unexpectedly | The credentials weren't found, so the server fell back to interactive sign-in. Check variable names, or set `USE_CERTIFICATE=true` |
| Tools don't appear in VS Code | Use **Agent** mode and enable the tools |
| "Please switch to a Windows device" (🗂️) | The SPO Management Shell is Windows only. Use a PnP cmdlet if one does the job |

📜 **Log file:** `mcp-server.log` is created next to the compiled files the first time a server starts. Find it with:

```bash
find ~/.npm/_npx -name mcp-server.log
```

🗂️ SharePoint writes its audit trail to `~/.trinity-spo/audit` instead.

It records the queries and cmdlets that were run, so treat it as sensitive and never commit it. 🕵️

---

## 🧱 8. Install from source (instead of npm)

```bash
git clone <your-repo-url>
cd <package-folder>
npm install
npm run build
```

Then use this in your MCP config:

```json
"command": "node",
"args": ["/full/path/to/<package-folder>/build/main.js"]
```

🗂️ For SharePoint, the entry file is `build/index.js`.

---

## 🔐 9. Security notes

- 🙅 Don't commit `.env`, `*.pem`, `*.pfx` or real MCP configs
- 🔁 Rotate secrets and certificates if they were ever exposed
- 👥 Prefer interactive sign-in or per-person credentials over a shared app
- 🧾 Every call is written to the audit log. Passwords and tokens are redacted for the Exchange servers.
- 🧱 🐚 The shell server only runs cmdlets of the connected Exchange or Compliance session, not general PowerShell
- ✋ 🗂️ SharePoint changes need your approval, and every request is audited

---

## 📄 License and credits

Released under the MIT License. 🧡 Built on the structure of [Lokka](https://github.com/merill/lokka) by Merill Fernando. See `LICENSE` for the full notice.

*"I know kung fu."* 🥋