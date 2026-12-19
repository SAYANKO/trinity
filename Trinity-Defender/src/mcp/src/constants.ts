// Shared constants for the Trinity-Defender MCP Server
export const TrinityClientId = "a9bac4c3-af0d-4292-9453-9da89e390140";
export const TrinityDefaultTenantId = "common";
export const TrinityDefaultRedirectUri = "http://localhost:3000";

// Default Graph API version based on USE_GRAPH_BETA environment variable
export const getDefaultGraphApiVersion = () => {
  return process.env.USE_GRAPH_BETA !== 'false' ? "beta" : "v1.0";
};

// --- Defender API surfaces -------------------------------------------------

export type DefenderApiType = "graph" | "mde" | "m365d";

// Token audiences (the scope used is `${audience}/.default`)
export const ApiAudiences: Record<DefenderApiType, string> = {
  graph: "https://graph.microsoft.com",
  mde: "https://api.securitycenter.microsoft.com", // Microsoft Defender for Endpoint API
  m365d: "https://api.security.microsoft.com",     // Microsoft 365 Defender API
};

// Optional data-residency regions (DEFENDER_REGION), e.g. api-eu.securitycenter.microsoft.com
export const DefenderRegions = ["us", "eu", "uk", "au", "swa", "ina"] as const;

export function getApiBaseUrl(apiType: DefenderApiType, region?: string): string {
  switch (apiType) {
    case "graph":
      return "https://graph.microsoft.com";
    case "mde":
      return region ? `https://api-${region}.securitycenter.microsoft.com` : "https://api.securitycenter.microsoft.com";
    case "m365d":
      return region ? `https://api-${region}.security.microsoft.com` : "https://api.security.microsoft.com";
  }
}

// Safety caps so a single tool call cannot flood the model's context
export const MaxFetchAllItems = 10000;
export const MaxResponseChars = 200000;
