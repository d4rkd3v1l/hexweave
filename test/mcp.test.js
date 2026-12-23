import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createToolkit, editorCandidates } from "../mcp/tools.js";
import { getLed } from "../src/frame.js";
import { parseAnimationJSON } from "../src/project.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hexweave-mcp-"));
}

test("editor candidate URLs prefer explicit config, then localhost, then container host aliases", () => {
  assert.deepEqual(editorCandidates("", { container: false }), ["http://127.0.0.1:5173"]);
  assert.deepEqual(editorCandidates("", { container: true }), [
    "http://127.0.0.1:5173",
    "http://host.containers.internal:5173",
    "http://host.docker.internal:5173",
  ]);
  assert.deepEqual(editorCandidates("http://a:1, http://b:2/, http://a:1", { container: false }), [
    "http://a:1",
    "http://b:2",
    "http://127.0.0.1:5173",
  ]);
});

test("tool list exposes only format info and one-shot render_animation", () => {
  const toolkit = createToolkit({ outputDir: tempDir(), editorUrl: null });
  const tools = toolkit.listTools();
  assert.deepEqual(tools.map((tool) => tool.name), ["get_animation_format", "render_animation"]);
  for (const tool of tools) assert.equal(tool.inputSchema.type, "object");
});

test("render_animation builds commands, text, scroll frames and saves native JSON", async () => {
  const outputDir = tempDir();
  const toolkit = createToolkit({ outputDir, editorUrl: null });
  const format = await toolkit.callTool("get_animation_format");
  assert.match(format, /render_animation/);
  assert.match(format, /pixel/);

  const result = await toolkit.callTool("render_animation", {
    name: "my test/one",
    fps: 8,
    frames: [
      {
        leds: [
          { index: 0, rgb: "red" },
          { index: 1, rgb: "#00ff00" },
        ],
        commands: [
          { type: "box", from: 40, to: 42, color: "blue" },
          { type: "circle", center: 100, radius: 1, color: "yellow" },
        ],
        text: "A",
        start: 220,
        color: "yellow",
        font: "mini",
        height: 5,
      },
      {
        leds: [{ index: 39, rgb: "blue" }],
        commands: [{ type: "fillAll", color: "red" }, { type: "clear" }],
      },
    ],
    appendTextScroll: { text: "A", direction: "left", speed: 2, color: "green", height: 7 },
  });
  assert.equal(path.dirname(result.path), outputDir);
  assert.equal(path.basename(result.path), "my test-one.json");
  assert.equal(result.fps, 8);
  assert.equal(result.ledCount, 480);
  assert.equal(result.frameCount, 17);
  assert.equal(result.litPerFrame[0], 20); // 2 LEDs + 3 box + 5 circle + 10 text pixels
  assert.equal(result.litPerFrame[1], 0);
  assert.equal(result.frames, undefined);
  const payload = JSON.parse(fs.readFileSync(result.path, "utf8"));
  const parsed = parseAnimationJSON(payload);
  assert.equal(parsed.frames.length, 17);
  assert.deepEqual(getLed(parsed.frames[0], 0), [255, 0, 0]);
  assert.deepEqual(getLed(parsed.frames[0], 1), [0, 255, 0]);
  assert.deepEqual(getLed(parsed.frames[0], 219), [255, 255, 0]);
  assert.deepEqual(getLed(parsed.frames[2], 23 * 20 + 7), [0, 255, 0]);
  assert.equal(payload.animation.layers, undefined);
});

test("render_animation validates input before writing output", async () => {
  const outputDir = tempDir();
  const toolkit = createToolkit({ outputDir, editorUrl: null });
  await assert.rejects(() => toolkit.callTool("render_animation", { frames: [] }), /non-empty/);
  await assert.rejects(
    () => toolkit.callTool("render_animation", { fps: 99, frames: [{}] }),
    /fps/,
  );
  await assert.rejects(
    () => toolkit.callTool("render_animation", { frames: [{ unknown: true }] }),
    /unknown property/,
  );
  await assert.rejects(
    () =>
      toolkit.callTool("render_animation", {
        frames: [{ leds: [{ index: 999, rgb: "red" }] }],
      }),
    /LED index/,
  );
  await assert.rejects(
    () =>
      toolkit.callTool("render_animation", {
        frames: [{ commands: [{ type: "circle", center: 0, radius: 0 }] }],
      }),
    /radius/,
  );
  await assert.rejects(
    () =>
      toolkit.callTool("render_animation", {
        frames: [{ commands: [{ type: "sparkle" }] }],
      }),
    /Unknown draw command/,
  );
  await assert.rejects(
    () => toolkit.callTool("render_animation", { frames: [{}], appendTextScroll: { text: "" } }),
    /non-empty/,
  );
  assert.deepEqual(fs.readdirSync(outputDir), []);
  await assert.rejects(() => toolkit.callTool("nope", {}), /Unknown tool/);
});

test("render_animation publishes one final preview through the editor live endpoint", async () => {
  const received = [];
  const stub = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ preview: null, activity: null }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/live") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        received.push(JSON.parse(body));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, clients: 1 }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const goodUrl = `http://127.0.0.1:${stub.address().port}`;
  const toolkit = createToolkit({
    outputDir: tempDir(),
    editorUrl: `http://127.0.0.1:9, ${goodUrl}`,
  });
  try {
    const result = await toolkit.callTool("render_animation", {
      name: "live",
      fps: 5,
      frames: [{ commands: [{ type: "fillAll", color: "red" }] }],
    });
    assert.deepEqual(
      received.map((event) =>
        event.type === "activity" ? `activity:${event.busy ? "busy" : "done"}` : event.type,
      ),
      ["activity:busy", "preview", "activity:done"],
    );
    assert.equal(received[1].tool, "render_animation");
    assert.equal(received[1].savedPath, result.path);
    assert.equal(received[1].frameCount, 1);
    assert.equal(received[1].geometry.leds.length, 480);
    assert.equal(result.livePublished, true);
    assert.equal(result.liveUrl, goodUrl);
    assert.match(result.message, /live preview published via/);
  } finally {
    await new Promise((resolve) => stub.close(resolve));
  }
});

test("concurrent render_animation calls publish in order without interleaving", async () => {
  const received = [];
  const stub = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ preview: null, activity: null }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/live") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        received.push(JSON.parse(body));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, clients: 0 }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const toolkit = createToolkit({
    outputDir: tempDir(),
    editorUrl: `http://127.0.0.1:${stub.address().port}`,
  });
  try {
    const [first, second] = await Promise.all([
      toolkit.callTool("render_animation", {
        name: "first",
        fps: 5,
        frames: [{ commands: [{ type: "fillAll", color: "red" }] }],
      }),
      toolkit.callTool("render_animation", {
        name: "second",
        fps: 5,
        frames: [{ commands: [{ type: "fillAll", color: "blue" }] }],
      }),
    ]);
    assert.match(first.path, /first\.json$/);
    assert.match(second.path, /second\.json$/);
    assert.deepEqual(
      received.map((event) =>
        event.type === "activity"
          ? `activity:${event.busy ? "busy" : "done"}:${event.message}`
          : `preview:${event.savedPath}`,
      ),
      [
        "activity:busy:Rendering animation…",
        `preview:${first.path}`,
        `activity:done:Rendered 1 frame(s) at 5 fps → ${first.path}`,
        "activity:busy:Rendering animation…",
        `preview:${second.path}`,
        `activity:done:Rendered 1 frame(s) at 5 fps → ${second.path}`,
      ],
    );
  } finally {
    await new Promise((resolve) => stub.close(resolve));
  }
});

test("render_animation reports when the live preview could not be published", async () => {
  const toolkit = createToolkit({ outputDir: tempDir(), editorUrl: null });
  const result = await toolkit.callTool("render_animation", {
    name: "offline",
    frames: [{ commands: [{ type: "pixel", index: 0, color: "red" }] }],
  });
  assert.equal(result.livePublished, false);
  assert.match(result.liveError, /disabled/i);
  assert.match(result.message, /live preview NOT published/);
  assert.equal(fs.existsSync(result.path), true);
});

function startServer(outputDir) {
  const child = spawn(process.execPath, [path.join(root, "mcp", "server.js")], {
    cwd: root,
    env: {
      ...process.env,
      HEXWEAVE_OUTPUT_DIR: outputDir,
      HEXWEAVE_EDITOR_URL: "http://127.0.0.1:9",
      HEXWEAVE_DISABLE_LIVE: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let stderr = "";
  const waiting = new Map();
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const resolve = waiting.get(message.id);
      if (resolve) {
        waiting.delete(message.id);
        resolve(message);
      }
    }
  });
  const request = (id, method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`Timed out waiting for ${method}. stderr: ${stderr}`));
      }, 5000);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`,
      );
    });
  const notify = (method, params) => {
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) })}\n`,
    );
  };
  const close = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once("exit", resolve);
      child.stdin.end();
      setTimeout(() => child.kill(), 1000).unref();
    });
  return { child, request, notify, close };
}

test("stdio MCP server handles initialize, tools/list, tools/call and errors", async () => {
  const outputDir = tempDir();
  const server = startServer(outputDir);
  try {
    const init = await server.request(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke", version: "1.0.0" },
    });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    assert.equal(init.result.serverInfo.name, "hexweave");
    assert.ok(init.result.capabilities.tools);
    server.notify("notifications/initialized");

    const ping = await server.request(2, "ping");
    assert.deepEqual(ping.result, {});

    const list = await server.request(3, "tools/list");
    assert.deepEqual(list.result.tools.map((tool) => tool.name), [
      "get_animation_format",
      "render_animation",
    ]);

    const rendered = await server.request(4, "tools/call", {
      name: "render_animation",
      arguments: {
        name: "proto",
        fps: 5,
        frames: [{ commands: [{ type: "pixel", index: 0, color: "red" }] }],
      },
    });
    assert.equal(rendered.result.isError, undefined);
    const info = JSON.parse(rendered.result.content[0].text);
    assert.equal(path.dirname(info.path), outputDir);
    assert.equal(fs.existsSync(info.path), true);
    const parsed = parseAnimationJSON(JSON.parse(fs.readFileSync(info.path, "utf8")));
    assert.equal(parsed.fps, 5);
    assert.deepEqual(getLed(parsed.frames[0], 0), [255, 0, 0]);

    const bad = await server.request(5, "tools/call", {
      name: "render_animation",
      arguments: { frames: [{ leds: [{ index: 999, rgb: "red" }] }] },
    });
    assert.equal(bad.result.isError, true);
    assert.match(bad.result.content[0].text, /LED index/);

    const unknown = await server.request(6, "does/not/exist");
    assert.equal(unknown.error.code, -32601);
  } finally {
    await server.close();
  }
});
