# 🛡️ Trinity-Defender

> *"Agent Smith detected."* 🕶️ Hunt threats, triage alerts and inspect devices across **Microsoft Defender** in plain language.

[![npm version](https://img.shields.io/npm/v/@sayanko/trinity-defender?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-defender)
[![downloads/month](https://img.shields.io/npm/dm/@sayanko/trinity-defender?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/@sayanko/trinity-defender)
[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)
[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)

## 🔱 The Trinity family

| 📦 Package | 🎯 Purpose |
|---|---|
| 🟦 **trinity-microsoft** | Microsoft Graph and Azure Resource Manager |
| 🛡️ **trinity-defender** (you are here) | Defender alerts, incidents, hunting, endpoints |
| 📬 **trinity-exchangeonline** | Exchange Online cmdlets over the admin REST endpoint |
| 🐚 **trinity-exchangeonlineshell** | The real PowerShell module, for Purview labels and more |

---

## 🚀 What can it do?

One tool reaches **three** Defender APIs, chosen with `apiType`. 🎛️

| 🌐 `apiType` | 🏠 API | 🧰 Examples |
|---|---|---|
| **`graph`** | Microsoft Graph Security | 🚨 `/security/alerts_v2`, 🧯 `/security/incidents`, 🔎 `POST /security/runHuntingQuery` (advanced hunting) |
| **`mde`** | Defender for Endpoint | 💻 `/api/machines`, 🚨 `/api/alerts`, 🔎 `POST /api/advancedqueries/run`, 🔒 isolate a machine, 🚫 manage indicators |
| **`m365d`** | Microsoft 365 Defender | 🧯 `/api/incidents`, 🔎 `POST /api/advancedhunting/run` |

✨ Extras: `fetchAll` pagination, regional endpoints, a full **audit log** of every call, and SSRF-safe URL handling. 🛡️

> ⚠️ There is **no read-only mode**. Whatever the service principal may do, the assistant may do (isolating devices, changing alerts, ...). Grant the narrowest permissions you can. 🔒

---

## ✅ Requirements

- 🟢 **Node.js 20.11+**
- 🧰 An MCP client (VS Code Copilot Agent mode, Claude Desktop, ...)
- 🏢 An Entra app registration with Defender permissions

---

## 📥 Install

**💻 VS Code** (`mcp.json`)

```json
{
  "servers": {
    "Trinity-Defender": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-defender@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    }
  }
}
```

**🖥️ Claude Desktop**: same entry under `mcpServers`, without `"type"`.

🔄 Restart the server after saving.

---

## 🔑 App registration and permissions

1. Entra admin center ➡️ **App registrations** ➡️ **New registration**
2. Copy **Tenant ID** and **Client ID**, create a **client secret** (or upload a certificate)
3. **API permissions** ➡️ **Application permissions** ➡️ **Grant admin consent**

| 🌐 API (under "APIs my organization uses") | `apiType` | 🔐 Example permissions |
|---|---|---|
| Microsoft Graph | `graph` | `SecurityAlert.Read.All`, `SecurityIncident.Read.All`, `ThreatHunting.Read.All` |
| WindowsDefenderATP | `mde` | `Machine.Read.All`, `Alert.Read.All`, `AdvancedQuery.Read.All`, `Machine.Isolate` |
| Microsoft Threat Protection | `m365d` | `Incident.Read.All`, `AdvancedHunting.Read.All` |

🧩 The last two only appear if Defender is licensed in the tenant (otherwise you'll see `AADSTS500011`).

🙋 **No app?** Set `USE_INTERACTIVE=true` and sign in as yourself, then use `add-defender-permission` to request more scopes.

---

## 🧰 Tools

| 🛠️ Tool | 📝 What it does |
|---|---|
| **`Trinity-Defender`** | Calls Graph Security, Defender for Endpoint or Microsoft 365 Defender. Parameters: `apiType`, `path`, `method`, `queryParams`, `body`, `graphApiVersion`, `fetchAll`, `consistencyLevel` |
| **`get-auth-status`** | Shows the auth mode and the roles or scopes in the token for a chosen `apiType` |
| **`set-access-token`** | Supplies a token per API in client-provided token mode |
| **`add-defender-permission`** | Interactive mode only: signs in again for extra scopes |

🧱 `mde` and `m365d` paths must start with `/api`. Results are capped at 10,000 items and 200,000 characters per call.

---

## 💬 Try asking

- 💬 *"Show the 10 most recent high-severity alerts."*
- 💬 *"List open incidents and who they're assigned to."*
- 💬 *"Run an advanced hunting query for failed sign-ins in the last 24 hours."*
- 💬 *"Which devices are at high risk?"*
- 💬 *"Show the alert evidence for incident 1234."*

🔎 Hunting bodies look like `{ "query": "..." }` on Graph and `{ "Query": "..." }` on `mde` and `m365d`.

---

## ⚙️ Environment variables

| 🏷️ Variable | 📖 Purpose |
|---|---|
| `TENANT_ID`, `CLIENT_ID`, `CLIENT_SECRET` | App credentials |
| `CERTIFICATE_PATH`, `CERTIFICATE_PASSWORD`, `USE_CERTIFICATE` | Certificate auth |
| `USE_INTERACTIVE`, `REDIRECT_URI` | Sign in as a user |
| `USE_CLIENT_TOKEN`, `ACCESS_TOKEN` | Tokens supplied by the client (the initial one is treated as a Graph token) |
| `USE_GRAPH_BETA` | `false` for Graph v1.0 |
| `DEFENDER_REGION` | `us`, `eu`, `uk`, `au`, `swa` or `ina` for regional endpoints |
| `DEFENDER_GRAPH_PATH_PREFIXES` | Optional Graph restriction, e.g. `/security,/identityProtection` |

---

## 🛠️ Troubleshooting

| 😵 Problem | 💡 Fix |
|---|---|
| 403 | Missing permission or admin consent for that API |
| `AADSTS500011` | Defender API not available in the tenant (licence) |
| 401 on `mde` only | Try setting `DEFENDER_REGION` |
| `command not found` (exit 127) | The published package lacks `build/main.js`. Rebuild and republish |
| Server won't start | **MCP: List Servers** ➡️ **Show Output** |

📜 The audit log `mcp-server.log` records queries and request bodies. Treat it as sensitive. 🕵️

---

## 🔐 Security notes

- 🙅 Never commit secrets or certificates
- 🔁 Rotate credentials if exposed
- 👥 Prefer interactive sign-in or per-person apps over one shared app

---



*"There is no spoon."* 🥄