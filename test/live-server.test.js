import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createToolkit } from "../mcp/tools.js";
import { getLed, litCount } from "../src/frame.js";
import { decodeLiveSnapshot } from "../src/live-codec.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hexweave-live-"));
}

function startServer(envOverrides = {}) {
  const child = spawn(process.execPath, [path.join(root, "serve.js")], {
    cwd: root,
    env: { ...process.env, PORT: "0", ...envOverrides },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`serve.js did not start. Output: ${output}`)), 5000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = /HexWeave running at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve({ baseUrl: match[1], output });
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`serve.js exited early (${code}). Output: ${output}`));
    });
  });
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once("exit", resolve);
      child.kill();
    });
  return { ready, stop, output: () => output };
}


function requestWithHost(url, host) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { headers: { Host: host } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

async function openSse(url) {
  const controller = new AbortController();
  const response = await fetch(url, {
    signal: controller.signal,
    headers: { Accept: "text/event-stream" },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  const waiters = [];
  let buffer = "";
  let ended = false;
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n");
          if (!data) continue;
          const event = JSON.parse(data);
          events.push(event);
          for (const waiter of [...waiters]) {
            if (waiter.predicate(event)) {
              waiters.splice(waiters.indexOf(waiter), 1);
              waiter.resolve(event);
            }
          }
        }
      }
    } catch {
      // Connection closed (aborted by close() or server stopped).
    } finally {
      ended = true;
    }
  })();
  pump.catch(() => {});
  const waitFor = (predicate, fromIndex = 0, timeoutMs = 4000) => {
    const existing = events.slice(fromIndex).find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate: (event) => events.length > fromIndex && predicate(event),
        resolve: (event) => {
          clearTimeout(timer);
          resolve(event);
        },
      };
      const timer = setTimeout(() => {
        const position = waiters.indexOf(waiter);
        if (position >= 0) waiters.splice(position, 1);
        reject(new Error(`Timed out waiting for SSE event. Saw: ${JSON.stringify(events.slice(-4))}`));
      }, timeoutMs);
      waiters.push(waiter);
    });
  };
  return {
    events,
    waitFor,
    close() {
      controller.abort();
      return pump.catch(() => {});
    },
    get ended() {
      return ended;
    },
  };
}

test("serve.js serves /live and relays one-shot render events with replay", async () => {
  const server = startServer();
  try {
    const { baseUrl } = await server.ready;
    assert.equal((await fetch(`${baseUrl}/`)).status, 200);
    const live = await fetch(`${baseUrl}/live`);
    assert.equal(live.status, 200);
    const html = await live.text();
    assert.match(html, /id="apply-to-editor"/);
    assert.match(html, /src="\/src\/live\.js"/);
    assert.match(server.output(), /Live preview: http:\/\/127\.0\.0\.1:\d+\/live/);

    const badType = await fetch(`${baseUrl}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "nope" }),
    });
    assert.equal(badType.status, 400);
    const badJson = await fetch(`${baseUrl}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json",
    });
    assert.equal(badJson.status, 400);
    const wrongContentType = await fetch(`${baseUrl}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ type: "preview" }),
    });
    assert.equal(wrongContentType.status, 415);
    const foreignOrigin = await fetch(`${baseUrl}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ type: "preview" }),
    });
    assert.equal(foreignOrigin.status, 403);
    assert.equal((await fetch(`${baseUrl}/api/unknown`)).status, 404);

    const sse = await openSse(`${baseUrl}/api/events`);
    const outputDir = tempDir();
    const toolkit = createToolkit({ outputDir, editorUrl: baseUrl });

    const mark = sse.events.length;
    const rendered = await toolkit.callTool("render_animation", {
      name: "live-demo",
      fps: 8,
      frames: [
        { commands: [{ type: "fillAll", color: "red" }] },
        {},
      ],
    });
    const previewEvent = await sse.waitFor(
      (event) => event.type === "preview" && event.savedPath === rendered.path,
      mark,
    );
    const doneEvent = await sse.waitFor(
      (event) => event.type === "activity" && event.busy === false && event.tool === "render_animation",
      mark,
    );
    assert.match(doneEvent.message, /^Rendered 2 frame\(s\) at 8 fps/);
    const decoded = decodeLiveSnapshot(previewEvent);
    assert.equal(decoded.fps, 8);
    assert.equal(decoded.frames.length, 2);
    assert.equal(litCount(decoded.frames[0]), 480);
    assert.deepEqual(getLed(decoded.frames[0], 0), [255, 0, 0]);
    assert.equal(litCount(decoded.frames[1]), 0);
    assert.equal(fs.existsSync(rendered.path), true);
    assert.equal(previewEvent.tool, "render_animation");

    // A failed render emits an error activity and does not replace the last preview.
    const failMark = sse.events.length;
    await assert.rejects(
      () => toolkit.callTool("render_animation", { frames: [{ leds: [{ index: 999, rgb: "red" }] }] }),
      /LED index/,
    );
    const errorEvent = await sse.waitFor(
      (event) => event.type === "activity" && event.tool === "render_animation" && event.error === true,
      failMark,
    );
    assert.match(errorEvent.message, /LED index/);
    assert.equal(
      sse.events.slice(failMark).some((event) => event.type === "preview"),
      false,
    );

    const replay = await openSse(`${baseUrl}/api/events`);
    const replayedPreview = await replay.waitFor(
      (event) => event.type === "preview" && event.savedPath === rendered.path,
    );
    assert.equal(replayedPreview.frameCount, 2);
    const replayedActivity = await replay.waitFor((event) => event.type === "activity");
    assert.equal(replayedActivity.error, true);
    await replay.close();
    await sse.close();
  } finally {
    await server.stop();
  }
});

test("serve.js expires a stuck busy activity after the timeout", async () => {
  const server = startServer({ HEXWEAVE_BUSY_TIMEOUT_MS: "50" });
  try {
    const { baseUrl } = await server.ready;
    const sse = await openSse(`${baseUrl}/api/events`);
    const start = sse.events.length;
    const response = await fetch(`${baseUrl}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "activity", busy: true, message: "Rendering…" }),
    });
    assert.equal(response.status, 200);
    const timedOut = await sse.waitFor(
      (event) => event.type === "activity" && event.busy === false,
      start,
    );
    assert.match(timedOut.message, /timed out/);
    assert.equal(timedOut.error, true);
    const state = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(state.activity.busy, false);
    await sse.close();
  } finally {
    await server.stop();
  }
});

test("serve.js exposes Twinkly check/push routes and the Export controller UI", async () => {
  const server = startServer();
  try {
    const { baseUrl } = await server.ready;
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /id="twinkly-host"/);
    assert.match(html, /id="twinkly-push"/);
    assert.match(html, /id="twinkly-layout"/);
    assert.match(html, /data-widget="twinkly"/);
    assert.doesNotMatch(html, /id="layout-columns"/);
    assert.match(html, /id="twinkly-status"/);
    assert.match(html, /class="topbar-file"/);
    assert.match(html, /id="animation-file"/);
    assert.match(html, /id="export-json"/);
    assert.match(html, /id="twinkly-color-profile"/);
    assert.match(html, /id="manual-profile-details"/);
    assert.match(html, /id="manual-gamma-r"/);
    assert.match(html, /id="manual-saturation-weighted"/);
    assert.match(html, /id="manual-profile-preview"/);
    assert.match(html, /id="geometry-status"/);
    const calibrate = await fetch(`${baseUrl}/calibrate`);
    assert.equal(calibrate.status, 404);
    assert.match(html, /id="geometry-header-badge"/);
    assert.match(html, /id="geometry-active-title"/);
    assert.match(html, /id="reset-geometry"/);

    let response = await fetch(`${baseUrl}/api/twinkly/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json",
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);

    response = await fetch(`${baseUrl}/api/twinkly/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: "http://192.168.1.2" }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /IPv4 address/);

    response = await fetch(`${baseUrl}/api/twinkly/layout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: "not-an-ip" }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /IPv4 address/);

    response = await fetch(
      `${baseUrl}/api/twinkly/push?host=bad&fps=10&ledCount=480`,
      { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: "x" },
    );
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /IPv4 address/);

    response = await fetch(`${baseUrl}/api/twinkly/check`);
    assert.equal(response.status, 404);
  } finally {
    await server.stop();
  }
});

test("serve.js rejects API requests with an unapproved Host header", async () => {
  const server = startServer();
  try {
    const { baseUrl } = await server.ready;
    const port = new URL(baseUrl).port;
    const rejected = await requestWithHost(`${baseUrl}/api/state`, "evil.example:5173");
    assert.equal(rejected.status, 403);
    assert.match(rejected.body, /Host is not allowed/);
    const allowed = await requestWithHost(`${baseUrl}/api/state`, `127.0.0.1:${port}`);
    assert.equal(allowed.status, 200);
  } finally {
    await server.stop();
  }
});

test("serve.js blocks repository files and survives an aborted live POST", async () => {
  const server = startServer();
  try {
    const { baseUrl } = await server.ready;
    for (const pathname of ["/.git/config", "/opencode.json", "/package.json"]) {
      const response = await fetch(`${baseUrl}${pathname}`);
      assert.equal(response.status, 404, pathname);
    }
    const appAsset = await fetch(`${baseUrl}/src/live.js`);
    assert.equal(appAsset.status, 200);
    const favicon = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favicon.status, 200);
    assert.match(favicon.headers.get("content-type"), /image\/x-icon/);
    const logo = await fetch(`${baseUrl}/logo-192.png`);
    assert.equal(logo.status, 200);
    assert.match(logo.headers.get("content-type"), /image\/png/);

    const port = Number(new URL(baseUrl).port);
    await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.write(
          "POST /api/live HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000000\r\n\r\n{\"type\":\"preview\",",
        );
        setTimeout(() => {
          socket.destroy();
          resolve();
        }, 50);
      });
      socket.on("error", resolve);
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const state = await fetch(`${baseUrl}/api/state`);
    assert.equal(state.status, 200);
  } finally {
    await server.stop();
  }
});

test("MCP toolkit probes candidates and uses the first reachable editor URL", async () => {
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
  const goodUrl = `http://127.0.0.1:${stub.address().port}`;
  const toolkit = createToolkit({
    outputDir: tempDir(),
    editorUrl: `http://127.0.0.1:9, ${goodUrl}`,
  });
  try {
    const first = await toolkit.callTool("render_animation", {
      name: "first",
      fps: 5,
      frames: [{ commands: [{ type: "fillAll", color: "red" }] }],
    });
    assert.deepEqual(
      received.map((event) =>
        event.type === "activity" ? `activity:${event.busy ? "busy" : "done"}` : event.type,
      ),
      ["activity:busy", "preview", "activity:done"],
    );
    assert.equal(received[1].frameCount, 1);
    assert.equal(received[1].tool, "render_animation");
    assert.equal(received[1].savedPath, first.path);

    const second = await toolkit.callTool("render_animation", {
      name: "second",
      fps: 6,
      frames: [{ commands: [{ type: "pixel", index: 0, color: "blue" }] }],
    });
    const secondEvents = received.slice(3);
    assert.equal(secondEvents.length, 3, "second render reuses the remembered editor URL");
    assert.equal(secondEvents[1].tool, "render_animation");
    assert.equal(secondEvents[1].savedPath, second.path);
    assert.equal(secondEvents[1].frameCount, 1);
  } finally {
    await new Promise((resolve) => stub.close(resolve));
  }
});
