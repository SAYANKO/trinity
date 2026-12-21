# 📬 Trinity-ExchangeOnline

> *"Mr. Anderson, you have mail."* 🕶️ Run **Exchange Online administration** from a chat, without installing PowerShell.

[![npm version](https://img.shields.io/npm/v/@sayanko/trinity-exchangeonline?logo=npm&color=cb3837)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonline)
[![downloads/month](https://img.shields.io/npm/dm/@sayanko/trinity-exchangeonline?label=downloads%2Fmonth&color=blue)](https://www.npmjs.com/package/@sayanko/trinity-exchangeonline)
[![GitHub stars](https://img.shields.io/github/stars/SAYANKO/trinity?style=flat&logo=github)](https://github.com/SAYANKO/trinity/stargazers)
[![license](https://img.shields.io/github/license/SAYANKO/trinity?color=green)](https://github.com/SAYANKO/trinity/blob/main/LICENSE)

## 🔱 The Trinity family

| 📦 Package | 🎯 Purpose |
|---|---|
| 🟦 **trinity-microsoft** | Microsoft Graph and Azure Resource Manager |
| 🛡️ **trinity-defender** | Defender alerts, incidents, hunting, endpoints |
| 📬 **trinity-exchangeonline** (you are here) | Exchange Online cmdlets over the admin REST endpoint |
| 🐚 **trinity-exchangeonlineshell** | The real PowerShell module, for Purview labels and more |

---

## 🚀 What can it do?

It runs **Exchange Online cmdlets by name** through the same admin REST endpoint the ExchangeOnlineManagement module uses. No PowerShell needed. ⚡

| 🧰 Task | 🧾 Cmdlets |
|---|---|
| 📮 Mailboxes | `New-Mailbox`, `Get-Mailbox`, `Set-Mailbox`, `Remove-Mailbox` |
| 🤝 Shared mailboxes | `New-Mailbox -Shared`, `Add-MailboxPermission`, `Add-RecipientPermission` |
| 🚪 Rooms and equipment | `New-Mailbox -Room`, `New-Mailbox -Equipment`, `Set-CalendarProcessing` |
| 📋 Distribution lists | `New-DistributionGroup`, `Get-DistributionGroupMember`, `Add-DistributionGroupMember` |
| 🎯 Dynamic DLs (DDL) | `New-DynamicDistributionGroup`, `Get-DynamicDistributionGroupMember` |
| 🔐 Mail-enabled security groups | `New-DistributionGroup -Type Security` |
| 👥 Microsoft 365 groups | `Get-UnifiedGroup`, `Get-UnifiedGroupLinks -LinkType Members` |
| 📇 Contacts | `New-MailContact`, `Remove-MailContact`, `Get-MailContact` |
| 📜 Mail flow | `Get-TransportRule`, `New-TransportRule` and more |

🏭 Bonus: a **bulk tool** to run up to 500 commands in a row (create 50 rooms in one go), automatic retries on throttling, pagination, and an audit log with passwords redacted. 🧾

> ⚠️ There is **no read-only mode**. Destructive cmdlets run immediately. Access is limited only by the Exchange roles you give the app. 🔒

> 🐚 **Need Purview or Security & Compliance cmdlets** (`Get-Label`, `New-Label`, DLP, retention)? This server can't run those. Use **trinity-exchangeonlineshell**.

---

## ✅ Requirements

- 🟢 **Node.js 20.11+**
- 🧰 An MCP client (VS Code Copilot Agent mode, Claude Desktop, ...)
- 🏢 An Entra app registration with a **certificate** and Exchange permissions

---

## 📥 Install

**💻 VS Code** (`mcp.json`)

```json
{
  "servers": {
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
    }
  }
}
```

**🖥️ Claude Desktop**: same entry under `mcpServers`, without `"type"`. 🔄 Restart the server after saving.

---

## 🔑 Authentication setup

Exchange app-only access uses a **certificate** (a client secret may be rejected). 📜

**1. 🔏 Create the certificate**

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 730 -subj "/CN=Trinity-ExchangeOnline"
cat key.pem cert.pem > trinity-exo.pem
```

**2. ⬆️ Upload `cert.pem`** (public certificate only) in the app registration under **Certificates & secrets** ➡️ **Certificates**. If rejected, convert it: `openssl x509 -in cert.pem -outform DER -out trinity-exo.cer`.

**3. ➕ Permission:** API permissions ➡️ **Office 365 Exchange Online** ➡️ **Application permissions** ➡️ `Exchange.ManageAsApp` ➡️ **Grant admin consent**.

**4. 👤 Role:** Entra ➡️ **Roles and administrators**: assign the app's service principal an Exchange role (for example **Exchange Administrator**, or a narrower one such as **Recipient Management**).

**5. 📍 Point `CERTIFICATE_PATH` at `trinity-exo.pem`** (certificate plus private key), never at the `.cer`.

> 🚫 Never share `key.pem` or `trinity-exo.pem`. Keep them out of git.

🙋 **No app?** Set `USE_INTERACTIVE=true` and sign in with an account that holds an Exchange admin role.

---

## 🧰 Tools

| 🛠️ Tool | 📝 What it does |
|---|---|
| **`Trinity-ExchangeOnline`** | Runs one cmdlet. Parameters: `cmdletName`, `parameters`, `fetchAll` |
| **`Trinity-ExchangeOnline-Bulk`** | Runs many cmdlets in order with a per-command report. Parameters: `commands`, `stopOnError`, `delayMs` |
| **`get-auth-status`** | Shows the auth mode, tenant and token roles |
| **`set-access-token`** | Supplies a token in client-provided token mode |
| **`add-exchange-permission`** | Interactive mode only: signs in again for extra scopes |

🧠 Parameter rules: names have **no leading dash**, switches are **booleans** (`{"Shared": true}`), lists are **arrays**.

---

## 💬 Try asking

- 💬 *"Create a shared mailbox called Support with the address support@contoso.com."*
- 💬 *"Who are the members of the distribution list Sales-All?"*
- 💬 *"Create room mailboxes Room-101 to Room-120."* (uses the bulk tool 🏭)
- 💬 *"Who has Full Access to the mailbox finance@contoso.com?"*
- 💬 *"Show the members of the Microsoft 365 group Project-X."*
- 💬 *"Create a contact for John Smith at partner.com."*

---

## ⚙️ Environment variables

| 🏷️ Variable | 📖 Purpose |
|---|---|
| `TENANT_ID`, `CLIENT_ID` | Tenant and app IDs |
| `CERTIFICATE_PATH`, `CERTIFICATE_PASSWORD` | Certificate file (with private key) and optional password |
| `CLIENT_SECRET` | Client secret (certificate is preferred) |
| `EXO_ORGANIZATION` | Optional tenant domain, adds the routing header the module sends |
| `USE_CERTIFICATE`, `USE_INTERACTIVE`, `USE_CLIENT_TOKEN`, `ACCESS_TOKEN`, `REDIRECT_URI` | Auth mode selection |

---

## 🛠️ Troubleshooting

| 😵 Problem | 💡 Fix |
|---|---|
| `command not found` (exit 127) | Package published without `build/main.js`. Rebuild and republish |
| Entra rejects the certificate upload | Upload `cert.pem` or the `.cer`, never the key file |
| `AADSTS700027` | The `.pem` doesn't match the uploaded certificate |
| 401/403 from Exchange | Missing `Exchange.ManageAsApp`, admin consent, or the Exchange role |
| `Invalid response body ... incorrect header check` | Update to the latest version (it uses Node's built-in `fetch`) |
| A cmdlet "terminated" or isn't found | It may belong to Security & Compliance. Use trinity-exchangeonlineshell |
| Browser sign-in opens unexpectedly | The certificate variables weren't found. Check names, or set `USE_CERTIFICATE=true` |

📜 Calls are logged to `mcp-server.log` with secrets redacted. Treat it as sensitive. 🕵️

> 🔬 This uses an endpoint Microsoft doesn't document for direct use. It works the way the PowerShell module does, but it could change without notice.

---



*"Follow the white rabbit."* 🐇