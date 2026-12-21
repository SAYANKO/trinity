// Shared constants for the Trinity MCP Server

export const TrinityClientId = "449ae3be-1c64-4e0f-b862-385a95e461b9";
export const TrinityDefaultTenantId = "common";
export const TrinityDefaultRedirectUri = "http://localhost:3000";

// Default Graph API version based on USE_GRAPH_BETA environment variable
export const getDefaultGraphApiVersion = (): "v1.0" | "beta" => {
  return process.env.USE_GRAPH_BETA !== 'false' ? "beta" : "v1.0";
};
