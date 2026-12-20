// Shared constants for the Trinity-ExchangeOnlineShell MCP Server

// Prefix that marks protocol lines written by the PowerShell host script on stdout.
// Anything else the module prints (banners, device-code prompts) is forwarded to stderr.
export const ProtocolMarker = "@@TRINITY@@";

// Cmdlet names must be Verb-Noun
export const CmdletNamePattern = /^[A-Za-z]+-[A-Za-z0-9]+$/;

// Timeouts
export const ConnectTimeoutMs = 300000;        // sign-in can involve a browser or device code
export const DefaultRequestTimeoutMs = 120000; // per cmdlet

// Safety caps
export const DefaultMaxItems = 1000;
export const MaxItemsCap = 10000;
export const MaxResponseChars = 200000;
export const MaxBulkCommands = 500;
