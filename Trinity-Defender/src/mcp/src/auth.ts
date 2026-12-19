import {
  ClientSecretCredential,
  ClientCertificateCredential,
  InteractiveBrowserCredential,
  DeviceCodeCredential,
} from "@azure/identity";
import type { TokenCredential, AccessToken } from "@azure/identity";
import jwt from "jsonwebtoken";
import { logger } from "./logger.js";
import { TrinityClientId, TrinityDefaultTenantId, TrinityDefaultRedirectUri, ApiAudiences } from "./constants.js";

// Constants
const ONE_HOUR_IN_MS = 60 * 60 * 1000; // One hour in milliseconds

// Helper function to parse JWT and extract scopes
function parseJwtScopes(token: string): string[] {
  try {
    // Decode JWT without verifying signature (we trust the token from Azure Identity)
    const decoded = jwt.decode(token);

    if (!decoded || typeof decoded !== 'object') {
      logger.info("Failed to decode JWT token");
      return [];
    }

    // Extract scopes from the 'scp' claim (space-separated string)
    const scopesString = (decoded as any).scp;
    if (typeof scopesString === 'string') {
      return scopesString.split(' ').filter(scope => scope.length > 0);
    }

    // Some tokens might have roles instead of scopes
    const roles = (decoded as any).roles;
    if (Array.isArray(roles)) {
      return roles;
    }

    logger.info("No scopes found in JWT token");
    return [];
  } catch (error) {
    logger.error("Error parsing JWT token for scopes", error);
    return [];
  }
}

// Extracts the audience (scheme + host) from a scope such as "https://api.securitycenter.microsoft.com/.default"
function audienceOf(scopes: string | string[]): string {
  const first = Array.isArray(scopes) ? scopes[0] : scopes;
  const match = /^(https:\/\/[^/\s]+)/i.exec(first ?? "");
  return (match ? match[1] : ApiAudiences.graph).toLowerCase();
}

// Simple authentication provider that works with Azure Identity TokenCredential (Microsoft Graph only)
export class TokenCredentialAuthProvider {
  private credential: TokenCredential;

  constructor(credential: TokenCredential) {
    this.credential = credential;
  }

  async getAccessToken(): Promise<string> {
    const token = await this.credential.getToken(`${ApiAudiences.graph}/.default`);
    if (!token) {
      throw new Error("Failed to acquire access token");
    }
    return token.token;
  }
}

interface StoredToken {
  accessToken: string;
  expiresOn: Date;
}

// Access tokens are audience-specific, so tokens provided by the client are stored per audience
// (graph, Defender for Endpoint, Microsoft 365 Defender).
export class ClientProvidedTokenCredential implements TokenCredential {
  private tokens = new Map<string, StoredToken>();

  constructor(accessToken?: string, expiresOn?: Date) {
    if (accessToken) {
      // The initial token (ACCESS_TOKEN) is treated as a Microsoft Graph token
      this.tokens.set(ApiAudiences.graph, {
        accessToken,
        expiresOn: expiresOn || new Date(Date.now() + ONE_HOUR_IN_MS), // Default 1 hour
      });
    }
  }

  async getToken(scopes: string | string[]): Promise<AccessToken | null> {
    const audience = audienceOf(scopes);
    const stored = this.tokens.get(audience);

    if (!stored || stored.expiresOn <= new Date()) {
      logger.error(`Access token for ${audience} is not available or has expired`);
      return null;
    }

    return {
      token: stored.accessToken,
      expiresOnTimestamp: stored.expiresOn.getTime()
    };
  }

  updateToken(accessToken: string, expiresOn?: Date, audience: string = ApiAudiences.graph): void {
    this.tokens.set(audience.toLowerCase(), {
      accessToken,
      expiresOn: expiresOn || new Date(Date.now() + ONE_HOUR_IN_MS),
    });
    logger.info(`Access token updated successfully for ${audience}`);
  }

  isExpired(audience: string = ApiAudiences.graph): boolean {
    const stored = this.tokens.get(audience.toLowerCase());
    return !stored || stored.expiresOn <= new Date();
  }

  getExpirationTime(audience: string = ApiAudiences.graph): Date {
    return this.tokens.get(audience.toLowerCase())?.expiresOn || new Date(0);
  }

  // Getter for access token (for internal use by AuthManager)
  getAccessToken(audience: string = ApiAudiences.graph): string | undefined {
    return this.tokens.get(audience.toLowerCase())?.accessToken;
  }
}

export enum AuthMode {
  ClientCredentials = "client_credentials",
  ClientProvidedToken = "client_provided_token",
  Interactive = "interactive",
  Certificate = "certificate"
}

export interface AuthConfig {
  mode: AuthMode;
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  expiresOn?: Date;
  redirectUri?: string;
  certificatePath?: string;
  certificatePassword?: string;
}

export interface TokenStatus {
  isExpired: boolean;
  expiresOn?: Date;
  scopes?: string[];
}

export class AuthManager {
  private credential: TokenCredential | null = null;
  private config: AuthConfig;

  constructor(config: AuthConfig) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    switch (this.config.mode) {
      case AuthMode.ClientCredentials:
        if (!this.config.tenantId || !this.config.clientId || !this.config.clientSecret) {
          throw new Error("Client credentials mode requires tenantId, clientId, and clientSecret");
        }
        logger.info("Initializing Client Credentials authentication");
        this.credential = new ClientSecretCredential(
          this.config.tenantId,
          this.config.clientId,
          this.config.clientSecret
        );
        break;

      case AuthMode.ClientProvidedToken:
        logger.info("Initializing Client Provided Token authentication");
        this.credential = new ClientProvidedTokenCredential(
          this.config.accessToken,
          this.config.expiresOn
        );
        break;

      case AuthMode.Certificate:
        if (!this.config.tenantId || !this.config.clientId || !this.config.certificatePath) {
          throw new Error("Certificate mode requires tenantId, clientId, and certificatePath");
        }
        logger.info("Initializing Certificate authentication");
        this.credential = new ClientCertificateCredential(
          this.config.tenantId,
          this.config.clientId,
          {
            certificatePath: this.config.certificatePath,
            certificatePassword: this.config.certificatePassword
          }
        );
        break;

      case AuthMode.Interactive: {
        // Use defaults if not provided
        const tenantId = this.config.tenantId || TrinityDefaultTenantId;
        const clientId = this.config.clientId || TrinityClientId;

        logger.info(`Initializing Interactive authentication with tenant ID: ${tenantId}, client ID: ${clientId}`);

        try {
          // Try Interactive Browser first
          this.credential = new InteractiveBrowserCredential({
            tenantId: tenantId,
            clientId: clientId,
            redirectUri: this.config.redirectUri || TrinityDefaultRedirectUri,
          });
        } catch (error) {
          // Fallback to Device Code flow
          logger.info("Interactive browser failed, falling back to device code flow");
          this.credential = new DeviceCodeCredential({
            tenantId: tenantId,
            clientId: clientId,
            userPromptCallback: (info) => {
              // NOTE: stdout is the MCP protocol channel, so prompts go to stderr
              console.error(`\n🔐 Authentication Required:`);
              console.error(`Please visit: ${info.verificationUri}`);
              console.error(`And enter code: ${info.userCode}\n`);
              return Promise.resolve();
            },
          });
        }
        break;
      }

      default:
        throw new Error(`Unsupported authentication mode: ${this.config.mode}`);
    }

    // Test the credential
    await this.testCredential();
  }

  // Replace the credential directly (used after an interactive permission upgrade)
  setCredential(credential: TokenCredential): void {
    this.credential = credential;
  }

  updateAccessToken(accessToken: string, expiresOn?: Date, audience: string = ApiAudiences.graph): void {
    if (this.config.mode === AuthMode.ClientProvidedToken && this.credential instanceof ClientProvidedTokenCredential) {
      this.credential.updateToken(accessToken, expiresOn, audience);
    } else {
      throw new Error("Token update only supported in client provided token mode");
    }
  }

  private async testCredential(): Promise<void> {
    if (!this.credential) {
      throw new Error("Credential not initialized");
    }

    // Skip testing if ClientProvidedToken mode has no initial token
    if (this.config.mode === AuthMode.ClientProvidedToken && !this.config.accessToken) {
      logger.info("Skipping initial credential test as no token was provided at startup.");
      return;
    }

    try {
      const token = await this.credential.getToken(`${ApiAudiences.graph}/.default`);
      if (!token) {
        throw new Error("Failed to acquire token");
      }
      logger.info("Authentication successful");
    } catch (error) {
      logger.error("Authentication test failed", error);
      throw error;
    }
  }

  getGraphAuthProvider(): TokenCredentialAuthProvider {
    if (!this.credential) {
      throw new Error("Authentication not initialized");
    }
    return new TokenCredentialAuthProvider(this.credential);
  }

  getAzureCredential(): TokenCredential {
    if (!this.credential) {
      throw new Error("Authentication not initialized");
    }
    return this.credential;
  }

  // Acquire a token for a specific API audience, e.g. "https://api.securitycenter.microsoft.com"
  async getAccessTokenFor(audience: string): Promise<string> {
    const credential = this.getAzureCredential();
    const token = await credential.getToken(`${audience}/.default`);
    if (!token || !token.token) {
      throw new Error(`Failed to acquire access token for ${audience}`);
    }
    return token.token;
  }

  getAuthMode(): AuthMode {
    return this.config.mode;
  }

  isClientCredentials(): boolean {
    return this.config.mode === AuthMode.ClientCredentials;
  }

  isClientProvidedToken(): boolean {
    return this.config.mode === AuthMode.ClientProvidedToken;
  }

  isInteractive(): boolean {
    return this.config.mode === AuthMode.Interactive;
  }

  async getTokenStatus(audience: string = ApiAudiences.graph): Promise<TokenStatus> {
    if (this.credential instanceof ClientProvidedTokenCredential) {
      const tokenStatus: TokenStatus = {
        isExpired: this.credential.isExpired(audience),
        expiresOn: this.credential.getExpirationTime(audience)
      };

      // If we have a valid token, parse it to extract scopes
      if (!tokenStatus.isExpired) {
        const accessToken = this.credential.getAccessToken(audience);
        if (accessToken) {
          try {
            const scopes = parseJwtScopes(accessToken);
            return {
              ...tokenStatus,
              scopes: scopes
            };
          } catch (error) {
            logger.error("Error parsing token scopes in getTokenStatus", error);
            return tokenStatus;
          }
        }
      }

      return tokenStatus;
    } else if (this.credential) {
      // For other credential types, try to get a fresh token and parse it
      try {
        const accessToken = await this.credential.getToken(`${audience}/.default`);
        if (accessToken && accessToken.token) {
          const scopes = parseJwtScopes(accessToken.token);
          return {
            isExpired: false,
            expiresOn: new Date(accessToken.expiresOnTimestamp),
            scopes: scopes
          };
        }
      } catch (error: any) {
        logger.error("Error getting token for scope parsing", { message: error?.message });
      }
    }

    return { isExpired: false };
  }
}
