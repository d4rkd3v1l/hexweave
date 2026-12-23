#!/usr/bin/env node
/**
 * Zero-dependency local MCP server for HexWeave (stdio, newline-delimited
 * JSON-RPC 2.0). Configure in OpenCode as a local MCP command:
 *   node /absolute/path/to/hexweave/mcp/server.js
 * Logs/errors go to stderr; stdout carries protocol messages only.
 */

import readline from "node:readline";

import { createToolkit } from "./tools.js";

const SERVER_INFO = { name: "hexweave", version: "0.1.0" };
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

const toolkit = createToolkit();

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function textResult(text, isError = false) {
  const result = { content: [{ type: "text", text }] };
  if (isError) result.isError = true;
  return result;
}

async function handleMessage(message) {
  const hasId = Object.prototype.hasOwnProperty.call(message, "id");
  const { id, method, params } = message;
  // Notifications (no id) never receive a response.
  if (!hasId) return;

  try {
    if (method === "initialize") {
      const requested = params?.protocolVersion;
      const protocolVersion =
        typeof requested === "string" && requested ? requested : DEFAULT_PROTOCOL_VERSION;
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: toolkit.listTools() } });
      return;
    }

    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments ?? {};
      try {
        if (typeof name !== "string" || !name) throw new Error("Tool name is required.");
        const output = await toolkit.callTool(name, args);
        const text = typeof output === "string" ? output : JSON.stringify(output, null, 2);
        send({ jsonrpc: "2.0", id, result: textResult(text) });
      } catch (error) {
        send({
          jsonrpc: "2.0",
          id,
          result: textResult(error?.message ?? String(error), true),
        });
      }
      return;
    }

    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (error) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: error?.message ?? String(error) },
    });
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

input.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: expected one JSON-RPC message per line." },
    });
    return;
  }
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    });
    return;
  }
  handleMessage(message).catch((error) => {
    process.stderr.write(`hexweave-mcp error: ${error?.stack ?? error}\n`);
  });
});
