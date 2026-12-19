# 🔱 Trinity MCP Servers

[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)

[![trinity-microsoft](https://img.shields.io/npm/v/trinity-microsoft?logo=npm&color=cb3837&label=trinity-microsoft)](https://www.npmjs.com/package/trinity-microsoft)
[![downloads/month](https://img.shields.io/npm/dm/trinity-microsoft?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/trinity-microsoft)

[![trinity-defender](https://img.shields.io/npm/v/trinity-defender?logo=npm&color=cb3837&label=trinity-defender)](https://www.npmjs.com/package/trinity-defender)
[![downloads/month](https://img.shields.io/npm/dm/trinity-defender?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/trinity-defender)

[![trinity-exchangeonline](https://img.shields.io/npm/v/trinity-exchangeonline?logo=npm&color=cb3837&label=trinity-exchangeonline)](https://www.npmjs.com/package/trinity-exchangeonline)
[![downloads/month](https://img.shields.io/npm/dm/trinity-exchangeonline?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/trinity-exchangeonline)


Talk to your Microsoft 365 and Azure tenant in plain language from any MCP client (VS Code, Claude Desktop, ...). 🗣️➡️☁️

| 📦 Package | 🎯 What it does | 🔑 Main API |
|---|---|---|
| 🟦 **trinity-microsoft** | Microsoft Graph and Azure management | `graph.microsoft.com` |
| 🛡️ **trinity-defender** | Defender alerts, incidents, advanced hunting, endpoints | Graph Security, Defender for Endpoint, Microsoft 365 Defender |
| 📬 **trinity-exchangeonline** | Any Exchange Online cmdlet: mailboxes, shared mailboxes, DL/DDL, M365 groups, contacts, rooms, equipment, bulk creation | Exchange admin REST endpoint |

> ⚠️ **Access is limited only by the permissions you grant the signed-in user or app.** There is no read-only mode. Grant the narrowest roles you can. 🔒

---

## ✅ 1. Prerequisites (new device)

- 🟢 **Node.js 20.11 or newer** (22 LTS recommended)
- 🧰 An MCP client: **VS Code** (Copilot Agent mode) or **Claude Desktop**
- 🏢 A Microsoft Entra **app registration** (or an admin account for interactive sign-in)

Install Node on a Mac:

```bash
brew install node
```

Check it:

```bash
node --version
npx --version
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
      "args": ["-y", "trinity-microsoft@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    },
    "Trinity-Defender": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "trinity-defender@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    },
    "Trinity-ExchangeOnline": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "trinity-exchangeonline@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CERTIFICATE_PATH": "/Users/<you>/certs/trinity-exo.pem",
        "EXO_ORGANIZATION": "contoso.onmicrosoft.com"
      }
    }
  }
}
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

| 🛡️ Defender API (under "APIs my organization uses") | `apiType` | Example permissions |
|---|---|---|
| Microsoft Graph | `graph` | `SecurityAlert.Read.All`, `SecurityIncident.Read.All`, `ThreatHunting.Read.All` |
| WindowsDefenderATP | `mde` | `Machine.Read.All`, `Alert.Read.All`, `AdvancedQuery.Read.All` |
| Microsoft Threat Protection | `m365d` | `Incident.Read.All`, `AdvancedHunting.Read.All` |

### 📬 Exchange Online (certificate)

Exchange app-only access uses a certificate, not a secret. 📜

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 730 -subj "/CN=Trinity-ExchangeOnline"
cat key.pem cert.pem > trinity-exo.pem
```

1. ⬆️ Upload **`cert.pem`** (public certificate only) in **Certificates & secrets** ➡️ **Certificates**
   - If rejected, convert it: `openssl x509 -in cert.pem -outform DER -out trinity-exo.cer`
2. ➕ **API permissions** ➡️ **Office 365 Exchange Online** ➡️ **Application permissions** ➡️ `Exchange.ManageAsApp` ➡️ **Grant admin consent**
3. 👤 **Entra ➡️ Roles and administrators**: assign the app's service principal an Exchange role (for example **Exchange Administrator**, or a narrower one such as **Recipient Management**)
4. 📍 Point `CERTIFICATE_PATH` at **`trinity-exo.pem`** (certificate plus private key), not at the `.cer`

> 🚫 Never upload or share `key.pem` or `trinity-exo.pem`. Keep them out of git.

### 🙋 Interactive sign-in (no app secret)

Add `"USE_INTERACTIVE": "true"` to `env` and remove `CLIENT_SECRET`. You sign in as yourself, so you are limited to your own roles. 👤

---

## 🧪 4. Test it

Ask your assistant:

- 💬 *"Run get-auth-status on Trinity-Defender."*
- 💬 *"List the 10 most recent high-severity alerts."*
- 💬 *"Run Get-AcceptedDomain with Trinity-ExchangeOnline."*

You should see your roles or scopes in `tokenStatus.scopes` ✅

---

## 🧩 5. Handy examples

📬 **Exchange**

- 💬 *"Create a shared mailbox called Support with the address support@contoso.com."*
- 💬 *"Who are the members of the distribution list Sales-All?"*
- 💬 *"Create room mailboxes Room-101 to Room-120."* (uses the bulk tool)

🛡️ **Defender**

- 💬 *"Run an advanced hunting query for failed sign-ins in the last day."*
- 💬 *"Show the open incidents with severity high."*

---

## ⚙️ 6. Environment variables

| Variable | Used by | Purpose |
|---|---|---|
| `TENANT_ID` | all | Directory (tenant) ID |
| `CLIENT_ID` | all | App registration (client) ID |
| `CLIENT_SECRET` | all | Client secret (Exchange prefers a certificate) |
| `CERTIFICATE_PATH` | all | Path to the `.pem` with certificate and private key |
| `CERTIFICATE_PASSWORD` | all | Only if the private key has a password |
| `USE_INTERACTIVE` | all | `true` for browser or device-code sign-in |
| `USE_CERTIFICATE` | all | `true` to force certificate mode (auto-detected when the variables are set) |
| `USE_CLIENT_TOKEN` / `ACCESS_TOKEN` | all | Let the MCP client provide tokens |
| `REDIRECT_URI` | all | Redirect URI for interactive sign-in |
| `USE_GRAPH_BETA` | microsoft, defender | `false` to use Graph v1.0 instead of beta |
| `DEFENDER_REGION` | defender | `us`, `eu`, `uk`, `au`, `swa` or `ina` |
| `DEFENDER_GRAPH_PATH_PREFIXES` | defender | Optional restriction, e.g. `/security,/identityProtection` |
| `EXO_ORGANIZATION` | exchangeonline | Tenant domain, e.g. `contoso.onmicrosoft.com` |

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
| 403 on a call | Missing API permission, missing Exchange role, or no admin consent |
| Tools don't appear in VS Code | Use **Agent** mode and enable the tools |

📜 **Log file:** `mcp-server.log` is created next to the compiled files the first time a server starts. Find it with:

```bash
find ~/.npm/_npx -name mcp-server.log
```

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

---

## 🔐 9. Security notes

- 🙅 Don't commit `.env`, `*.pem`, `*.pfx` or real MCP configs
- 🔁 Rotate secrets and certificates if they were ever exposed
- 👥 Prefer interactive sign-in or per-person credentials over a shared app
- 🧾 Every call is written to the audit log. Passwords and tokens are redacted for Exchange.

---

## 📄 License and credits

Released under the MIT License. 🧡 Built on the structure of [Lokka](https://github.com/merill/lokka) by Merill Fernando. See `LICENSE` for the full notice.