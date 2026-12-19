#!/usr/bin/env node
// Entry point. Default transport is stdio; `--http` serves streamable HTTP on localhost.

import { randomUUID } from "node:crypto";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import { buildServer, describeTool, runTool, VERSION } from "./server.js";

const HELP = `ai-pm-cowork-mcp ${VERSION}

Usage:
  ai-pm-cowork-mcp                       Run as an MCP server on stdio (what MCP clients use)
  ai-pm-cowork-mcp --http                Run as an MCP server on streamable HTTP
  ai-pm-cowork-mcp --list-tools          Print the tools this configuration exposes
  ai-pm-cowork-mcp --call <tool> [json]  Run one tool from the command line and print the result

Environment:
  PMCOWORK_CONFIG         Path to a config file (default: ./pmcowork.config.json, else built-in defaults)
  PMCOWORK_ADDONS         Comma-separated add-ons to switch on, for example: knowledge
  PMCOWORK_HTTP_PORT      Port for --http (default 3333)
  PMCOWORK_HTTP_HOST      Host for --http (default 127.0.0.1)
  PMCOWORK_BEARER_TOKEN   Required for --http on any host other than localhost
`;

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

async function runHttp(): Promise<void> {
  const port = Number(process.env.PMCOWORK_HTTP_PORT ?? "3333");
  const host = process.env.PMCOWORK_HTTP_HOST ?? "127.0.0.1";
  const token = process.env.PMCOWORK_BEARER_TOKEN;
  if (!isLoopback(host) && !token) {
    throw new Error("Refusing to listen on a non-local host without PMCOWORK_BEARER_TOKEN. Set a token, or use the default host 127.0.0.1.");
  }

  const app = createMcpExpressApp({ host });
  const transports = new Map<string, StreamableHTTPServerTransport>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app.all("/mcp", async (req: any, res: any) => {
    if (token) {
      const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
      if (provided !== token) {
        res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
        return;
      }
    }
    const header = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(header) ? header[0] : header;
    try {
      let transport = sessionId ? transports.get(sessionId) : undefined;
      if (!transport) {
        if (sessionId) {
          res.status(404).json({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null });
          return;
        }
        if (!isInitializeRequest(req.body)) {
          res.status(400).json({ jsonrpc: "2.0", error: { code: -32600, message: "Expected an initialize request for a new session" }, id: null });
          return;
        }
        const created = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            transports.set(id, created);
          }
        });
        created.onclose = () => {
          if (created.sessionId) transports.delete(created.sessionId);
        };
        await buildServer().server.connect(created);
        transport = created;
      }
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error(`HTTP error: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app.get("/healthz", (_req: any, res: any) => {
    res.status(200).json({ ok: true, service: "ai-pm-cowork-mcp", version: VERSION });
  });

  const built = buildServer();
  const summary = `${built.tools.length} tools, company ${built.loaded.config.company.name} (${built.loaded.origin})`;
  await new Promise<void>((resolve, reject) => {
    const listener = app.listen(port, host, () => resolve());
    listener.on("error", reject);
  });
  console.error(`ai-pm-cowork-mcp ${VERSION} on http://${host}:${port}/mcp. ${summary}.${token ? " Bearer token required." : ""}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    console.log(VERSION);
    return;
  }
  if (args.includes("--list-tools")) {
    const built = buildServer();
    for (const tool of built.tools) console.log(`${tool.name}\n  ${describeTool(tool, built.loaded.config)}\n`);
    console.log(`${built.tools.length} tools. Company: ${built.loaded.config.company.name} (${built.loaded.origin}).`);
    return;
  }
  const callIndex = args.indexOf("--call");
  if (callIndex !== -1) {
    const built = buildServer();
    const name = args[callIndex + 1];
    const tool = built.tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`Unknown tool '${name ?? ""}'. Run with --list-tools to see the names.`);
    const raw = args[callIndex + 2];
    const input = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const { format, ...rest } = input;
    const result = await runTool(tool, rest, built.context);
    console.log(format === "json" ? JSON.stringify(result.data, null, 2) : result.markdown);
    return;
  }
  if (args.includes("--http")) {
    await runHttp();
    return;
  }

  const built = buildServer();
  await built.server.connect(new StdioServerTransport());
  console.error(`ai-pm-cowork-mcp ${VERSION} on stdio. ${built.tools.length} tools, company ${built.loaded.config.company.name} (${built.loaded.origin}).`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
