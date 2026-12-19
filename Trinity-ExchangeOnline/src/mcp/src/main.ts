#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fetch from 'isomorphic-fetch';
import { randomUUID } from "crypto";
import { logger } from "./logger.js";
import { AuthManager, AuthMode, AuthConfig, getTenantIdFromToken } from "./auth.js";
import {
  TrinityClientId,
  TrinityDefaultTenantId,
  TrinityDefaultRedirectUri,
  ExchangeAudience,
  ExchangeAdminBaseUrl,
  MaxFetchAllItems,
  MaxFetchAllPages,
  MaxResponseChars,
  MaxBulkCommands,
  MaxRetryAttempts,
} from "./constants.js";

// Set up global fetch
global.fetch = fetch;

// Create server instance
const server = new McpServer({
  name: "Trinity-ExchangeOnline",
  version: "0.1.0",
});

logger.info("Starting Trinity-ExchangeOnline MCP Server (v0.1.0)");

// Initialize authentication
let authManager: AuthManager | null = null;

// Optional tenant domain (e.g. contoso.onmicrosoft.com), used for the X-AnchorMailbox routing header
const exoOrganization = process.env.EXO_ORGANIZATION?.trim();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CMDLET_NAME_PATTERN = /^[A-Za-z]+-[A-Za-z0-9]+$/;

function validateCmdletName(cmdletName: string): void {
  if (!CMDLET_NAME_PATTERN.test(cmdletName)) {
    throw new Error(`Invalid cmdlet name '${cmdletName}'. Expected the form Verb-Noun, e.g. Get-Mailbox.`);
  }
}

// Remove secrets from anything written to the audit log
function redact(value: any): any {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = /pass(word)?|secret|token|credential/i.test(key) ? "[REDACTED]" : redact(v);
    }
    return out;
  }
  return value;
}

function resolveTenantId(token: string): string {
  const candidate = getTenantIdFromToken(token) ??
    (process.env.TENANT_ID && process.env.TENANT_ID !== TrinityDefaultTenantId ? process.env.TENANT_ID : undefined);
  if (!candidate) {
    throw new Error("Unable to determine the tenant ID from the access token. Set TENANT_ID to your tenant ID or domain.");
  }
  // The value goes into the URL path, so only accept a GUID or a plain domain name
  if (!/^[0-9a-fA-F-]{36}$/.test(candidate) && !/^[A-Za-z0-9.-]+$/.test(candidate)) {
    throw new Error("Tenant identifier contains unexpected characters.");
  }
  return candidate;
}

function buildHeaders(token: string, cmdletName: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json;odata.metadata=minimal',
    'Accept-Charset': 'UTF-8',
    'Prefer': 'odata.maxpagesize=1000',
    'X-ResponseFormat': 'json',
    'X-ClientApplication': 'Trinity-ExchangeOnline',
    'X-CmdletName': cmdletName,
    'client-request-id': randomUUID(),
  };
  if (exoOrganization) {
    headers['X-AnchorMailbox'] = `UPN:SystemMailbox{bb558c35-97f1-4cb9-8ff7-d53741dc928c}@${exoOrganization}`;
  }
  return headers;
}

/** Ensures a server-provided nextLink stays on the Exchange host before the bearer token is sent to it. */
function assertExchangeHost(link: string): string {
  const expected = new URL(ExchangeAudience).hostname;
  const parsed = new URL(link);
  if (parsed.protocol !== "https:" || parsed.hostname !== expected) {
    throw new Error(`Refusing to follow nextLink to unexpected host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorMessage(data: any): string {
  const err = data?.error;
  if (err) {
    const inner = err.innererror?.message || err.details?.map?.((d: any) => d?.message).filter(Boolean).join("; ");
    return [err.code, err.message, inner].filter(Boolean).join(" - ");
  }
  return typeof data === "string" ? data : JSON.stringify(data);
}

// POST to the InvokeCommand endpoint with retry on throttling / transient errors
async function postInvoke(url: string, body: string, cmdletName: string): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    if (!authManager) {
      throw new Error("Auth manager not initialized");
    }
    // Re-acquire the token for every request (tokens might expire)
    const token = await authManager.getAccessToken();

    const response = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(token, cmdletName),
      body,
    });
    const text = await response.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      logger.error(`Failed to parse JSON response for ${cmdletName}`, text);
      data = { rawResponse: text };
    }

    const transient = response.status === 429 || response.status === 503 || response.status === 504;
    if (transient && attempt < MaxRetryAttempts) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const waitMs = Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * attempt, 60000);
      logger.info(`Exchange returned ${response.status} for ${cmdletName}; retrying in ${waitMs}ms (attempt ${attempt}/${MaxRetryAttempts})`);
      await sleep(waitMs);
      continue;
    }

    if (!response.ok) {
      logger.error(`Exchange error for ${cmdletName} (${response.status}):`, data);
      const err: any = new Error(`Exchange Online error (${response.status}) running ${cmdletName}: ${extractErrorMessage(data)}`);
      err.statusCode = response.status;
      err.body = data;
      throw err;
    }
    return data;
  }
}

/**
 * Runs one Exchange Online cmdlet through the admin REST endpoint (the same endpoint the
 * ExchangeOnlineManagement PowerShell module uses) and returns its output objects.
 */
async function invokeCmdlet(
  cmdletName: string,
  parameters: Record<string, any> | undefined,
  fetchAll: boolean
): Promise<{ value: any[]; truncated: boolean; hasMore: boolean }> {
  validateCmdletName(cmdletName);
  if (!authManager) {
    throw new Error("Auth manager not initialized");
  }

  const token = await authManager.getAccessToken();
  const tenantId = resolveTenantId(token);
  const firstUrl = `${ExchangeAdminBaseUrl}/${tenantId}/InvokeCommand`;
  const body = JSON.stringify({
    CmdletInput: {
      CmdletName: cmdletName,
      Parameters: parameters ?? {},
    },
  });

  let all: any[] = [];
  let currentUrl: string | null = firstUrl;
  let pages = 0;
  let truncated = false;
  let hasMore = false;

  while (currentUrl) {
    pages++;
    const data: any = await postInvoke(currentUrl, body, cmdletName);

    if (Array.isArray(data?.value)) {
      all = all.concat(data.value);
    } else if (data && Object.keys(data).filter((k) => !k.startsWith("@odata")).length > 0) {
      all.push(data);
    }

    const next: string | undefined = data?.['@odata.nextLink'];
    if (!next) {
      break;
    }
    if (!fetchAll) {
      hasMore = true;
      break;
    }
    if (all.length >= MaxFetchAllItems || pages >= MaxFetchAllPages) {
      truncated = true;
      all = all.slice(0, MaxFetchAllItems);
      break;
    }
    // SECURITY: never send the bearer token to a host other than Exchange Online
    currentUrl = assertExchangeHost(next);
  }

  return { value: all, truncated, hasMore };
}

function limitOutput(json: string): string {
  if (json.length > MaxResponseChars) {
    return json.slice(0, MaxResponseChars) +
      `\n\n[Output truncated at ${MaxResponseChars} characters. Narrow the query with -Filter, -Identity, -ResultSize or a Properties selection.]`;
  }
  return json;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

server.tool(
  "Trinity-ExchangeOnline",
  "Run any Exchange Online PowerShell cmdlet (ExchangeOnlineManagement equivalent) through the Exchange admin REST endpoint. Examples: Get-Mailbox, New-Mailbox (with Shared/Room/Equipment = true), Set-Mailbox, Add-MailboxPermission, New-DistributionGroup (Type: 'Security' for mail-enabled security groups), Get-DistributionGroupMember, New-DynamicDistributionGroup, Get-DynamicDistributionGroupMember, New-UnifiedGroup, Get-UnifiedGroupLinks (LinkType: 'Members'), New-MailContact, Remove-MailContact, Set-CalendarProcessing, Get-TransportRule. Pass parameters as a JSON object using the cmdlet's parameter names WITHOUT the leading dash; switch parameters are booleans (e.g. { \"Shared\": true }); lists are arrays. Access is limited only by the permissions and Exchange roles granted to the signed-in identity or service principal. Destructive cmdlets run immediately; there is no interactive confirmation (pass \"Confirm\": false if the service asks for it).",
  {
    cmdletName: z.string().describe("The cmdlet to run, in Verb-Noun form (e.g. 'Get-Mailbox', 'New-DistributionGroup')"),
    parameters: z.record(z.string(), z.any()).optional().describe("Cmdlet parameters as a JSON object, e.g. { \"Identity\": \"sales@contoso.com\" } or { \"Name\": \"Support\", \"Shared\": true }"),
    fetchAll: z.boolean().optional().default(false).describe("Set to true to automatically fetch all pages for list results (e.g. Get-Mailbox across a large tenant). Default is false."),
  },
  async ({ cmdletName, parameters, fetchAll }) => {
    logger.info(`Executing Trinity-ExchangeOnline tool: cmdlet=${cmdletName}, fetchAll=${fetchAll}`);
    // Audit trail of everything the model runs (secrets are redacted, tokens are never logged)
    logger.info("AUDIT cmdlet call", { cmdletName, parameters: redact(parameters) });

    try {
      const result = await invokeCmdlet(cmdletName, parameters, fetchAll);

      let resultText = `Result for ${cmdletName}:\n\n`;
      if (result.value.length === 0) {
        resultText += "Cmdlet completed successfully and returned no output.";
      } else {
        resultText += limitOutput(JSON.stringify({ count: result.value.length, value: result.value }, null, 2));
      }
      if (result.hasMore) {
        resultText += `\n\nNote: More results are available. To retrieve all pages, add the parameter 'fetchAll: true' to your request.`;
      }
      if (result.truncated) {
        resultText += `\n\nNote: Results were capped at ${MaxFetchAllItems} items. Narrow the query to see the rest.`;
      }

      return {
        content: [{ type: "text" as const, text: resultText }],
      };
    } catch (error: any) {
      logger.error(`Error in Trinity-ExchangeOnline tool (cmdlet: ${cmdletName}):`, { message: error?.message, statusCode: error?.statusCode, body: error?.body });

      const errorBody = error?.body ? (typeof error.body === 'string' ? error.body : JSON.stringify(error.body)) : 'N/A';

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
            statusCode: error?.statusCode || 'N/A',
            errorBody: errorBody,
            cmdlet: cmdletName
          }),
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "Trinity-ExchangeOnline-Bulk",
  `Run many Exchange Online cmdlets in sequence, for example creating dozens of room or equipment mailboxes, adding many members, or creating many contacts. Each command is { cmdletName, parameters }. Returns a per-command success/failure report. Maximum ${MaxBulkCommands} commands per call. By default a failing command does not stop the rest.`,
  {
    commands: z.array(z.object({
      cmdletName: z.string().describe("Cmdlet in Verb-Noun form"),
      parameters: z.record(z.string(), z.any()).optional().describe("Cmdlet parameters (no leading dash; switches as booleans)"),
    })).min(1).max(MaxBulkCommands).describe("The cmdlets to run, in order"),
    stopOnError: z.boolean().optional().default(false).describe("Stop at the first failure (default false: continue and report every result)"),
    delayMs: z.number().int().min(0).max(10000).optional().default(0).describe("Optional pause between commands in milliseconds, to reduce throttling"),
  },
  async ({ commands, stopOnError, delayMs }) => {
    logger.info(`Executing Trinity-ExchangeOnline-Bulk with ${commands.length} commands (stopOnError=${stopOnError}, delayMs=${delayMs})`);

    const results: any[] = [];
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < commands.length; i++) {
      const { cmdletName, parameters } = commands[i];

      if (failed > 0 && stopOnError) {
        skipped++;
        results.push({ index: i, cmdletName, status: "skipped" });
        continue;
      }

      logger.info("AUDIT bulk cmdlet call", { index: i, cmdletName, parameters: redact(parameters) });
      try {
        const result = await invokeCmdlet(cmdletName, parameters, false);
        succeeded++;
        let output: string | undefined;
        if (result.value.length > 0) {
          output = JSON.stringify(result.value);
          if (output.length > 1500) {
            output = output.slice(0, 1500) + "…[truncated]";
          }
        }
        results.push({ index: i, cmdletName, status: "success", output });
      } catch (error: any) {
        failed++;
        logger.error(`Bulk command ${i} (${cmdletName}) failed:`, { message: error?.message, statusCode: error?.statusCode });
        results.push({ index: i, cmdletName, status: "failed", error: error?.message ?? String(error) });
      }

      if (delayMs > 0 && i < commands.length - 1) {
        await sleep(delayMs);
      }
    }

    const summary = { total: commands.length, succeeded, failed, skipped };
    return {
      content: [{
        type: "text" as const,
        text: limitOutput(JSON.stringify({ summary, results }, null, 2)),
      }],
      isError: failed > 0 && succeeded === 0,
    };
  }
);

// Add token management tools
server.tool(
  "set-access-token",
  "Set or update the access token for Exchange Online (audience https://outlook.office365.com). Use this when the MCP Client has obtained a fresh token through interactive authentication.",
  {
    accessToken: z.string().describe("The access token obtained from Exchange Online authentication"),
    expiresOn: z.string().optional().describe("Token expiration time in ISO format (optional, defaults to 1 hour from now)"),
  },
  async ({ accessToken, expiresOn }) => {
    try {
      const expirationDate = expiresOn ? new Date(expiresOn) : undefined;
      if (authManager?.getAuthMode() === AuthMode.ClientProvidedToken) {
        authManager.updateAccessToken(accessToken, expirationDate);

        return {
          content: [{
            type: "text" as const,
            text: "Access token updated successfully. You can now run Exchange Online cmdlets on behalf of the authenticated user."
          }],
        };
      } else {
        return {
          content: [{
            type: "text" as const,
            text: "Error: MCP Server is not configured for client-provided token authentication. Set USE_CLIENT_TOKEN=true in environment variables."
          }],
          isError: true
        };
      }
    } catch (error: any) {
      logger.error("Error setting access token:", { message: error?.message });
      return {
        content: [{
          type: "text" as const,
          text: `Error setting access token: ${error.message}`
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "get-auth-status",
  "Check the current authentication status and mode of the MCP Server and also returns the current permission scopes/roles of the Exchange Online access token for the current session.",
  {},
  async () => {
    try {
      const authMode = authManager?.getAuthMode() || "Not initialized";
      const isReady = authManager !== null;
      const tokenStatus = authManager ? await authManager.getTokenStatus() : { isExpired: false };

      let tenantId: string | undefined;
      try {
        if (authManager && !(tokenStatus as any).isExpired) {
          tenantId = getTenantIdFromToken(await authManager.getAccessToken());
        }
      } catch {
        // token not available yet
      }

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            authMode,
            isReady,
            tenantId: tenantId ?? "unknown",
            organization: exoOrganization ?? "not set (EXO_ORGANIZATION)",
            supportsTokenUpdates: authMode === AuthMode.ClientProvidedToken,
            tokenStatus: tokenStatus,
            timestamp: new Date().toISOString()
          }, null, 2)
        }],
      };
    } catch (error: any) {
      return {
        content: [{
          type: "text" as const,
          text: `Error checking auth status: ${error.message}`
        }],
        isError: true
      };
    }
  }
);

// Add tool for requesting additional Exchange permissions
server.tool(
  "add-exchange-permission",
  "Request additional delegated permission scopes for Exchange Online by performing a fresh interactive sign-in. This tool only works in interactive authentication mode and should be used if any cmdlet returns a permission denied error. Example scopes: ['Exchange.Manage'].",
  {
    scopes: z.array(z.string()).describe("Array of Exchange Online permission scopes to request (e.g., ['Exchange.Manage'])")
  },
  async ({ scopes }) => {
    try {
      // Check if we're in interactive mode
      if (!authManager || authManager.getAuthMode() !== AuthMode.Interactive) {
        const currentMode = authManager?.getAuthMode() || "Not initialized";
        const clientId = process.env.CLIENT_ID;
        let errorMessage = `Error: add-exchange-permission tool is only available in interactive authentication mode. Current mode: ${currentMode}.\n\n`;

        if (currentMode === AuthMode.ClientCredentials || currentMode === AuthMode.Certificate) {
          errorMessage += `📋 To grant Exchange Online access in ${currentMode} mode:\n`;
          errorMessage += `1. Open the Microsoft Entra admin center (https://entra.microsoft.com)\n`;
          errorMessage += `2. Navigate to Applications > App registrations\n`;
          errorMessage += `3. Find your application${clientId ? ` (Client ID: ${clientId})` : ''}\n`;
          errorMessage += `4. Go to API permissions > Add a permission > APIs my organization uses > Office 365 Exchange Online\n`;
          errorMessage += `5. Choose "Application permissions", add Exchange.ManageAsApp, then "Grant admin consent"\n`;
          errorMessage += `6. In Entra > Roles and administrators, assign the application's service principal an Exchange role (e.g. Exchange Administrator, or a narrower one such as Recipient Management)\n`;
          errorMessage += `7. Restart the MCP server`;
        } else if (currentMode === AuthMode.ClientProvidedToken) {
          errorMessage += `📋 To add permissions in Client Provided Token mode:\n`;
          errorMessage += `1. Obtain a new access token for https://outlook.office365.com that includes the required scopes:\n`;
          errorMessage += `   ${scopes.map(scope => `• ${scope}`).join('\n   ')}\n`;
          errorMessage += `2. Use the set-access-token tool to update the server with the new token`;
        } else {
          errorMessage += `To use interactive permission requests, set USE_INTERACTIVE=true in environment variables and restart the server.`;
        }

        return {
          content: [{ type: "text" as const, text: errorMessage }],
          isError: true
        };
      }

      // Validate scopes array
      if (!scopes || scopes.length === 0) {
        return {
          content: [{ type: "text" as const, text: "Error: At least one permission scope must be specified." }],
          isError: true
        };
      }

      // Validate scope format (basic validation)
      const invalidScopes = scopes.filter(scope => !scope.includes('.') || scope.trim() !== scope);
      if (invalidScopes.length > 0) {
        return {
          content: [{
            type: "text" as const,
            text: `Error: Invalid scope format detected: ${invalidScopes.join(', ')}. Scopes should be in format like 'Exchange.Manage'.`
          }],
          isError: true
        };
      }

      logger.info(`Requesting additional Exchange permissions: ${scopes.join(', ')}`);

      // Get current configuration with defaults for interactive auth
      const tenantId = process.env.TENANT_ID || TrinityDefaultTenantId;
      const clientId = process.env.CLIENT_ID || TrinityClientId;
      const redirectUri = process.env.REDIRECT_URI || TrinityDefaultRedirectUri;

      logger.info(`Using tenant ID: ${tenantId}, client ID: ${clientId} for interactive authentication`);

      const { InteractiveBrowserCredential, DeviceCodeCredential } = await import("@azure/identity");

      // Request token with the new scopes - this will trigger interactive authentication
      const requestedScopes = scopes.map(scope => `${ExchangeAudience}/${scope}`);
      logger.info(`Requesting fresh token with scopes: ${requestedScopes.join(' ')}`);

      // NOTE: stdout is the MCP protocol channel, so user prompts go to stderr
      console.error(`\n🔐 Requesting Additional Exchange Online Permissions:`);
      console.error(`Scopes: ${scopes.join(', ')}`);
      console.error(`You will be prompted to sign in to grant these permissions.\n`);

      let newCredential: InstanceType<typeof InteractiveBrowserCredential> | InstanceType<typeof DeviceCodeCredential>;
      let tokenResponse;

      try {
        // Try Interactive Browser first - create fresh instance each time
        newCredential = new InteractiveBrowserCredential({
          tenantId: tenantId,
          clientId: clientId,
          redirectUri: redirectUri,
        });
        tokenResponse = await newCredential.getToken(requestedScopes);
      } catch (error) {
        // Fallback to Device Code flow
        logger.info("Interactive browser failed, falling back to device code flow");
        newCredential = new DeviceCodeCredential({
          tenantId: tenantId,
          clientId: clientId,
          userPromptCallback: (info) => {
            console.error(`\n🔐 Additional Permissions Required:`);
            console.error(`Please visit: ${info.verificationUri}`);
            console.error(`And enter code: ${info.userCode}`);
            console.error(`Requested scopes: ${scopes.join(', ')}\n`);
            return Promise.resolve();
          },
        });
        tokenResponse = await newCredential.getToken(requestedScopes);
      }

      if (!tokenResponse) {
        return {
          content: [{
            type: "text" as const,
            text: "Error: Failed to acquire access token with the requested scopes. Please check your permissions and try again."
          }],
          isError: true
        };
      }

      // Only swap in the new credential once a token has actually been acquired
      const authConfig: AuthConfig = {
        mode: AuthMode.Interactive,
        tenantId,
        clientId,
        redirectUri
      };
      const newAuthManager = new AuthManager(authConfig);
      newAuthManager.setCredential(newCredential);
      authManager = newAuthManager;

      // Get the token status to show the new scopes
      const tokenStatus = await authManager.getTokenStatus();

      logger.info(`Successfully acquired fresh token with additional scopes: ${scopes.join(', ')}`);

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            message: "Successfully acquired additional Exchange Online permissions with fresh authentication",
            requestedScopes: scopes,
            tokenStatus: tokenStatus,
            note: "A fresh sign-in was performed to ensure the new permissions are properly granted",
            timestamp: new Date().toISOString()
          }, null, 2)
        }],
      };
    } catch (error: any) {
      logger.error("Error requesting additional permissions:", { message: error?.message });
      return {
        content: [{
          type: "text" as const,
          text: `Error requesting additional permissions: ${error.message}`
        }],
        isError: true
      };
    }
  }
);

// Start the server with stdio transport
async function main() {
  // Determine authentication mode based on environment variables
  const useCertificate = process.env.USE_CERTIFICATE === 'true';
  const useInteractive = process.env.USE_INTERACTIVE === 'true';
  const useClientToken = process.env.USE_CLIENT_TOKEN === 'true';
  const initialAccessToken = process.env.ACCESS_TOKEN;

  let authMode: AuthMode;

  // Ensure only one authentication mode is enabled at a time
  const enabledModes = [
    useClientToken,
    useInteractive,
    useCertificate
  ].filter(Boolean);

  if (enabledModes.length > 1) {
    throw new Error("Multiple authentication modes enabled. Please enable only one of USE_CLIENT_TOKEN, USE_INTERACTIVE, or USE_CERTIFICATE.");
  }

  if (useClientToken) {
    authMode = AuthMode.ClientProvidedToken;
    if (!initialAccessToken) {
      logger.info("Client token mode enabled but no initial token provided. Token must be set via set-access-token tool.");
    }
  } else if (useInteractive) {
    authMode = AuthMode.Interactive;
  } else if (useCertificate) {
    authMode = AuthMode.Certificate;
  } else {
    // Exchange Online app-only access is certificate based, so prefer it when the variables are present
    const hasCertificate = process.env.TENANT_ID && process.env.CLIENT_ID && process.env.CERTIFICATE_PATH;
    const hasClientCredentials = process.env.TENANT_ID && process.env.CLIENT_ID && process.env.CLIENT_SECRET;
    if (hasCertificate) {
      authMode = AuthMode.Certificate;
    } else if (hasClientCredentials) {
      authMode = AuthMode.ClientCredentials;
    } else {
      // Default to interactive mode for better user experience
      authMode = AuthMode.Interactive;
      logger.info("No authentication mode specified and no app credentials found. Defaulting to interactive mode.");
    }
  }

  logger.info(`Starting with authentication mode: ${authMode}`);

  // Get tenant ID and client ID with defaults only for interactive mode
  let tenantId: string | undefined;
  let clientId: string | undefined;

  if (authMode === AuthMode.Interactive) {
    // Interactive mode can use defaults
    tenantId = process.env.TENANT_ID || TrinityDefaultTenantId;
    clientId = process.env.CLIENT_ID || TrinityClientId;
    logger.info(`Interactive mode using tenant ID: ${tenantId}, client ID: ${clientId}`);
  } else {
    // All other modes require explicit values from environment variables
    tenantId = process.env.TENANT_ID;
    clientId = process.env.CLIENT_ID;
  }

  const clientSecret = process.env.CLIENT_SECRET;
  const certificatePath = process.env.CERTIFICATE_PATH;
  const certificatePassword = process.env.CERTIFICATE_PASSWORD; // optional

  // Validate required configuration
  if (authMode === AuthMode.ClientCredentials) {
    if (!tenantId || !clientId || !clientSecret) {
      throw new Error("Client credentials mode requires explicit TENANT_ID, CLIENT_ID, and CLIENT_SECRET environment variables");
    }
  } else if (authMode === AuthMode.Certificate) {
    if (!tenantId || !clientId || !certificatePath) {
      throw new Error("Certificate mode requires explicit TENANT_ID, CLIENT_ID, and CERTIFICATE_PATH environment variables");
    }
  }
  // Note: Client token mode can start without a token and receive it later

  const authConfig: AuthConfig = {
    mode: authMode,
    tenantId,
    clientId,
    clientSecret,
    accessToken: initialAccessToken,
    redirectUri: process.env.REDIRECT_URI,
    certificatePath,
    certificatePassword
  };

  authManager = new AuthManager(authConfig);

  // initialize() is safe in client token mode without a token (the credential test is skipped),
  // and it is required so that set-access-token has a credential to update later.
  await authManager.initialize();

  if (authMode === AuthMode.ClientProvidedToken && !initialAccessToken) {
    logger.info("Started in client token mode. Use set-access-token tool to provide authentication token.");
  } else {
    logger.info(`Authentication initialized successfully using ${authMode} mode`);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  logger.error("Fatal error in main()", error);
  process.exit(1);
});
