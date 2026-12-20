import { spawn, execFile, ChildProcessWithoutNullStreams } from "child_process";
import { createInterface } from "readline";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { logger } from "./logger.js";
import { PS_HOST_SCRIPT } from "./pshost.js";
import { ProtocolMarker, ConnectTimeoutMs, DefaultRequestTimeoutMs } from "./constants.js";

export type ShellService = "exchange" | "compliance";

export interface ShellConfig {
  pwshPath: string;
  mode: "certificate" | "interactive";
  appId?: string;
  organization?: string;
  certificatePath?: string;
  certificatePassword?: string;
  certificateThumbprint?: string;
  userPrincipalName?: string;
  device: boolean;
  environment?: string;
  requestTimeoutMs: number;
}

export class ShellError extends Error {
  errorId?: string;
  errorType?: string;
  constructor(message: string, errorId?: string, errorType?: string) {
    super(message);
    this.errorId = errorId;
    this.errorType = errorType;
  }
}

export interface InvokeOptions {
  select?: string[];
  depth?: number;
  maxItems?: number;
}

export interface InvokeResult {
  value: any[];
  total: number;
  warnings: string[];
}

// Authentication mode and settings come from environment variables, like the other Trinity servers
// Removes whitespace and accidental surrounding quotes from an environment value
function clean(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim().replace(/^["']+|["']+$/g, "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const GuidPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DomainPattern = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

export function loadShellConfig(): ShellConfig {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    env[key] = clean(value as string | undefined);
  }
  const hasCert = !!(env.CERTIFICATE_PATH || env.CERTIFICATE_THUMBPRINT);

  if (env.USE_INTERACTIVE === "true" && env.USE_CERTIFICATE === "true") {
    throw new Error("Multiple authentication modes enabled. Please enable only one of USE_INTERACTIVE or USE_CERTIFICATE.");
  }

  let mode: "certificate" | "interactive";
  if (env.USE_CERTIFICATE === "true") {
    mode = "certificate";
  } else if (env.USE_INTERACTIVE === "true") {
    mode = "interactive";
  } else if (env.CLIENT_ID && env.EXO_ORGANIZATION && hasCert) {
    mode = "certificate";
  } else {
    mode = "interactive";
    logger.info("No certificate settings found. Defaulting to interactive sign-in.");
  }

  if (mode === "certificate") {
    if (!env.CLIENT_ID || !env.EXO_ORGANIZATION || !hasCert) {
      throw new Error("Certificate mode requires CLIENT_ID, EXO_ORGANIZATION (e.g. contoso.onmicrosoft.com) and CERTIFICATE_PATH (or CERTIFICATE_THUMBPRINT).");
    }
    if (!GuidPattern.test(env.CLIENT_ID)) {
      throw new Error(`CLIENT_ID must be the Application (client) ID GUID from the app registration's Overview page. Current value: '${env.CLIENT_ID}'`);
    }
    if (!DomainPattern.test(env.EXO_ORGANIZATION) && !GuidPattern.test(env.EXO_ORGANIZATION)) {
      throw new Error(`EXO_ORGANIZATION must be your tenant domain such as contoso.onmicrosoft.com. Current value: '${env.EXO_ORGANIZATION}'`);
    }
    if (env.CERTIFICATE_PATH && !existsSync(env.CERTIFICATE_PATH)) {
      throw new Error(`CERTIFICATE_PATH does not exist: ${env.CERTIFICATE_PATH}`);
    }
  }

  const timeoutSeconds = Number(env.EXOSHELL_TIMEOUT_SECONDS);

  return {
    pwshPath: env.PWSH_PATH || "pwsh",
    mode,
    appId: env.CLIENT_ID,
    organization: env.EXO_ORGANIZATION,
    certificatePath: env.CERTIFICATE_PATH,
    certificatePassword: env.CERTIFICATE_PASSWORD,
    certificateThumbprint: env.CERTIFICATE_THUMBPRINT,
    userPrincipalName: env.EXO_USER_PRINCIPAL_NAME,
    device: env.EXO_DEVICE_CODE === "true",
    environment: env.EXO_ENVIRONMENT,
    requestTimeoutMs: Number.isFinite(timeoutSeconds) && timeoutSeconds > 0 ? timeoutSeconds * 1000 : DefaultRequestTimeoutMs,
  };
}

// Checks that PowerShell 7 and the ExchangeOnlineManagement module are available
export function probePowerShell(config: ShellConfig): Promise<{ pwsh: string | null; module: string | null; error?: string }> {
  return new Promise((resolve) => {
    const command = '$v=(Get-Module -ListAvailable ExchangeOnlineManagement | Sort-Object Version -Descending | Select-Object -First 1).Version; "$($PSVersionTable.PSVersion)|$v"';
    execFile(config.pwshPath, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], { timeout: 30000, windowsHide: true }, (err, stdout) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        resolve({
          pwsh: null,
          module: null,
          error: code === "ENOENT"
            ? `PowerShell 7 ('${config.pwshPath}') was not found. Install it (macOS: brew install powershell) or set PWSH_PATH.`
            : err.message,
        });
        return;
      }
      const [pwsh, mod] = stdout.trim().split("|");
      resolve({ pwsh: pwsh || null, module: mod ? mod : null });
    });
  });
}

interface Pending {
  resolve: (msg: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * One long-lived pwsh process connected to either Exchange Online or Security & Compliance.
 * Requests are executed one at a time, because a PowerShell session is single threaded.
 * The process starts, signs in and restarts lazily, so the MCP server itself starts instantly.
 */
export class ShellSession {
  readonly service: ShellService;
  private config: ShellConfig;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private scriptDir: string | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private connected = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(service: ShellService, config: ShellConfig) {
    this.service = service;
    this.config = config;
  }

  isStarted(): boolean {
    return this.proc !== null;
  }

  isConnected(): boolean {
    return this.proc !== null && this.connected;
  }

  pid(): number | undefined {
    return this.proc?.pid;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.chain.then(fn);
    this.chain = result.catch(() => undefined);
    return result;
  }

  async invoke(cmdlet: string, parameters: Record<string, any> | undefined, options: InvokeOptions = {}): Promise<InvokeResult> {
    return this.enqueue(async () => {
      await this.ensureConnected();
      const msg = await this.request({
        op: "invoke",
        cmdlet,
        parameters: parameters ?? {},
        select: options.select,
        depth: options.depth,
        maxItems: options.maxItems,
      }, this.config.requestTimeoutMs);
      const value = msg.resultJson ? JSON.parse(msg.resultJson) : [];
      return {
        value: Array.isArray(value) ? value : [value],
        total: typeof msg.total === "number" ? msg.total : 0,
        warnings: Array.isArray(msg.warnings) ? msg.warnings : [],
      };
    });
  }

  async status(): Promise<any> {
    return this.enqueue(async () => {
      if (!this.isConnected()) {
        return { started: this.isStarted(), connected: false };
      }
      const msg = await this.request({ op: "status" }, 60000);
      return { started: true, connected: true, pid: this.pid(), ...JSON.parse(msg.resultJson) };
    });
  }

  async stop(): Promise<void> {
    await this.enqueue(async () => {
      if (this.proc && this.connected) {
        try {
          await this.request({ op: "disconnect" }, 15000);
        } catch {
          // ignore, the process is killed below
        }
      }
      this.kill();
    });
  }

  private async ensureConnected(): Promise<void> {
    if (this.proc && this.connected) {
      return;
    }
    this.kill();
    await this.start();
    try {
      logger.info(`Signing in to ${this.service}`, {
        mode: this.config.mode,
        appId: this.config.appId,
        organization: this.config.organization,
        certificate: this.config.certificateThumbprint ? "thumbprint" : this.config.certificatePath,
        userPrincipalName: this.config.userPrincipalName,
        environment: this.config.environment,
      });
      await this.request(this.buildConnectRequest(), ConnectTimeoutMs);
      this.connected = true;
      logger.info(`Connected to ${this.service}`);
    } catch (error: any) {
      logger.error(`Failed to connect to ${this.service}`, { message: error?.message });
      this.kill();
      throw error;
    }
  }

  // NOTE: contains the certificate password. Never log this object.
  private buildConnectRequest(): Record<string, any> {
    return {
      op: "connect",
      service: this.service,
      mode: this.config.mode,
      appId: this.config.appId,
      organization: this.config.organization,
      certificatePath: this.config.certificatePath,
      certificatePassword: this.config.certificatePassword,
      certificateThumbprint: this.config.certificateThumbprint,
      userPrincipalName: this.config.userPrincipalName,
      device: this.config.device,
      environment: this.config.environment,
    };
  }

  private async start(): Promise<void> {
    this.scriptDir = mkdtempSync(join(tmpdir(), "trinity-eoshell-"));
    const scriptPath = join(this.scriptDir, "host.ps1");
    writeFileSync(scriptPath, PS_HOST_SCRIPT, { encoding: "utf8", mode: 0o600 });

    const args = ["-NoLogo", "-NoProfile", "-NonInteractive"];
    if (process.platform === "win32") {
      args.push("-ExecutionPolicy", "Bypass");
    }
    args.push("-File", scriptPath);

    const proc = spawn(this.config.pwshPath, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

    await new Promise<void>((resolve, reject) => {
      proc.once("spawn", () => resolve());
      proc.once("error", (err: NodeJS.ErrnoException) => {
        reject(new Error(
          err.code === "ENOENT"
            ? `PowerShell 7 ('${this.config.pwshPath}') was not found. Install it (macOS: brew install powershell) or set PWSH_PATH.`
            : `Failed to start PowerShell: ${err.message}`
        ));
      });
    });

    proc.on("error", (err) => logger.error(`pwsh (${this.service}) error`, { message: err.message }));
    proc.stdin.on("error", () => { /* process ended */ });

    const rl = createInterface({ input: proc.stdout });
    rl.on("line", (line) => this.onLine(line));

    // Module banners, device-code prompts and errors are forwarded to stderr (never stdout: it is the MCP channel)
    proc.stderr.on("data", (chunk) => process.stderr.write(`[pwsh:${this.service}] ${chunk}`));

    proc.on("exit", (code, signal) => {
      if (this.proc === proc) {
        this.proc = null;
        this.connected = false;
        this.rejectAll(new Error(`PowerShell (${this.service}) exited unexpectedly (code ${code}, signal ${signal}). It will restart on the next call.`));
      }
    });

    this.proc = proc;
  }

  private onLine(line: string): void {
    if (!line.startsWith(ProtocolMarker)) {
      if (line.trim().length > 0) {
        process.stderr.write(`[pwsh:${this.service}] ${line}\n`);
      }
      return;
    }
    let msg: any;
    try {
      msg = JSON.parse(line.slice(ProtocolMarker.length));
    } catch (error: any) {
      logger.error("Could not parse PowerShell response", { message: error?.message });
      return;
    }
    const pending = this.pending.get(msg.id);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.pending.delete(msg.id);
    if (msg.ok) {
      pending.resolve(msg);
    } else {
      pending.reject(new ShellError(String(msg.error ?? "Unknown PowerShell error"), msg.errorId, msg.errorType));
    }
  }

  private request(req: Record<string, any>, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const proc = this.proc;
      if (!proc) {
        reject(new Error("PowerShell session is not running"));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.kill();
        reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for PowerShell. The session was reset and will reconnect on the next call.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ ...req, id }) + "\n");
    });
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  kill(): void {
    const proc = this.proc;
    this.proc = null;
    this.connected = false;
    if (proc) {
      try {
        proc.kill();
      } catch {
        // already gone
      }
    }
    if (this.scriptDir) {
      try {
        rmSync(this.scriptDir, { recursive: true, force: true });
      } catch {
        // file may still be locked on Windows; the OS temp cleanup removes it later
      }
      this.scriptDir = null;
    }
    this.rejectAll(new Error("PowerShell session closed"));
  }
}