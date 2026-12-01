#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

// stdout is reserved for the MCP protocol; log to stderr only.
const server = createServer();
await server.connect(new StdioServerTransport());
console.error("mcp-efile-mock running on stdio (sandbox: test data only, no network, nothing sent to the IRS)");
