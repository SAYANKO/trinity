#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Client, PageIterator } from "@microsoft/microsoft-graph-client";
import fetch from 'isomorphic-fetch'; // Required polyfill for Graph client
import { logger } from "./logger.js";
import { AuthManager, AuthMode, AuthConfig } from "./auth.js";
import {
  TrinityClientId,
  TrinityDefaultTenantId,
  TrinityDefaultRedirectUri,
  getDefaultGraphApiVersion,
  ApiAudiences,
  DefenderApiType,
  DefenderRegions,
  MaxFetchAllItems,
  MaxResponseChars,
  getApiBaseUrl,
} from "./constants.js";

// Set up global fetch for the Microsoft Graph client
global.fetch = fetch;

// Create server instance
const server = new McpServer({
  name: "Trinity-Defender",
  version: "0.1.0",
});

logger.info("Starting Trinity-Defender MCP Server (v0.1.0)");

// Initialize authentication and clients
let authManager: AuthManager | null = null;
let graphClient: Client | null = null;

// Check USE_GRAPH_BETA environment variable
const useGraphBeta = process.env.USE_GRAPH_BETA !== 'false'; // Default to true unless explicitly set to 'false'
const defaultGraphApiVersion = getDefaultGraphApiVersion();
logger.info(`Graph API default version: ${defaultGraphApiVersion} (USE_GRAPH_BETA=${process.env.USE_GRAPH_BETA || 'undefined'})`);

// Optional data-residency region for the Defender APIs (e.g. "eu", "us"). Validated in main().
let defenderRegion: string | undefined;

// Optional: restrict Microsoft Graph to specific path prefixes (e.g. "/security,/identityProtection").
// Not set by default, so access is limited only by the permissions granted to the service principal.
const graphPathPrefixes = (process.env.DEFENDER_GRAPH_PATH_PREFIXES ?? "")
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);

/**
 * Validates an API path to prevent SSRF attacks and path escapes.
 *
 * Security checks:
 * - Rejects paths with host-escape characters (@, //)
 * - Prevents absolute URL injection
 * - Rejects ?, # (query strings must go through queryParams) and path traversal
 * - Ensures the resolved host never changes
 * - Ensures the resolved path stays under /api for Defender APIs (and under DEFENDER_GRAPH_PATH_PREFIXES for Graph, if set)
 *
 * @returns the normalized path that will actually be requested
 */
function validateApiPath(apiType: DefenderApiType, path: string, baseUrl: string): string {
  if (!path) {
    throw new Error("Path cannot be empty");
  }

  const forbiddenPatterns = [
    { pattern: /^https?:\/\//i, reason: "is an absolute URL" },
    { pattern: /@/, reason: "contains @ (host-escape character)" },
    { pattern: /\/{2,}/, reason: "contains double slashes (protocol-relative URL)" },
    { pattern: /\\/, reason: "contains backslashes" },
    { pattern: /[?#]/, reason: "contains ? or # (pass query parameters via queryParams)" },
    { pattern: /(^|\/)\.\.(\/|$)|%2e|%5c/i, reason: "contains path traversal or encoded dot/backslash" },
  ];

  for (const { pattern, reason } of forbiddenPatterns) {
    if (pattern.test(path)) {
      logger.error(`Invalid ${apiType} path rejected: ${reason}. Path: ${path}`);
      throw new Error(`Invalid path: ${reason}. Path must be a relative path starting with '/'.`);
    }
  }

  if (!path.startsWith("/")) {
    logger.error(`Invalid ${apiType} path rejected: does not start with '/'. Path: ${path}`);
    throw new Error("Invalid path: must start with '/'. Paths must be relative, not absolute URLs.");
  }

  let resolvedPath: string;
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(path, base);
    if (resolved.hostname !== base.hostname) {
      logger.error(`Invalid ${apiType} path rejected: would resolve to ${resolved.hostname}. Path: ${path}`);
      throw new Error(`Invalid path: would resolve to different host (${resolved.hostname}). Path must target ${base.hostname}.`);
    }
    resolvedPath = resolved.pathname;
  } catch (e: any) {
    if (typeof e?.message === "string" && e.message.includes("would resolve to different host")) {
      throw e;
    }
    logger.error(`Invalid ${apiType} path rejected: cannot parse as URL. Path: ${path}`);
    throw new Error("Invalid path: cannot be parsed as a valid URL component.");
  }

  // Defender for Endpoint and Microsoft 365 Defender APIs all live under /api
  const allowedPrefixes = apiType === "graph" ? graphPathPrefixes : ["/api"];
  if (allowedPrefixes.length === 0) {
    return resolvedPath; // No Graph prefix restriction configured
  }
  const lowerPath = resolvedPath.toLowerCase();
  const allowed = allowedPrefixes.some((p) => {
    const prefix = p.toLowerCase().replace(/\/+$/, "");
    return lowerPath === prefix || lowerPath.startsWith(prefix + "/");
  });
  if (!allowed) {
    logger.error(`Invalid ${apiType} path rejected: outside allowed prefixes (${allowedPrefixes.join(", ")}). Path: ${path}`);
    throw new Error(`Path '${path}' is outside the allowed prefixes for ${apiType}: ${allowedPrefixes.join(", ")}`);
  }

  return resolvedPath;
}

/**
 * Safely constructs a Defender API URL using the URL standard library.
 * Hostname is fixed by baseUrl; query parameters are URL-encoded by searchParams.
 */
function buildApiUrl(baseUrl: string, path: string, queryParams?: Record<string, string>): string {
  const urlObj = new URL(baseUrl);
  urlObj.pathname = path;
  if (queryParams) {
    for (const [key, value] of Object.entries(queryParams)) {
      urlObj.searchParams.append(key, String(value));
    }
  }
  return urlObj.toString();
}

/** Ensures a server-provided nextLink stays on the expected host before the bearer token is sent to it. */
function assertSameHost(link: string, baseUrl: string): string {
  const expected = new URL(baseUrl).hostname;
  const parsed = new URL(link);
  if (parsed.protocol !== "https:" || parsed.hostname !== expected) {
    throw new Error(`Refusing to follow nextLink to unexpected host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

async function callDefenderRest(url: string, method: string, token: string, body?: Record<string, any>): Promise<any> {
  const requestOptions: any = {
    method: method.toUpperCase(),
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
  };
  if (["POST", "PUT", "PATCH"].includes(requestOptions.method)) {
    requestOptions.body = JSON.stringify(body ?? {});
  }

  const response = await fetch(url, requestOptions);
  const text = await response.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    logger.error(`Failed to parse JSON response from: ${url}`, text);
    data = { rawResponse: text };
  }

  if (!response.ok) {
    logger.error(`API error for ${requestOptions.method} ${url}:`, data);
    const err: any = new Error(`API error (${response.status}) for ${requestOptions.method} ${url}: ${JSON.stringify(data)}`);
    err.statusCode = response.status;
    err.body = data;
    throw err;
  }
  if (response.status === 204 || (data && Object.keys(data).length === 0)) {
    return { status: `Success (${response.status} ${response.statusText || "No Content"})` };
  }
  return data;
}

server.tool(
  "Trinity-Defender",
  "A versatile tool to interact with Microsoft Defender APIs: Microsoft Graph Security (alerts_v2, incidents, advanced hunting via /security/runHuntingQuery), Microsoft Defender for Endpoint (apiType 'mde', paths start with /api, e.g. /api/machines) and Microsoft 365 Defender (apiType 'm365d', paths start with /api, e.g. /api/incidents, /api/advancedhunting/run). Access is limited only by the permissions granted to the service principal. IMPORTANT: For Graph API GET requests using advanced query parameters ($filter, $count, $search, $orderby), you are ADVISED to set 'consistencyLevel: \"eventual\"'.",
  {
    apiType: z.enum(["graph", "mde", "m365d"]).describe("Which API to query. 'graph' = Microsoft Graph (security data), 'mde' = Microsoft Defender for Endpoint API, 'm365d' = Microsoft 365 Defender API."),
    path: z.string().describe("The API URL path to call (e.g. '/security/alerts_v2' for graph, '/api/machines' for mde, '/api/incidents' for m365d)"),
    method: z.enum(["get", "post", "put", "patch", "delete"]).describe("HTTP method to use"),
    queryParams: z.record(z.string(), z.string()).optional().describe("Query parameters for the request"),
    body: z.record(z.string(), z.any()).optional().describe("The request body (for POST, PUT, PATCH). For advanced hunting use { \"Query\": \"<KQL>\" } on mde/m365d or { \"query\": \"<KQL>\" } on graph."),
    graphApiVersion: z.enum(["v1.0", "beta"]).optional().default(defaultGraphApiVersion as "v1.0" | "beta").describe(`Microsoft Graph API version to use (default: ${defaultGraphApiVersion}). Only used when apiType is 'graph'.`),
    fetchAll: z.boolean().optional().default(false).describe("Set to true to automatically fetch all pages for list results (e.g., alerts, machines). Default is false."),
    consistencyLevel: z.string().optional().describe("Graph API ConsistencyLevel header. ADVISED to be set to 'eventual' for Graph GET requests using advanced query parameters ($filter, $count, $search, $orderby)."),
  },
  async ({ apiType, path, method, queryParams, body, graphApiVersion, fetchAll, consistencyLevel }) => {
    // Override graphApiVersion if USE_GRAPH_BETA is explicitly set to false
    const effectiveGraphApiVersion = !useGraphBeta ? "v1.0" : graphApiVersion;
    logger.info(`Executing Trinity-Defender tool with params: apiType=${apiType}, path=${path}, method=${method}, graphApiVersion=${effectiveGraphApiVersion}, fetchAll=${fetchAll}, consistencyLevel=${consistencyLevel}`);
    // Audit trail of everything the model sends (never includes tokens)
    logger.info("AUDIT tool call", { apiType, method, path, queryParams, body });

    let determinedUrl: string | undefined;
    try {
      let responseData: any;
      const baseUrl = getApiBaseUrl(apiType, defenderRegion);
      determinedUrl = apiType === 'graph' ? `${baseUrl}/${effectiveGraphApiVersion}` : baseUrl; // For error reporting

      // SECURITY: validate the path before anything is sent
      validateApiPath(apiType, path, baseUrl);

      // --- Microsoft Graph Logic ---
      if (apiType === 'graph') {
        if (!graphClient) {
          throw new Error("Graph client not initialized");
        }

        // Construct the request using the Graph SDK client
        let request = graphClient.api(path).version(effectiveGraphApiVersion);

        // Add query parameters if provided and not empty
        if (queryParams && Object.keys(queryParams).length > 0) {
          request = request.query(queryParams);
        }

        // Add ConsistencyLevel header if provided
        if (consistencyLevel) {
          request = request.header('ConsistencyLevel', consistencyLevel);
          logger.info(`Added ConsistencyLevel header: ${consistencyLevel}`);
        }

        // Handle different methods
        switch (method.toLowerCase()) {
          case 'get':
            if (fetchAll) {
              logger.info(`Fetching all pages for Graph path: ${path}`);
              // Fetch the first page to get context and initial data
              const firstPageResponse = await request.get();
              const odataContext = firstPageResponse['@odata.context']; // Capture context from first page
              let allItems: any[] = firstPageResponse.value || []; // Initialize with first page's items

              // Callback function to process subsequent pages
              const callback = (item: any) => {
                allItems.push(item);
                return allItems.length < MaxFetchAllItems; // Stop once the safety cap is reached
              };

              // Create a PageIterator starting from the first response
              const pageIterator = new PageIterator(graphClient, firstPageResponse, callback);

              // Iterate over all remaining pages
              await pageIterator.iterate();

              responseData = {
                '@odata.context': odataContext,
                value: allItems
              };
              logger.info(`Finished fetching all Graph pages. Total items: ${allItems.length}`);
            } else {
              logger.info(`Fetching single page for Graph path: ${path}`);
              responseData = await request.get();
            }
            break;
          case 'post':
            responseData = await request.post(body ?? {});
            break;
          case 'put':
            responseData = await request.put(body ?? {});
            break;
          case 'patch':
            responseData = await request.patch(body ?? {});
            break;
          case 'delete':
            responseData = await request.delete(); // Delete often returns no body or 204
            if (responseData === undefined || responseData === null) {
              responseData = { status: "Success (No Content)" };
            }
            break;
          default:
            throw new Error(`Unsupported method: ${method}`);
        }
      }
      // --- Defender for Endpoint / Microsoft 365 Defender Logic (safe URL construction) ---
      else { // apiType === 'mde' | 'm365d'
        if (!authManager) {
          throw new Error("Auth manager not initialized");
        }

        const audience = ApiAudiences[apiType];
        const url = buildApiUrl(baseUrl, path, queryParams);

        if (fetchAll && method === 'get') {
          logger.info(`Fetching all pages for ${apiType} starting from: ${url}`);
          let allValues: any[] = [];
          let currentUrl: string | null = url;
          let truncated = false;

          while (currentUrl) {
            // Re-acquire token for each page (tokens might expire)
            const token = await authManager.getAccessTokenFor(audience);
            logger.info(`Fetching ${apiType} page: ${currentUrl}`);
            const pageData: any = await callDefenderRest(currentUrl, 'GET', token);

            if (pageData.value && Array.isArray(pageData.value)) {
              allValues = allValues.concat(pageData.value);
            } else if (currentUrl === url && !pageData['@odata.nextLink']) {
              allValues.push(pageData);
            } else if (currentUrl !== url) {
              logger.info(`[Warning] ${apiType} response from ${currentUrl} did not contain a 'value' array.`);
            }

            if (allValues.length >= MaxFetchAllItems) {
              truncated = allValues.length > MaxFetchAllItems || !!pageData['@odata.nextLink'];
              allValues = allValues.slice(0, MaxFetchAllItems);
              break;
            }

            // SECURITY: never send the bearer token to a host other than the expected one
            currentUrl = pageData['@odata.nextLink'] ? assertSameHost(pageData['@odata.nextLink'], baseUrl) : null;
          }

          responseData = truncated
            ? { value: allValues, note: `Results truncated at ${MaxFetchAllItems} items. Narrow the query with $filter/$top.` }
            : { value: allValues };
          logger.info(`Finished fetching all ${apiType} pages. Total items: ${allValues.length}`);
        } else {
          logger.info(`Fetching single request for ${apiType}: ${url}`);
          const token = await authManager.getAccessTokenFor(audience);
          responseData = await callDefenderRest(url, method, token, body);
        }
      }

      // --- Format and Return Result ---
      let resultText = `Result for ${apiType} API (${apiType === 'graph' ? effectiveGraphApiVersion : 'v1'}) - ${method} ${path}:\n\n`;
      let json = JSON.stringify(responseData, null, 2);
      if (json && json.length > MaxResponseChars) {
        json = json.slice(0, MaxResponseChars) +
          `\n\n[Output truncated at ${MaxResponseChars} characters. Use $top, $select, $filter or a tighter KQL query to reduce the result size.]`;
      }
      resultText += json;

      // Add pagination note if applicable (only for single page GET)
      if (!fetchAll && method === 'get') {
        if (responseData && responseData['@odata.nextLink']) {
          resultText += `\n\nNote: More results are available. To retrieve all pages, add the parameter 'fetchAll: true' to your request.`;
        }
      }

      return {
        content: [{ type: "text" as const, text: resultText }],
      };
    } catch (error: any) {
      logger.error(`Error in Trinity-Defender tool (apiType: ${apiType}, path: ${path}, method: ${method}):`, { message: error?.message, statusCode: error?.statusCode, body: error?.body });

      if (!determinedUrl) {
        determinedUrl = apiType === 'graph' ? `https://graph.microsoft.com/${effectiveGraphApiVersion}` : getApiBaseUrl(apiType, defenderRegion);
      }

      // Include error body if available from Graph SDK error or REST error
      const errorBody = error?.body ? (typeof error.body === 'string' ? error.body : JSON.stringify(error.body)) : 'N/A';

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
            statusCode: error?.statusCode || 'N/A',
            errorBody: errorBody,
            attemptedBaseUrl: determinedUrl
          }),
        }],
        isError: true
      };
    }
  }
);

// Add token management tools
server.tool(
  "set-access-token",
  "Set or update the access token for a Defender API audience. Use this when the MCP Client has obtained a fresh token through interactive authentication. Tokens are audience-specific: a Graph token cannot be used for Defender for Endpoint or Microsoft 365 Defender, so call this once per apiType you need.",
  {
    accessToken: z.string().describe("The access token obtained from the API's authentication"),
    expiresOn: z.string().optional().describe("Token expiration time in ISO format (optional, defaults to 1 hour from now)"),
    apiType: z.enum(["graph", "mde", "m365d"]).optional().default("graph").describe("Which API this token is for: 'graph' (https://graph.microsoft.com), 'mde' (https://api.securitycenter.microsoft.com) or 'm365d' (https://api.security.microsoft.com)."),
  },
  async ({ accessToken, expiresOn, apiType }) => {
    try {
      const expirationDate = expiresOn ? new Date(expiresOn) : undefined;
      if (authManager?.getAuthMode() === AuthMode.ClientProvidedToken) {
        authManager.updateAccessToken(accessToken, expirationDate, ApiAudiences[apiType]);

        // Reinitialize the Graph client with the new token
        const authProvider = authManager.getGraphAuthProvider();
        graphClient = Client.initWithMiddleware({
          authProvider: authProvider,
        });

        return {
          content: [{
            type: "text" as const,
            text: `Access token for '${apiType}' updated successfully. You can now make ${apiType} requests on behalf of the authenticated user.`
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
  "Check the current authentication status and mode of the MCP Server and also returns the current permission scopes/roles of the access token for the chosen API (graph, mde or m365d) for the current session. In interactive mode, checking mde or m365d may prompt a sign-in if no token has been acquired for that API yet.",
  {
    apiType: z.enum(["graph", "mde", "m365d"]).optional().default("graph").describe("Which API's token to inspect."),
  },
  async ({ apiType }) => {
    try {
      const authMode = authManager?.getAuthMode() || "Not initialized";
      const isReady = authManager !== null;
      const tokenStatus = authManager ? await authManager.getTokenStatus(ApiAudiences[apiType]) : { isExpired: false };

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            authMode,
            isReady,
            apiType,
            region: defenderRegion ?? "global",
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

// Add tool for requesting additional Defender / Graph permissions
server.tool(
  "add-defender-permission",
  "Request additional delegated permission scopes for a Defender API by performing a fresh interactive sign-in. This tool only works in interactive authentication mode and should be used if any API call returns a permission denied error. Examples: apiType 'graph' with ['SecurityAlert.Read.All', 'SecurityIncident.Read.All', 'ThreatHunting.Read.All']; apiType 'mde' with ['Machine.Read.All', 'Alert.Read.All', 'AdvancedQuery.Read.All'].",
  {
    apiType: z.enum(["graph", "mde", "m365d"]).optional().default("graph").describe("Which API the scopes belong to."),
    scopes: z.array(z.string()).describe("Array of permission scopes to request (e.g., ['SecurityAlert.Read.All', 'ThreatHunting.Read.All'])")
  },
  async ({ apiType, scopes }) => {
    try {
      // Check if we're in interactive mode
      if (!authManager || authManager.getAuthMode() !== AuthMode.Interactive) {
        const currentMode = authManager?.getAuthMode() || "Not initialized";
        const clientId = process.env.CLIENT_ID;
        const resourceName = apiType === 'graph' ? "Microsoft Graph" : apiType === 'mde' ? "APIs my organization uses > WindowsDefenderATP" : "APIs my organization uses > Microsoft Threat Protection";
        let errorMessage = `Error: add-defender-permission tool is only available in interactive authentication mode. Current mode: ${currentMode}.\n\n`;

        if (currentMode === AuthMode.ClientCredentials || currentMode === AuthMode.Certificate) {
          errorMessage += `📋 To add permissions in ${currentMode} mode:\n`;
          errorMessage += `1. Open the Microsoft Entra admin center (https://entra.microsoft.com)\n`;
          errorMessage += `2. Navigate to Applications > App registrations\n`;
          errorMessage += `3. Find your application${clientId ? ` (Client ID: ${clientId})` : ''}\n`;
          errorMessage += `4. Go to API permissions\n`;
          errorMessage += `5. Click "Add a permission" and select ${resourceName}\n`;
          errorMessage += `6. Choose "Application permissions" and add the required scopes:\n`;
          errorMessage += `   ${scopes.map(scope => `• ${scope}`).join('\n   ')}\n`;
          errorMessage += `7. Click "Grant admin consent" to approve the permissions\n`;
          errorMessage += `8. Restart the MCP server to use the new permissions`;
        } else if (currentMode === AuthMode.ClientProvidedToken) {
          errorMessage += `📋 To add permissions in Client Provided Token mode:\n`;
          errorMessage += `1. Obtain a new access token for '${apiType}' that includes the required scopes:\n`;
          errorMessage += `   ${scopes.map(scope => `• ${scope}`).join('\n   ')}\n`;
          errorMessage += `2. When obtaining the token, ensure these scopes are included in the consent prompt\n`;
          errorMessage += `3. Use the set-access-token tool (apiType: ${apiType}) to update the server with the new token\n`;
          errorMessage += `4. The new token will include the additional permissions`;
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
            text: `Error: Invalid scope format detected: ${invalidScopes.join(', ')}. Scopes should be in format like 'SecurityAlert.Read.All' or 'Machine.Read.All'.`
          }],
          isError: true
        };
      }

      logger.info(`Requesting additional ${apiType} permissions: ${scopes.join(', ')}`);

      // Get current configuration with defaults for interactive auth
      const tenantId = process.env.TENANT_ID || TrinityDefaultTenantId;
      const clientId = process.env.CLIENT_ID || TrinityClientId;
      const redirectUri = process.env.REDIRECT_URI || TrinityDefaultRedirectUri;

      logger.info(`Using tenant ID: ${tenantId}, client ID: ${clientId} for interactive authentication`);

      const { InteractiveBrowserCredential, DeviceCodeCredential } = await import("@azure/identity");

      // Request token with the new scopes - this will trigger interactive authentication
      const requestedScopes = scopes.map(scope => `${ApiAudiences[apiType]}/${scope}`);
      logger.info(`Requesting fresh token with scopes: ${requestedScopes.join(' ')}`);

      // NOTE: stdout is the MCP protocol channel, so user prompts go to stderr
      console.error(`\n🔐 Requesting Additional ${apiType} Permissions:`);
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

      const authProvider = authManager.getGraphAuthProvider();
      graphClient = Client.initWithMiddleware({
        authProvider: authProvider,
      });

      // Get the token status to show the new scopes
      const tokenStatus = await authManager.getTokenStatus(ApiAudiences[apiType]);

      logger.info(`Successfully acquired fresh ${apiType} token with additional scopes: ${scopes.join(', ')}`);

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            message: `Successfully acquired additional ${apiType} permissions with fresh authentication`,
            apiType,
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
  // Validate optional region
  const regionEnv = process.env.DEFENDER_REGION?.trim().toLowerCase();
  if (regionEnv) {
    if (!(DefenderRegions as readonly string[]).includes(regionEnv)) {
      throw new Error(`Invalid DEFENDER_REGION '${regionEnv}'. Allowed values: ${DefenderRegions.join(", ")}`);
    }
    defenderRegion = regionEnv;
  }
  logger.info(`Defender API region: ${defenderRegion ?? "global"}; Graph path prefixes: ${graphPathPrefixes.length ? graphPathPrefixes.join(", ") : "unrestricted"}`);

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
    // Check if we have client credentials environment variables
    const hasClientCredentials = process.env.TENANT_ID && process.env.CLIENT_ID && process.env.CLIENT_SECRET;
    if (hasClientCredentials) {
      authMode = AuthMode.ClientCredentials;
    } else {
      // Default to interactive mode for better user experience
      authMode = AuthMode.Interactive;
      logger.info("No authentication mode specified and no client credentials found. Defaulting to interactive mode.");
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

  // Initialize Graph Client
  const authProvider = authManager.getGraphAuthProvider();
  graphClient = Client.initWithMiddleware({
    authProvider: authProvider,
  });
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
