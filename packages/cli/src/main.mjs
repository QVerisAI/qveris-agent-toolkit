import { normalizeLegacyArgs } from "./compat/aliases.mjs";
import { handleError } from "./errors/handler.mjs";
import { VERSION } from "./config/defaults.mjs";
import { bold, dim, cyan } from "./output/colors.mjs";
import { printWelcomeBanner } from "./output/banner.mjs";
import { resolveAccessMode } from "./client/access-mode.mjs";

export async function main(argv) {
  const rawArgs = argv.slice(2);
  const { args, warnings } = normalizeLegacyArgs(rawArgs);

  for (const w of warnings) {
    console.error(`  ${dim("Deprecated:")} ${w}`);
  }

  const flags = extractGlobalFlags(args);
  if (flags.noColor) {
    process.env.NO_COLOR = "1";
  }

  const positional = flags._positional;
  const command = positional[0];
  const rest = positional.slice(1);

  if (flags.version) {
    console.log(`qveris/${VERSION}`);
    return;
  }

  if (!command || flags.help) {
    printUsage(flags);
    return;
  }

  try {
    if (flags.publicReadOnly) resolveAccessMode({ publicReadOnly: true, operation: command });
    switch (command) {
      case "discover": {
        const query = rest.join(" ");
        if (!query) {
          console.error("  Usage: qveris discover <query>");
          process.exitCode = 2;
          return;
        }
        const { runDiscover } = await import("./commands/discover.mjs");
        await runDiscover(query, flags);
        break;
      }
      case "inspect": {
        if (rest.length === 0) {
          console.error("  Usage: qveris inspect <tool_id|index> [...]");
          process.exitCode = 2;
          return;
        }
        const { runInspect } = await import("./commands/inspect.mjs");
        await runInspect(rest, flags);
        break;
      }
      case "call": {
        if (rest.length === 0 && !flags.context) {
          console.error(
            "  Usage: qveris call <tool_id|index> [--params <json>] OR qveris call --context <json|@file|-> [--params <json>]",
          );
          process.exitCode = 2;
          return;
        }
        const { runCall } = await import("./commands/call.mjs");
        await runCall(rest[0], flags);
        break;
      }
      case "reconcile-call": {
        const { runReconcileCall } = await import("./commands/reconcile-call.mjs");
        await runReconcileCall(flags);
        break;
      }
      case "probe": {
        if (rest.length === 0) {
          console.error("  Usage: qveris probe <tool_id|index> [--params <json>] [--checks schema,quote]");
          process.exitCode = 2;
          return;
        }
        const { runProbe } = await import("./commands/probe.mjs");
        await runProbe(rest[0], flags);
        break;
      }
      case "init": {
        const { runInit } = await import("./commands/init.mjs");
        await runInit(rest.join(" "), flags);
        break;
      }
      case "login": {
        const { runLogin } = await import("./commands/login.mjs");
        await runLogin(flags);
        break;
      }
      case "auth": {
        const subcommand = rest[0];
        const { runAuth } = await import("./commands/auth.mjs");
        await runAuth(subcommand, flags);
        break;
      }
      case "logout": {
        const { runLogout } = await import("./commands/login.mjs");
        await runLogout();
        break;
      }
      case "whoami": {
        const { runWhoami } = await import("./commands/login.mjs");
        await runWhoami(flags);
        break;
      }
      case "credits": {
        const { runCredits } = await import("./commands/credits.mjs");
        await runCredits(flags);
        break;
      }
      case "usage": {
        const { runUsage } = await import("./commands/usage.mjs");
        await runUsage(flags);
        break;
      }
      case "ledger": {
        const { runLedger } = await import("./commands/ledger.mjs");
        await runLedger(flags);
        break;
      }
      case "config": {
        const subcommand = rest[0];
        const subArgs = rest.slice(1);
        if (!subcommand) {
          console.error("  Usage: qveris config <set|get|list|reset|path>");
          process.exitCode = 2;
          return;
        }
        const { runConfig } = await import("./commands/config.mjs");
        await runConfig(subcommand, subArgs, flags);
        break;
      }
      case "mcp": {
        const subcommand = rest[0];
        const subArgs = rest.slice(1);
        if (!subcommand) {
          console.error("  Usage: qveris mcp <configure|validate> [target]");
          process.exitCode = 2;
          return;
        }
        const { runMcp } = await import("./commands/mcp.mjs");
        await runMcp(subcommand, subArgs, flags);
        break;
      }
      case "interactive":
      case "repl": {
        const { runInteractive } = await import("./commands/interactive.mjs");
        await runInteractive(flags);
        break;
      }
      case "doctor": {
        const { runDoctor } = await import("./commands/doctor.mjs");
        await runDoctor(flags);
        break;
      }
      case "history": {
        const { runHistory } = await import("./commands/history.mjs");
        await runHistory(flags);
        break;
      }
      case "execution": {
        const subcommand = rest[0];
        if (subcommand !== "lookup" || !rest[1]) {
          console.error("  Usage: qveris execution lookup <idempotency-key>");
          process.exitCode = 2;
          return;
        }
        const { runExecutionLookup } = await import("./commands/execution.mjs");
        await runExecutionLookup(rest[1], flags);
        break;
      }
      case "completions": {
        const { runCompletions } = await import("./commands/completions.mjs");
        await runCompletions(rest[0]);
        break;
      }
      default:
        console.error(`  Unknown command: ${command}`);
        console.error(`  Run ${cyan("qveris --help")} for available commands.`);
        process.exitCode = 2;
    }
  } catch (err) {
    handleError(err, flags.json);
  }
}

// Boolean short flags: -j, -v, -V, -h
const SHORT_BOOLS = { j: "json", v: "verbose", V: "version", h: "help" };

// --key=value long flag mapping (flag name -> flags property)
const VALUE_FLAGS = {
  "agent-name": "agentName",
  "api-key": "apiKey",
  "base-url": "baseUrl",
  issuer: "issuer",
  timeout: "timeout",
  limit: "limit",
  view: "view",
  lang: "lang",
  "discovery-id": "discoveryId",
  params: "params",
  "max-size": "maxSize",
  "respond-with": "respondWith",
  "idempotency-key": "idempotencyKey",
  model: "model",
  checks: "checks",
  "live-budget": "liveBudget",
  codegen: "codegen",
  token: "token",
  query: "query",
  "tool-id": "toolId",
  target: "target",
  output: "output",
  mode: "mode",
  "start-date": "startDate",
  "end-date": "endDate",
  bucket: "bucket",
  "execution-id": "executionId",
  "search-id": "searchId",
  "event-type": "eventType",
  kind: "kind",
  success: "success",
  "charge-outcome": "chargeOutcome",
  "entry-type": "entryType",
  direction: "direction",
  "min-credits": "minCredits",
  "max-credits": "maxCredits",
  scope: "scope",
  resource: "resource",
  context: "context",
  "deny-region": "denyRegion",
};

function takeNext(args, i, flag) {
  const next = args[i + 1];
  if (next === undefined || next.startsWith("--")) {
    console.error(`  Error: ${flag} requires a value`);
    process.exitCode = 2;
    return undefined;
  }
  return next;
}

function extractGlobalFlags(args) {
  const flags = { _positional: [] };

  for (let i = 0; i < args.length; i++) {
    let arg = args[i];

    // -- signals end of options; everything after is positional
    if (arg === "--") {
      flags._positional.push(...args.slice(i + 1));
      break;
    }

    // Handle --key=value syntax
    if (arg.startsWith("--") && arg.includes("=")) {
      const eqIdx = arg.indexOf("=");
      const key = arg.slice(2, eqIdx);
      const val = arg.slice(eqIdx + 1);
      if (VALUE_FLAGS[key]) {
        flags[VALUE_FLAGS[key]] = val;
        continue;
      }
      // Boolean flags with =value (unusual but handle gracefully)
      if (key === "json") {
        flags.json = true;
        continue;
      }
    }

    // Handle combined short flags: -jv → -j + -v
    if (arg.startsWith("-") && !arg.startsWith("--") && arg.length > 2) {
      const chars = arg.slice(1);
      let allBool = true;
      for (const ch of chars) {
        if (!SHORT_BOOLS[ch]) {
          allBool = false;
          break;
        }
      }
      if (allBool) {
        for (const ch of chars) flags[SHORT_BOOLS[ch]] = true;
        continue;
      }
    }

    switch (arg) {
      case "--json":
      case "-j":
        flags.json = true;
        break;
      case "--no-color":
        flags.noColor = true;
        break;
      case "--verbose":
      case "-v":
        flags.verbose = true;
        break;
      case "--help":
      case "-h":
        flags.help = true;
        break;
      case "--version":
      case "-V":
        flags.version = true;
        break;
      case "--dry-run":
        flags.dryRun = true;
        break;
      case "--public-read-only":
        flags.publicReadOnly = true;
        break;
      case "--require-zero-quote":
        flags.requireZeroQuote = true;
        break;
      case "--write":
        flags.write = true;
        break;
      case "--print":
        flags.print = true;
        break;
      case "--include-key":
        flags.includeKey = true;
        break;
      case "--validate":
        flags.validate = true;
        break;
      case "--probe":
        flags.probe = true;
        break;
      case "--require-quote":
        flags.requireQuote = true;
        break;
      case "--allow-side-effects":
        flags.allowSideEffects = true;
        break;
      case "--allow-non-idempotent":
        flags.allowNonIdempotent = true;
        break;
      case "--resume":
        flags.resume = true;
        break;
      case "--no-browser":
        flags.noBrowser = true;
        break;
      case "--export":
        flags.export = true;
        break;
      case "--agent-name":
        flags.agentName = takeNext(args, i++, arg);
        break;
      case "--bounded":
        flags.bounded = true;
        break;
      case "--allow-unencrypted-storage":
        flags.allowUnencryptedStorage = true;
        break;
      case "--clear":
        flags.clear = true;
        break;
      case "--api-key":
        flags.apiKey = takeNext(args, i++, arg);
        break;
      case "--issuer":
        flags.issuer = takeNext(args, i++, arg);
        break;
      case "--base-url":
        flags.baseUrl = takeNext(args, i++, arg);
        break;
      case "--timeout":
        flags.timeout = takeNext(args, i++, arg);
        break;
      case "--limit":
        flags.limit = takeNext(args, i++, arg);
        break;
      case "--view":
        flags.view = takeNext(args, i++, arg);
        break;
      case "--lang":
        flags.lang = takeNext(args, i++, arg);
        break;
      case "--discovery-id":
        flags.discoveryId = takeNext(args, i++, arg);
        break;
      case "--params":
        flags.params = takeNext(args, i++, arg);
        break;
      case "--max-size":
        flags.maxSize = takeNext(args, i++, arg);
        break;
      case "--respond-with":
        flags.respondWith = takeNext(args, i++, arg);
        break;
      case "--idempotency-key":
        flags.idempotencyKey = takeNext(args, i++, arg);
        break;
      case "--model":
        flags.model = takeNext(args, i++, arg);
        break;
      case "--checks":
        flags.checks = takeNext(args, i++, arg);
        break;
      case "--live-budget":
        flags.liveBudget = takeNext(args, i++, arg);
        break;
      case "--codegen":
        flags.codegen = takeNext(args, i++, arg);
        break;
      case "--token":
        flags.token = takeNext(args, i++, arg);
        break;
      case "--target":
        flags.target = takeNext(args, i++, arg);
        break;
      case "--output":
        flags.output = takeNext(args, i++, arg);
        break;
      case "--query":
        flags.query = takeNext(args, i++, arg);
        break;
      case "--tool-id":
        flags.toolId = takeNext(args, i++, arg);
        break;
      case "--mode":
        flags.mode = takeNext(args, i++, arg);
        break;
      case "--start-date":
        flags.startDate = takeNext(args, i++, arg);
        break;
      case "--end-date":
        flags.endDate = takeNext(args, i++, arg);
        break;
      case "--bucket":
        flags.bucket = takeNext(args, i++, arg);
        break;
      case "--execution-id":
        flags.executionId = takeNext(args, i++, arg);
        break;
      case "--search-id":
        flags.searchId = takeNext(args, i++, arg);
        break;
      case "--event-type":
        flags.eventType = takeNext(args, i++, arg);
        break;
      case "--kind":
        flags.kind = takeNext(args, i++, arg);
        break;
      case "--success":
        flags.success = takeNext(args, i++, arg);
        break;
      case "--charge-outcome":
        flags.chargeOutcome = takeNext(args, i++, arg);
        break;
      case "--entry-type":
        flags.entryType = takeNext(args, i++, arg);
        break;
      case "--direction":
        flags.direction = takeNext(args, i++, arg);
        break;
      case "--min-credits":
        flags.minCredits = takeNext(args, i++, arg);
        break;
      case "--max-credits":
        flags.maxCredits = takeNext(args, i++, arg);
        break;
      case "--scope":
        flags.scope = takeNext(args, i++, arg);
        break;
      case "--resource":
        flags.resource = takeNext(args, i++, arg);
        break;
      case "--context":
        flags.context = takeNext(args, i++, arg);
        break;
      case "--deny-region":
        flags.denyRegion = takeNext(args, i++, arg);
        break;
      default:
        flags._positional.push(arg);
    }
  }

  return flags;
}

function printUsage(flags = {}) {
  if (!flags.json) {
    printWelcomeBanner({ version: VERSION, noColor: flags.noColor, compact: false });
  }

  console.log(`
  ${bold("QVeris CLI")} — ${dim("discover, inspect, and call API capabilities")}

  ${bold("Usage:")}
    qveris <command> [args] [flags]

  ${bold("Core Commands:")}
    ${cyan("init")}                         Guided first-call wizard
    ${cyan("discover")} <query>             Find capabilities by natural language
    ${cyan("inspect")}  <tool_id|index>     View tool details, parameters, and stats
    ${cyan("probe")}    <tool_id|index>     Validate parameters and quote without execution
    ${cyan("call")}     <tool_id|index>     Execute a capability
    ${cyan("reconcile-call")}                Read the original Call by its idempotency key

  ${bold("Account:")}
    ${cyan("auth")}      login|status|logout|trial  Manage credentials; trial explicitly creates an Agent account
    ${cyan("login")}                        Paste and validate an API key
    ${cyan("logout")}                       Remove stored API key
    ${cyan("whoami")}                       Show current auth status
    ${cyan("credits")}                      Show credit balance
    ${cyan("usage")}                        Summarize or search usage audit history
    ${cyan("ledger")}                       Summarize or search credit ledger entries
    ${cyan("execution")} lookup <key>       Read-only Call outcome lookup

  ${bold("Configuration:")}
    ${cyan("config")}   set|get|list|reset  Manage CLI settings
    ${cyan("mcp")}      configure|validate   Generate and validate MCP client config

  ${bold("Utilities:")}
    ${cyan("interactive")}                  Launch interactive REPL mode
    ${cyan("history")}                      Show current session
    ${cyan("doctor")}                       Self-check diagnostics
    ${cyan("completions")} <shell>          Generate shell completions

  ${bold("Global Flags:")}
    --json, -j             Output raw JSON
    --api-key <key>        Override API key
    --public-read-only    Explicit credential-free Discover/Inspect only
    --base-url <url>       Override API base URL
    --issuer <url>         Explicit OAuth authorization server for auth login
    --scope <scopes>       OAuth scopes for auth login (must include offline_access)
    --resource <url>       OAuth resource for auth login
    --allow-unencrypted-storage
                           Persist credentials unencrypted in the user-only config file when no keyring is available
    --bounded              Opt into recoverable, budget-controlled Agent trial (auth trial only)
    --agent-name <name>    Optional name for explicit auth trial registration
    --export               Explicitly output trial key and claim code (auth trial only)
    --timeout <seconds>    Request timeout
    --view <routing|full>  Discover response projection
    --lang <zh|en>         Discover response language
    --respond-with <mode>  Call projection: full | summary | fields:<JSONPath,...>
    --require-zero-quote   Probe schema and exact quote; execute only at zero credits
    --idempotency-key <key> Reuse a Call key for recovery or conflict resolution
    --model <model>        Model that selected and parameterized the Call
    --context <json|@file|->
                           Refresh copied v1 context and validate as needed before Call
    --require-quote        Require a current price quote before context Call
    --deny-region <list>   Block context Call in comma-separated regions
    --allow-side-effects   Confirm explicitly reported dangerous side effects
    --allow-non-idempotent Confirm explicitly reported non-idempotent execution
    --checks <list>        Probe checks: schema,quote,coverage,sample
    --live-budget <mode>   Probe budget: none | metadata | sampled
    --target <target>      MCP target: cursor | claude-desktop | claude-code | opencode | openclaw | generic
    --output <path>        MCP config output path
    --write                Write MCP config to disk
    --include-key          Include resolved API key instead of placeholder
    --probe                Start MCP server and verify visible tools during validation
    --query <query>        Init discovery query override
    --tool-id <id>         Init selected capability override
    --resume               Resume init from the last discovery session
    --mode <mode>          summary | search | export-file for usage/ledger
    --start-date <date>    Usage/ledger range start (YYYY-MM-DD)
    --end-date <date>      Usage/ledger range end (YYYY-MM-DD)
    --min-credits <n>      Usage/ledger amount lower bound
    --max-credits <n>      Usage/ledger upper bound (not supported with exact-tool Call)
    --no-color             Disable colors
    --verbose, -v          Show request details
    --version, -V          Print version
    --help, -h             Show help

  ${bold("Environment Variables:")}
    QVERIS_API_KEY         API key
    QVERIS_BASE_URL        Override API base URL

  ${bold("Examples:")}
    qveris init
    qveris init --query "weather forecast API"
    qveris init --resume --params '{"city": "London"}'
    qveris discover "weather forecast API"
    qveris discover "weather forecast API" --view routing --lang en
    qveris inspect 1
    qveris probe 1 --params '{"city": "London"}' --checks schema,quote
    qveris call 1 --params '{"city": "London"}'
    qveris call 1 --params '{"city": "London"}' --idempotency-key <stable-key>
    qveris execution lookup <idempotency-key>
    qveris call --context @context.json --params '{"city": "London"}'
    qveris call 1 --params '{"city": "London"}' --respond-with summary
    qveris call 1 --params @params.json --codegen curl
    qveris mcp configure --target cursor --write --include-key
    qveris mcp validate --target cursor
    qveris usage --mode search --execution-id <id>
    qveris ledger --mode search --min-credits 50 --direction consume
    qveris interactive

  ${dim("https://qveris.ai/docs")}
`);
}
