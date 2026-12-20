#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { logger } from "./logger.js";
import { ShellSession, ShellService, ShellConfig, loadShellConfig, probePowerShell } from "./shell.js";
import {
  CmdletNamePattern,
  DefaultMaxItems,
  MaxItemsCap,
  MaxResponseChars,
  MaxBulkCommands,
} from "./constants.js";

// Create server instance
const server = new McpServer({
  name: "Trinity-ExchangeOnlineShell",
  version: "0.1.0",
});

logger.info("Starting Trinity-ExchangeOnlineShell MCP Server (v0.1.0)");

let config: ShellConfig | null = null;
const sessions: Partial<Record<ShellService, ShellSession>> = {};

function getSession(service: ShellService): ShellSession {
  if (!config) {
    throw new Error("Server is not configured");
  }
  let session = sessions[service];
  if (!session) {
    session = new ShellSession(service, config);
    sessions[service] = session;
  }
  return session;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Remove secrets from anything written to the audit log
function redact(value: any): any {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = /pass(word)?|secret|token|credential|securestring/i.test(key) ? "[REDACTED]" : redact(v);
    }
    return out;
  }
  return value;
}

function validateCmdletName(cmdletName: string): void {
  if (!CmdletNamePattern.test(cmdletName)) {
    throw new Error(`Invalid cmdlet name '${cmdletName}'. Expected the form Verb-Noun, e.g. Get-Mailbox.`);
  }
  if (/^(Connect|Disconnect)-/i.test(cmdletName)) {
    throw new Error("Connect-/Disconnect- cmdlets are managed by the server. Use the shell-disconnect tool to end a session.");
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function limitOutput(json: string): string {
  if (json.length > MaxResponseChars) {
    return json.slice(0, MaxResponseChars) +
      `\n\n[Output truncated at ${MaxResponseChars} characters. Use 'select' to return fewer properties, 'maxItems', or a tighter filter.]`;
  }
  return json;
}

const serviceSchema = z.enum(["exchange", "compliance"]).optional().default("exchange")
  .describe("'exchange' = Exchange Online cmdlets (Connect-ExchangeOnline). 'compliance' = Security & Compliance / Purview cmdlets such as Get-Label, New-Label, Get-LabelPolicy, Set-LabelPolicy, DLP and retention (Connect-IPPSSession).");

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

server.tool(
  "Trinity-ExchangeOnlineShell",
  "Run an Exchange Online or Security & Compliance (Purview) PowerShell cmdlet using the real ExchangeOnlineManagement module installed on this machine (PowerShell 7). Use this when Trinity-ExchangeOnline cannot run a cmdlet, for example sensitivity labels (Get-Label, New-Label, Set-Label, Get-LabelPolicy, Set-LabelPolicy) with service 'compliance'. It is slower than Trinity-ExchangeOnline because it drives a PowerShell session. Pass parameters as a JSON object using the cmdlet's parameter names WITHOUT the leading dash; switch parameters are booleans (e.g. { \"Shared\": true }); lists are arrays; a SecureString is written as { \"__secureString\": \"text\" }. Only cmdlets of the connected Exchange/Compliance session can run, not general PowerShell. Access is limited only by the permissions and roles of the signed-in identity or service principal. Destructive cmdlets run immediately; there is no interactive confirmation.",
  {
    service: serviceSchema,
    cmdletName: z.string().describe("The cmdlet to run, in Verb-Noun form (e.g. 'Get-Label', 'New-Mailbox')"),
    parameters: z.record(z.string(), z.any()).optional().describe("Cmdlet parameters as a JSON object, e.g. { \"Identity\": \"Trusted people\" }"),
    select: z.array(z.string()).optional().describe("Optional list of properties to return (Select-Object), e.g. ['Name','DisplayName','Guid']. Recommended for large objects."),
    depth: z.number().int().min(1).max(10).optional().default(4).describe("JSON depth for nested properties (default 4)"),
    maxItems: z.number().int().min(1).max(MaxItemsCap).optional().default(DefaultMaxItems).describe(`Maximum number of objects to return (default ${DefaultMaxItems}, max ${MaxItemsCap})`),
  },
  async ({ service, cmdletName, parameters, select, depth, maxItems }) => {
    logger.info(`Executing Trinity-ExchangeOnlineShell tool: service=${service}, cmdlet=${cmdletName}`);
    // Audit trail of everything the model runs (secrets are redacted, nothing about the sign-in is logged)
    logger.info("AUDIT cmdlet call", { service, cmdletName, parameters: redact(parameters) });

    try {
      validateCmdletName(cmdletName);
      const result = await getSession(service).invoke(cmdletName, parameters, { select, depth, maxItems });

      let resultText = `Result for ${cmdletName} (${service}):\n\n`;
      if (result.value.length === 0) {
        resultText += "Cmdlet completed successfully and returned no output.";
      } else {
        resultText += limitOutput(JSON.stringify({ count: result.value.length, total: result.total, value: result.value }, null, 2));
      }
      if (result.total > result.value.length) {
        resultText += `\n\nNote: ${result.total} objects were returned by the cmdlet, only the first ${result.value.length} are shown. Increase maxItems or narrow the query.`;
      }
      if (result.warnings.length > 0) {
        resultText += `\n\nWarnings:\n- ${result.warnings.join("\n- ")}`;
      }

      return {
        content: [{ type: "text" as const, text: resultText }],
      };
    } catch (error: any) {
      logger.error(`Error in Trinity-ExchangeOnlineShell tool (cmdlet: ${cmdletName}):`, { message: error?.message, errorId: error?.errorId });
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
            errorId: error?.errorId || 'N/A',
            errorType: error?.errorType || 'N/A',
            cmdlet: cmdletName,
            service
          }),
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "Trinity-ExchangeOnlineShell-Bulk",
  `Run many Exchange Online / Security & Compliance cmdlets in sequence through the PowerShell module, for example creating several sensitivity labels or room mailboxes. Each command is { service, cmdletName, parameters }. Returns a per-command success/failure report. Maximum ${MaxBulkCommands} commands per call. By default a failing command does not stop the rest.`,
  {
    commands: z.array(z.object({
      service: z.enum(["exchange", "compliance"]).optional().default("exchange").describe("exchange or compliance"),
      cmdletName: z.string().describe("Cmdlet in Verb-Noun form"),
      parameters: z.record(z.string(), z.any()).optional().describe("Cmdlet parameters (no leading dash; switches as booleans)"),
    })).min(1).max(MaxBulkCommands).describe("The cmdlets to run, in order"),
    stopOnError: z.boolean().optional().default(false).describe("Stop at the first failure (default false: continue and report every result)"),
    delayMs: z.number().int().min(0).max(10000).optional().default(0).describe("Optional pause between commands in milliseconds"),
  },
  async ({ commands, stopOnError, delayMs }) => {
    logger.info(`Executing Trinity-ExchangeOnlineShell-Bulk with ${commands.length} commands (stopOnError=${stopOnError}, delayMs=${delayMs})`);

    const results: any[] = [];
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < commands.length; i++) {
      const { service, cmdletName, parameters } = commands[i];

      if (failed > 0 && stopOnError) {
        skipped++;
        results.push({ index: i, service, cmdletName, status: "skipped" });
        continue;
      }

      logger.info("AUDIT bulk cmdlet call", { index: i, service, cmdletName, parameters: redact(parameters) });
      try {
        validateCmdletName(cmdletName);
        const result = await getSession(service).invoke(cmdletName, parameters, { depth: 3, maxItems: 50 });
        succeeded++;
        let output: string | undefined;
        if (result.value.length > 0) {
          output = JSON.stringify(result.value);
          if (output.length > 1500) {
            output = output.slice(0, 1500) + "…[truncated]";
          }
        }
        results.push({ index: i, service, cmdletName, status: "success", output, warnings: result.warnings.length ? result.warnings : undefined });
      } catch (error: any) {
        failed++;
        logger.error(`Bulk command ${i} (${cmdletName}) failed:`, { message: error?.message });
        results.push({ index: i, service, cmdletName, status: "failed", error: error?.message ?? String(error) });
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

server.tool(
  "get-shell-status",
  "Check that PowerShell 7 and the ExchangeOnlineManagement module are installed, which sign-in mode is configured, and the state of the Exchange and Security & Compliance sessions. Sign-in happens on the first cmdlet call, not at startup.",
  {},
  async () => {
    try {
      if (!config) {
        throw new Error("Server is not configured");
      }
      const probe = await probePowerShell(config);

      const sessionInfo: Record<string, any> = {};
      for (const service of ["exchange", "compliance"] as ShellService[]) {
        const session = sessions[service];
        sessionInfo[service] = session ? await session.status().catch((e: any) => ({ started: session.isStarted(), error: e?.message })) : { started: false, connected: false };
      }

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            powershell: probe.pwsh,
            exchangeOnlineManagementModule: probe.module ?? "not installed (Install-Module ExchangeOnlineManagement -Scope CurrentUser)",
            probeError: probe.error,
            authMode: config.mode,
            appId: config.appId,
            organization: config.organization,
            certificate: config.certificateThumbprint ? "thumbprint" : config.certificatePath ? "file" : "none",
            sessions: sessionInfo,
            timestamp: new Date().toISOString()
          }, null, 2)
        }],
      };
    } catch (error: any) {
      return {
        content: [{ type: "text" as const, text: `Error checking shell status: ${error.message}` }],
        isError: true
      };
    }
  }
);

server.tool(
  "shell-disconnect",
  "Disconnect and close the Exchange Online and/or Security & Compliance PowerShell sessions. The next cmdlet call signs in again.",
  {
    service: z.enum(["exchange", "compliance", "all"]).optional().default("all").describe("Which session to close (default: all)"),
  },
  async ({ service }) => {
    try {
      const targets = (service === "all" ? ["exchange", "compliance"] : [service]) as ShellService[];
      for (const target of targets) {
        await sessions[target]?.stop();
      }
      return {
        content: [{ type: "text" as const, text: `Closed ${targets.join(" and ")} session(s).` }],
      };
    } catch (error: any) {
      return {
        content: [{ type: "text" as const, text: `Error closing sessions: ${error.message}` }],
        isError: true
      };
    }
  }
);

// Make sure no pwsh process is left behind
function shutdown(): void {
  for (const session of Object.values(sessions)) {
    session?.kill();
  }
}

process.on("exit", shutdown);
process.on("SIGINT", () => { shutdown(); process.exit(0); });
process.on("SIGTERM", () => { shutdown(); process.exit(0); });
process.stdin.on("close", () => { shutdown(); process.exit(0); });

// Start the server with stdio transport
async function main() {
  config = loadShellConfig();
  logger.info(`Authentication mode: ${config.mode}; pwsh: ${config.pwshPath}`);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  logger.error("Fatal error in main()", error);
  process.exit(1);
});
