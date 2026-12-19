// Shared constants for the Trinity-ExchangeOnline MCP Server

// Public client ID used by the Exchange Online PowerShell module for interactive (delegated) sign-in.
// Used only as the default in interactive mode. For app-only access, use your own app registration.
export const TrinityClientId = "fb78d390-0c51-40cd-8e17-fdbfab77341b";
export const TrinityDefaultTenantId = "common";
export const TrinityDefaultRedirectUri = "http://localhost";

// Exchange Online token audience and admin REST endpoint (the endpoint the PowerShell module itself calls)
export const ExchangeAudience = "https://outlook.office365.com";
export const ExchangeScope = `${ExchangeAudience}/.default`;
export const ExchangeAdminBaseUrl = `${ExchangeAudience}/adminapi/beta`;

// Safety caps
export const MaxFetchAllItems = 10000;
export const MaxFetchAllPages = 100;
export const MaxResponseChars = 200000;
export const MaxBulkCommands = 500;
export const MaxRetryAttempts = 4;
