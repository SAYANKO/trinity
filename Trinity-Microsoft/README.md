# 🟦 Trinity-Microsoft

> *"Welcome to the real world."* 🕶️ Talk to **Microsoft Graph (Entra / M365)** and **Azure** in plain language from any MCP client.

[![npm version](https://img.shields.io/npm/v/@sayanko/trinity-microsoft?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-microsoft)
[![downloads/month](https://img.shields.io/npm/dm/@sayanko/trinity-microsoft?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/@sayanko/trinity-microsoft)
[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)
[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)

## 🔱 The Trinity family

| 📦 Package | 🎯 Purpose |
|---|---|
| 🟦 **trinity-microsoft** (you are here) | Microsoft Graph and Azure Resource Manager |
| 🛡️ **trinity-defender** | Defender alerts, incidents, hunting, endpoints |
| 📬 **trinity-exchangeonline** | Exchange Online cmdlets over the admin REST endpoint |
| 🐚 **trinity-exchangeonlineshell** | The real PowerShell module, for Purview labels and more |

---

## 🚀 What can it do?

One generic tool calls any Graph or Azure REST endpoint, so your reach is whatever the app or user is permitted to do. 💪

| 🌐 `apiType` | 🧰 Examples of what you can ask |
|---|---|
| **`graph`** | 👥 users and groups, 🔐 Entra roles and sign-ins, 💻 Intune devices, 📧 mail and calendars, 💬 Teams, 📁 SharePoint and OneDrive, 🏷️ licences, 🛡️ conditional access |
| **`azure`** | ☁️ subscriptions, 📦 resource groups, 🖥️ VMs, 🗄️ storage, 🔑 Key Vault, 📊 any ARM resource |

✨ Handy extras: automatic **pagination** (`fetchAll`), Graph **beta or v1.0**, `ConsistencyLevel` header support for advanced queries, and SSRF-safe URL building. 🛡️

> ⚠️ There is **no read-only mode**. Access is limited only by the permissions you grant. Grant the narrowest ones you can. 🔒

---

## ✅ Requirements

- 🟢 **Node.js 20.11+** (22 LTS recommended)
- 🧰 An MCP client: VS Code (Copilot Agent mode), Claude Desktop, ...
- 🏢 An Entra **app registration**, or an account for interactive sign-in

---

## 📥 Install

No manual install needed. `npx` downloads it on first run. 🎁

**💻 VS Code** (`mcp.json`, uses the `servers` key)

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
    }
  }
}
```

**🖥️ Claude Desktop** (`claude_desktop_config.json`, uses `mcpServers`, no `type`)

```json
{
  "mcpServers": {
    "Trinity-Microsoft": {
      "command": "npx",
      "args": ["-y", "@sayanko/trinity-microsoft@latest"],
      "env": {
        "TENANT_ID": "<tenant-id>",
        "CLIENT_ID": "<app-client-id>",
        "CLIENT_SECRET": "<client-secret>"
      }
    }
  }
}
```

🔄 Restart the server (VS Code: **MCP: List Servers**) or fully quit and reopen Claude Desktop.

---

## 🔑 Authentication modes

| 🔐 Mode | ⚙️ How to enable |
|---|---|
| 🤫 **Client secret** | `TENANT_ID` + `CLIENT_ID` + `CLIENT_SECRET` |
| 📜 **Certificate** | `TENANT_ID` + `CLIENT_ID` + `CERTIFICATE_PATH` (+ `USE_CERTIFICATE=true`) |
| 🙋 **Interactive** | `USE_INTERACTIVE=true` (sign in as yourself in a browser) |
| 🎟️ **Client-provided token** | `USE_CLIENT_TOKEN=true` and give tokens with `set-access-token` |

### 🧪 App registration steps

1. Entra admin center ➡️ **App registrations** ➡️ **New registration**
2. Copy the **Tenant ID** and **Client ID**
3. **Certificates & secrets** ➡️ create a secret (or upload a certificate)
4. **API permissions** ➡️ add **Application permissions** (for example `User.Read.All`, `Group.Read.All`) ➡️ **Grant admin consent**
5. ☁️ For Azure: in the subscription, **Access control (IAM)** ➡️ assign the app a role such as **Reader** or **Contributor**

---

## 🧰 Tools

| 🛠️ Tool | 📝 What it does |
|---|---|
| **`Trinity-Microsoft`** | Calls Graph or Azure. Parameters: `apiType`, `path`, `method`, `queryParams`, `body`, `graphApiVersion`, `fetchAll`, `consistencyLevel`, plus `apiVersion` and `subscriptionId` for Azure |
| **`get-auth-status`** | Shows the auth mode and the permissions in the current token |
| **`set-access-token`** | Supplies a token in client-provided token mode |
| **`add-graph-permission`** | Interactive mode only: signs in again to grant extra Graph scopes |

---

## 💬 Try asking

- 💬 *"List the first 20 users with their job titles."*
- 💬 *"Which groups is jane@contoso.com a member of?"*
- 💬 *"Show every user whose licence includes Microsoft 365 E5."* (uses `consistencyLevel: eventual`)
- 💬 *"List my Azure subscriptions and their resource groups."*
- 💬 *"Create a security group called Finance-Team."*

🐇 Under the hood, Graph calls look like `GET /users?$top=20` and Azure calls like `GET /subscriptions` with `apiVersion: 2022-12-01`.

---

## ⚙️ Environment variables

| 🏷️ Variable | 📖 Purpose |
|---|---|
| `TENANT_ID` | Directory (tenant) ID |
| `CLIENT_ID` | App registration (client) ID |
| `CLIENT_SECRET` | Client secret |
| `CERTIFICATE_PATH` / `CERTIFICATE_PASSWORD` | Certificate file (with private key) and optional password |
| `USE_INTERACTIVE` / `USE_CERTIFICATE` / `USE_CLIENT_TOKEN` | Pick the auth mode |
| `ACCESS_TOKEN` | Initial token for client-provided token mode |
| `REDIRECT_URI` | Redirect URI for interactive sign-in |
| `USE_GRAPH_BETA` | `false` to use Graph v1.0 instead of beta |

---

## 🛠️ Troubleshooting

| 😵 Problem | 💡 Fix |
|---|---|
| 403 Forbidden | Missing API permission or admin consent. Azure: missing IAM role |
| `command not found` (exit 127) | Package published without `build/main.js`. Rebuild and republish |
| Browser sign-in opens unexpectedly | The credentials weren't found, so it fell back to interactive. Check variable names |
| Server won't start | Open **Show Output** in **MCP: List Servers** and read the first error line |

📜 Calls are written to `mcp-server.log` (next to the compiled files). Treat it as sensitive and never commit it. 🕵️

---

## 🔐 Security notes

- 🙅 Never commit secrets, certificates or real MCP configs
- 🔁 Rotate secrets if they leak
- 👥 Prefer interactive sign-in or per-person credentials over a shared app

---



*"I know kung fu."* 🥋