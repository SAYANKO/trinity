# 🐚 Trinity-ExchangeOnlineShell

> *"Jacking in..."* 🔌🕶️ Drive the **real ExchangeOnlineManagement PowerShell module** from a chat, including **Purview sensitivity labels**.

[![npm version](https://img.shields.io/npm/v/@sayanko/trinity-exchangeonlineshell?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonlineshell)
[![downloads/month](https://img.shields.io/npm/dm/@sayanko/trinity-exchangeonlineshell?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonlineshell)
[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)
[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)

## 🔱 The Trinity family

| 📦 Package | 🎯 Purpose |
|---|---|
| 🟦 **trinity-microsoft** | Microsoft Graph and Azure Resource Manager |
| 🛡️ **trinity-defender** | Defender alerts, incidents, hunting, endpoints |
| 📬 **trinity-exchangeonline** | Exchange Online cmdlets over the admin REST endpoint |
| 🐚 **trinity-exchangeonlineshell** (you are here) | The real PowerShell module, for Purview labels and more |

---

## 🚀 What can it do?

It starts a local **PowerShell 7** process, signs in with `Connect-ExchangeOnline` or `Connect-IPPSSession`, and runs cmdlets from that session. 🔌

| 🌐 `service` | 🔗 Connects with | 🧰 Examples |
|---|---|---|
| **`exchange`** | `Connect-ExchangeOnline` | Everything in the module: mailboxes, shared mailboxes, DL/DDL, M365 groups, contacts, rooms, equipment, transport rules |
| **`compliance`** | `Connect-IPPSSession` | 🏷️ `Get-Label`, `New-Label`, `Set-Label`, `Get-LabelPolicy`, `Set-LabelPolicy`, 🛑 DLP policies, 🗂️ retention, 🔎 compliance searches |

🤝 **When to use it:** try **trinity-exchangeonline** first for plain Exchange work (it is faster and needs no PowerShell). Switch to this server for Security & Compliance cmdlets, or anything the REST endpoint can't run.

✨ Extras: separate session per service, automatic reconnect, a **bulk tool**, `select`/`depth`/`maxItems` to keep output small, and an audit log with secrets redacted. 🧾

### 🧱 Guardrails

- ✅ Only cmdlets of the **connected Exchange or Compliance session** can run
- 🚫 General PowerShell (`Remove-Item`, `Invoke-Expression`, `Start-Process`, ...) is blocked
- 🚫 `Connect-` and `Disconnect-` are handled by the server

> ⚠️ There is **no read-only mode**. Destructive cmdlets run immediately, limited only by the roles of the signed-in identity. 🔒

---

## ✅ Requirements

- 🟢 **Node.js 20.11+**
- 🐚 **PowerShell 7** (`pwsh`)
- 📦 The **ExchangeOnlineManagement** module
- 🧰 An MCP client (VS Code Copilot Agent mode, Claude Desktop, ...)

```bash
brew install powershell
pwsh -Command "Install-Module ExchangeOnlineManagement -Scope CurrentUser"
```

Every machine that runs this server needs PowerShell and the module. 🖥️

---

## 📥 Install

**🏠 Local build** (before or without npm)

```bash
npm install
npm run build
```

```json
{
  "servers": {
    "Trinity-ExchangeOnlineShell": {
      "type": "stdio",
      "command": "node",
      "args": ["/full/path/Trinity-ExchangeOnlineShell/build/main.js"],
      "env": {
        "CLIENT_ID": "<app-client-id>",
        "EXO_ORGANIZATION": "contoso.onmicrosoft.com",
        "CERTIFICATE_PATH": "/Users/<you>/certs/trinity-exo.pem",
        "USE_CERTIFICATE": "true"
      }
    }
  }
}
```

**☁️ From npm:** replace `command` and `args` with `"command": "npx"` and `"args": ["-y", "@sayanko/trinity-exchangeonlineshell@latest"]`.

🖥️ For Claude Desktop, use `mcpServers` and drop `"type"`. 🔄 Restart the server after saving.

---

## 🔑 Sign-in options

| 🔐 Mode | ⚙️ Settings |
|---|---|
| 📜 **Certificate (app-only)** | `CLIENT_ID`, `EXO_ORGANIZATION`, and `CERTIFICATE_PATH` (a `.pem` with certificate and key, or a `.pfx` with `CERTIFICATE_PASSWORD`) or `CERTIFICATE_THUMBPRINT` |
| 🙋 **Interactive** | `USE_INTERACTIVE=true` and optionally `EXO_USER_PRINCIPAL_NAME`. A browser opens on the first cmdlet call |
| 📟 **Device code** | Interactive plus `EXO_DEVICE_CODE=true` (the code is printed in the server output) |

🕐 The server **signs in on the first cmdlet call**, not at startup.

### 📜 Certificate setup

1. 🔏 Create it: `openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 730 -subj "/CN=Trinity-ExchangeOnlineShell"` then `cat key.pem cert.pem > trinity-exo.pem`
2. ⬆️ Upload **`cert.pem`** (public part only) under **Certificates & secrets**
3. ➕ Add **Office 365 Exchange Online** ➡️ **Application permissions** ➡️ `Exchange.ManageAsApp` ➡️ **Grant admin consent**
4. 👤 Assign the app's service principal a role: **Exchange Administrator** for the `exchange` service, and a compliance role such as **Compliance Administrator** for the `compliance` service
5. 📍 Set `CERTIFICATE_PATH` to the combined `.pem` (or a `.pfx`)

> 🔬 App-only sign-in for Security & Compliance depends on your module version and roles. If it fails, try **interactive** sign-in as a Compliance or Security administrator first.

---

## 🧰 Tools

| 🛠️ Tool | 📝 What it does |
|---|---|
| **`Trinity-ExchangeOnlineShell`** | Runs one cmdlet. Parameters: `service`, `cmdletName`, `parameters`, `select`, `depth`, `maxItems` |
| **`Trinity-ExchangeOnlineShell-Bulk`** | Runs up to 500 cmdlets in order with a per-command report |
| **`get-shell-status`** | Checks PowerShell, the module and the state of each session |
| **`shell-disconnect`** | Closes the sessions (the next call signs in again) |

🧠 Parameter rules: names have **no leading dash**, switches are **booleans**, lists are **arrays**, and a SecureString is `{"__secureString": "text"}`.

---

## 💬 Try asking

- 💬 *"Run get-shell-status."*
- 💬 *"List the sensitivity labels in the tenant."* (`compliance` ➡️ `Get-Label`)
- 💬 *"Show the settings of the label 'Trusted people'."*
- 💬 *"Create a label named SMD with the same tooltip as 'Trusted people'."*
- 💬 *"Which label policies publish the label Confidential?"*
- 💬 *"List shared mailboxes."* (`exchange` ➡️ `Get-Mailbox -RecipientTypeDetails SharedMailbox`)

🏷️ A new label reaches users only after it is added to a label policy (`Set-LabelPolicy -AddLabels`). There's no clone command, so the settings are copied explicitly.

---

## ⚙️ Environment variables

| 🏷️ Variable | 📖 Purpose |
|---|---|
| `CLIENT_ID` | App (client) ID GUID for certificate mode |
| `EXO_ORGANIZATION` | Tenant domain, e.g. `contoso.onmicrosoft.com` |
| `CERTIFICATE_PATH`, `CERTIFICATE_PASSWORD`, `CERTIFICATE_THUMBPRINT` | Certificate settings |
| `USE_CERTIFICATE`, `USE_INTERACTIVE` | Force an auth mode |
| `EXO_USER_PRINCIPAL_NAME`, `EXO_DEVICE_CODE` | Interactive options |
| `EXO_ENVIRONMENT` | Sovereign cloud name for `-ExchangeEnvironmentName` (untested) |
| `PWSH_PATH` | Path to `pwsh` if it isn't on the PATH |
| `EXOSHELL_TIMEOUT_SECONDS` | Per-cmdlet timeout (default 120) |

---

## 🛠️ Troubleshooting

| 😵 Problem | 💡 Fix |
|---|---|
| `PowerShell 7 ('pwsh') was not found` | `brew install powershell`, or set `PWSH_PATH` |
| `ExchangeOnlineManagement module is not installed` | `Install-Module ExchangeOnlineManagement -Scope CurrentUser` |
| Server exits at startup | Read the first line of the error. It names a bad `CLIENT_ID`, `EXO_ORGANIZATION` or `CERTIFICATE_PATH` |
| `AADSTS90013` / "Invalid scope" | A malformed `CLIENT_ID` or `EXO_ORGANIZATION`. The sign-in settings are written to `mcp-server.log` |
| `AADSTS700027` | The `.pem` doesn't match the uploaded certificate |
| Browser opens unexpectedly | Certificate settings weren't found. Set `USE_CERTIFICATE=true` to get a clear error instead |
| "Blocked: ... does not belong to the connected session" | Only Exchange/Compliance cmdlets are allowed |
| Timed out | Raise `EXOSHELL_TIMEOUT_SECONDS`. The session resets and reconnects |

📜 Every call is written to `mcp-server.log` (secrets redacted). Treat it as sensitive. 🕵️

---

## 🔐 Security notes

- 🙅 Never commit `.pem`, `.pfx`, secrets or real MCP configs
- 🧼 The host script is written to a private temp folder and removed when the session ends
- 👥 Prefer interactive sign-in or per-person credentials over a shared app

---



*"Free your mind."* 🧠