/**
 * Stateless local MCP tools for HexWeave. One batch render call builds,
 * validates, saves and optionally publishes a finished animation.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  fillConnectedRegion,
  ledsAlongLine,
  ledsInBox,
} from "../src/drawing.js";
import { createFrame, litCount, setLed } from "../src/frame.js";
import { matrix480Geometry, nearestLedPitch } from "../src/geometry.js";
import { encodeLiveSnapshot } from "../src/live-codec.js";
import { MAX_FRAMES, animationToJSON } from "../src/project.js";
import { computeView } from "../src/render.js";
import { drawTextOnFrame, generateTextScrollFrames } from "../src/text-draw.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUTPUT_DIR =
  process.env.HEXWEAVE_OUTPUT_DIR || path.join(ROOT, "hexweave-output");

function inContainer() {
  return ["/run/.containerenv", "/.dockerenv", "/run/podman-init"].some((marker) => {
    try {
      return fs.existsSync(marker);
    } catch {
      return false;
    }
  });
}

export function editorCandidates(configured = "", { container = inContainer() } = {}) {
  const list = [];
  const add = (value) => {
    if (typeof value !== "string") return;
    for (const part of value.split(",")) {
      const url = part.trim().replace(/\/+$/, "");
      if (url && !list.includes(url)) list.push(url);
    }
  };
  add(configured);
  add("http://127.0.0.1:5173");
  if (container) {
    add("http://host.containers.internal:5173");
    add("http://host.docker.internal:5173");
  }
  return list;
}

const COLOR_NAMES = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  orange: [255, 128, 0],
  purple: [160, 0, 255],
  pink: [255, 0, 128],
  cyan: [0, 255, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
};

const FONT_NAMES = ["auto", "classic", "mini", "block"];
const MAX_TEXT_LENGTH = 40;

function parseColor(value, label = "color") {
  if (value === undefined || value === null) return [255, 255, 255];
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (Object.hasOwn(COLOR_NAMES, text)) return [...COLOR_NAMES[text]];
    const six = /^#([0-9a-f]{6})$/.exec(text);
    if (six) {
      const hex = six[1];
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
    const three = /^#([0-9a-f]{3})$/.exec(text);
    if (three) {
      return three[1].split("").map((digit) => parseInt(digit + digit, 16));
    }
    throw new Error(
      `${label} must be an RGB array like [255, 0, 0], a hex color like "#ff0000", or a common color name.`,
    );
  }
  if (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255)
  ) {
    return [...value];
  }
  throw new Error(
    `${label} must be an RGB array like [255, 0, 0], a hex color like "#ff0000", or a common color name.`,
  );
}

function parseText(value, label = "text") {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string.`);
  }
  if (Array.from(value).length > MAX_TEXT_LENGTH) {
    throw new Error(`${label} must be at most ${MAX_TEXT_LENGTH} characters.`);
  }
  return value;
}

function parseTextStyle(args = {}) {
  const font = args.font === undefined ? "auto" : args.font;
  if (!FONT_NAMES.includes(font)) {
    throw new Error(`font must be one of: ${FONT_NAMES.join(", ")}.`);
  }
  const height = args.height === undefined ? 7 : args.height;
  if (!Number.isInteger(height) || height < 5 || height > 20) {
    throw new Error("height must be an integer from 5 to 20 (LED rows).");
  }
  const bold = args.bold === undefined ? false : args.bold;
  if (typeof bold !== "boolean") throw new Error("bold must be a boolean.");
  return { font, height, bold };
}

const COLOR_SCHEMA = {
  description:
    'Color as an RGB array [r, g, b] (0..255), hex string like "#ff0000", or a common color name.',
  anyOf: [
    { type: "array", items: { type: "integer", minimum: 0, maximum: 255 }, minItems: 3, maxItems: 3 },
    { type: "string" },
  ],
};

const TEXT_STYLE_PROPERTIES = {
  font: { type: "string", enum: FONT_NAMES, description: "Bitmap font. Default auto." },
  height: { type: "integer", minimum: 5, maximum: 20, description: "Height in LED rows. Default 7." },
  bold: { type: "boolean", description: "Bold text. Default false." },
};

const DRAW_COMMANDS_SCHEMA = {
  type: "array",
  description:
    "Draw commands applied in order: pixel, line, box, fill, fillAll, circle, clear.",
  items: {
    type: "object",
    properties: {
      type: { type: "string", enum: ["pixel", "line", "box", "fill", "fillAll", "circle", "clear"] },
      index: { type: "integer", minimum: 0, maximum: 479 },
      from: { type: "integer", minimum: 0, maximum: 479 },
      to: { type: "integer", minimum: 0, maximum: 479 },
      start: { type: "integer", minimum: 0, maximum: 479 },
      center: { type: "integer", minimum: 0, maximum: 479 },
      radius: { type: "number", minimum: 0.1, maximum: 50 },
      color: COLOR_SCHEMA,
    },
    required: ["type"],
  },
};

const FRAME_SCHEMA = {
  anyOf: [
    {
      type: "object",
      properties: {
        leds: {
          type: "array",
          items: {
            type: "object",
            properties: { index: { type: "integer", minimum: 0, maximum: 479 }, rgb: COLOR_SCHEMA },
            required: ["index"],
          },
        },
        commands: DRAW_COMMANDS_SCHEMA,
        text: { type: "string", maxLength: MAX_TEXT_LENGTH },
        start: { type: "integer", minimum: 0, maximum: 479 },
        color: COLOR_SCHEMA,
        ...TEXT_STYLE_PROPERTIES,
      },
    },
    { type: "null" },
  ],
};

const TOOLS = [
  {
    name: "get_animation_format",
    description: "Native HexWeave animation format, LED indexing, and render_animation command reference.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "render_animation",
    description:
      "Build a complete Matrix 480 animation from frame specs, validate, write native HexWeave JSON to the output folder, and publish one final live preview.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'File name without .json (default "animation").' },
        fps: { type: "number", minimum: 0.5, maximum: 30, description: "Playback speed. Default 10." },
        frames: {
          type: "array",
          minItems: 1,
          maxItems: MAX_FRAMES,
          items: FRAME_SCHEMA,
          description:
            "Frame specs in playback order. Each can set sparse leds, drawing commands, and stamped text; {} is a blank frame.",
        },
        appendTextScroll: {
          type: "object",
          description: "Optional scrolling text frames appended after frames.",
          properties: {
            text: { type: "string", maxLength: MAX_TEXT_LENGTH },
            direction: { type: "string", enum: ["left", "right"] },
            speed: { type: "integer", minimum: 1, maximum: 5 },
            color: COLOR_SCHEMA,
            ...TEXT_STYLE_PROPERTIES,
          },
          required: ["text"],
          additionalProperties: false,
        },
      },
      required: ["frames"],
      additionalProperties: false,
    },
  },
];

function requireLedIndex(value, label, leds) {
  if (!Number.isInteger(value) || value < 0 || value >= leds.length) {
    throw new Error(`${label} must be an LED index from 0 to ${leds.length - 1}.`);
  }
  return value;
}

function applyDrawCommand(frame, command, geometry, leds, cached) {
  if (!command || typeof command !== "object") throw new Error("Each draw command must be an object.");
  const type = command.type;
  if (type === "clear") {
    frame.fill(0);
    return;
  }
  const color = parseColor(command.color, `${type || "command"} color`);
  if (type === "pixel") {
    setLed(frame, requireLedIndex(command.index, "index", leds), color);
  } else if (type === "line") {
    const from = requireLedIndex(command.from, "from", leds);
    const to = requireLedIndex(command.to, "to", leds);
    if (!cached.view) cached.view = computeView(leds, 900, 900, 56, 1);
    for (const index of ledsAlongLine(geometry, cached.view, from, to)) setLed(frame, index, color);
  } else if (type === "box") {
    const from = requireLedIndex(command.from, "from", leds);
    const to = requireLedIndex(command.to, "to", leds);
    for (const index of ledsInBox(geometry, from, to)) setLed(frame, index, color);
  } else if (type === "fill") {
    fillConnectedRegion(frame, leds, requireLedIndex(command.start, "start", leds), color);
  } else if (type === "fillAll") {
    for (const led of leds) setLed(frame, led.index, color);
  } else if (type === "circle") {
    const center = leds[requireLedIndex(command.center, "center", leds)];
    const radius = command.radius === undefined ? 1 : command.radius;
    if (typeof radius !== "number" || !Number.isFinite(radius) || radius <= 0 || radius > 50) {
      throw new Error("radius must be a positive number no larger than 50 LED cells.");
    }
    if (cached.pitch === undefined) cached.pitch = nearestLedPitch(leds);
    const limit = radius * cached.pitch + 1e-6;
    for (const led of leds) {
      if (Math.hypot(led.x - center.x, led.y - center.y) <= limit) setLed(frame, led.index, color);
    }
  } else {
    throw new Error(`Unknown draw command type: ${type}.`);
  }
}

function renderFrame(spec, geometry, frameCount) {
  const leds = geometry.leds;
  const frame = createFrame(leds.length);
  if (spec === null || spec === undefined) return frame;
  if (typeof spec !== "object" || Array.isArray(spec)) {
    throw new Error(`Frame ${frameCount} must be an object or null.`);
  }
  const allowed = new Set(["leds", "commands", "text", "start", "color", "font", "height", "bold"]);
  for (const key of Object.keys(spec)) {
    if (!allowed.has(key)) throw new Error(`Frame ${frameCount} has unknown property: ${key}.`);
  }
  if (spec.leds !== undefined) {
    if (!Array.isArray(spec.leds)) throw new Error(`Frame ${frameCount} leds must be an array.`);
    for (const entry of spec.leds) {
      if (!entry || typeof entry !== "object") {
        throw new Error(`Frame ${frameCount} LED entry must be an object.`);
      }
      const index = requireLedIndex(entry.index, "LED index", leds);
      setLed(frame, index, parseColor(entry.rgb, `LED ${index} rgb`));
    }
  }
  const cached = {};
  if (spec.commands !== undefined) {
    if (!Array.isArray(spec.commands)) throw new Error(`Frame ${frameCount} commands must be an array.`);
    for (const command of spec.commands) applyDrawCommand(frame, command, geometry, leds, cached);
  }
  if (spec.text !== undefined) {
    const text = parseText(spec.text);
    const start = spec.start === undefined ? 0 : requireLedIndex(spec.start, "start", leds);
    const color = parseColor(spec.color, "text color");
    const style = parseTextStyle(spec);
    drawTextOnFrame(frame, geometry, text, { color, startIndex: start, ...style });
  }
  return frame;
}

function safeFilename(name) {
  const rawName = typeof name === "string" && name.trim() ? name.trim() : "animation";
  const base =
    rawName
      .replace(/\.json$/i, "")
      .replace(/[^a-zA-Z0-9._ -]/g, "-")
      .slice(0, 80) || "animation";
  return `${base}.json`;
}

export function createToolkit({
  outputDir = DEFAULT_OUTPUT_DIR,
  editorUrl,
  container = inContainer(),
} = {}) {
  const liveDisabled = editorUrl === null || process.env.HEXWEAVE_DISABLE_LIVE === "1";
  const configuredUrl =
    editorUrl !== undefined ? editorUrl : process.env.HEXWEAVE_EDITOR_URL || "";
  const candidates = liveDisabled ? [] : editorCandidates(configuredUrl, { container });
  const PROBE_COOLDOWN_MS = 750;
  const MAX_PROBE_COOLDOWN_MS = 30000;
  const LIVE_TIMEOUT_MS = 3000;
  let activeEditorUrl = null;
  let nextProbeAt = 0;
  let failedProbeCount = 0;

  async function discardBody(response) {
    try {
      await response?.body?.cancel?.();
    } catch {
      // The response is already closed or has no cancellable body.
    }
  }

  async function probeEditor(base) {
    try {
      const response = await fetch(`${base}/api/state`, {
        method: "GET",
        signal: AbortSignal.timeout(350),
      });
      await discardBody(response);
      return response.ok;
    } catch {
      return false;
    }
  }

  async function resolveEditorUrl() {
    if (activeEditorUrl) return activeEditorUrl;
    if (Date.now() < nextProbeAt) return null;
    for (const candidate of candidates) {
      if (await probeEditor(candidate)) {
        activeEditorUrl = candidate;
        failedProbeCount = 0;
        nextProbeAt = 0;
        return candidate;
      }
    }
    failedProbeCount += 1;
    nextProbeAt =
      Date.now() +
      Math.min(MAX_PROBE_COOLDOWN_MS, PROBE_COOLDOWN_MS * 2 ** Math.min(failedProbeCount - 1, 5));
    return null;
  }

  async function publishLive(event) {
    if (!candidates.length) return { ok: false, error: "Live preview is disabled." };
    let lastError = `No HexWeave server reachable at ${candidates.join(", ")}.`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const base = await resolveEditorUrl();
      if (!base) return { ok: false, error: lastError };
      try {
        const response = await fetch(`${base}/api/live`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
        });
        if (response.ok) {
          await discardBody(response);
          return { ok: true, url: base };
        }
        await discardBody(response);
        lastError = `Live preview request to ${base} failed (HTTP ${response.status}).`;
        activeEditorUrl = null;
        nextProbeAt = 0;
      } catch (error) {
        lastError =
          error?.name === "TimeoutError"
            ? `Live preview publish to ${base} timed out after ${LIVE_TIMEOUT_MS} ms.`
            : `Live preview publish to ${base} failed: ${error?.message ?? String(error)}.`;
        activeEditorUrl = null;
        nextProbeAt = 0;
      }
    }
    return { ok: false, error: lastError };
  }

  async function publishRender(geometry, fps, frames, savedPath) {
    try {
      const snapshot = encodeLiveSnapshot({
        geometry,
        fps,
        frames,
        savedPath,
        tool: "render_animation",
      });
      return await publishLive({ type: "preview", ...snapshot });
    } catch (error) {
      return { ok: false, error: `Could not encode live preview: ${error?.message ?? String(error)}` };
    }
  }

  const handlers = {
    get_animation_format() {
      return `# HexWeave native animation format (v1)

Geometry: Matrix 480 = 480 addressable LEDs (24 strings × 20 positions, hardware index 0..479).
Animation: flat ordered frames + fps, looped.

Native JSON:
{
  "format": "hexweave", "version": 1,
  "geometry": { "name": "twinkly-matrix-480", "leds": [ { "index": 0, "string": 0, "positionInString": 0, "x": 55, "y": 112.051 }, ...480 ] },
  "animation": { "fps": 10, "frameCount": 2, "frames": [ { "leds": [ { "index": 0, "rgb": [255,0,0] }, ...480 ] }, ... ] }
}

Use render_animation({ name, fps, frames, appendTextScroll? }) to build and save an animation in one call.
Each frame spec may contain:
- leds: sparse [{ index: 0..479, rgb: [r,g,b] | "#rrggbb" | "red" }]
- commands: pixel, line(from,to), box(from,to), fill(start), fillAll, circle(center,radius), clear; each takes color
- text + optional start, color, font ("auto"|"classic"|"mini"|"block"), height (5..20), bold
An empty object {} is one blank frame; null is also allowed.
appendTextScroll: { text, direction: "left"|"right", speed: 1..5, color, font, height, bold } appends scrolling text frames.
The call writes a native JSON file to the output folder and publishes one final live preview snapshot.`;
    },

    render_animation(args = {}) {
      const fps = args.fps === undefined ? 10 : args.fps;
      if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 0.5 || fps > 30) {
        throw new Error("fps must be a number from 0.5 to 30.");
      }
      if (!Array.isArray(args.frames) || args.frames.length === 0) {
        throw new Error("frames must be a non-empty array.");
      }
      if (args.frames.length > MAX_FRAMES) {
        throw new Error(`frames must contain at most ${MAX_FRAMES} frames.`);
      }
      if (args.appendTextScroll !== undefined) {
        if (!args.appendTextScroll || typeof args.appendTextScroll !== "object") {
          throw new Error("appendTextScroll must be an object.");
        }
        for (const key of Object.keys(args.appendTextScroll)) {
          if (!["text", "direction", "speed", "color", "font", "height", "bold"].includes(key)) {
            throw new Error(`appendTextScroll has unknown property: ${key}.`);
          }
        }
      }
      const geometry = matrix480Geometry();
      const frames = args.frames.map((spec, index) => renderFrame(spec, geometry, index));
      if (args.appendTextScroll) {
        const scroll = args.appendTextScroll;
        const text = parseText(scroll.text);
        const direction = scroll.direction === undefined ? "left" : scroll.direction;
        if (direction !== "left" && direction !== "right") {
          throw new Error('direction must be "left" or "right".');
        }
        const speed = scroll.speed === undefined ? 2 : scroll.speed;
        if (!Number.isInteger(speed) || speed < 1 || speed > 5) {
          throw new Error("speed must be an integer from 1 to 5 (LED cells per frame).");
        }
        const color = parseColor(scroll.color, "text color");
        const style = parseTextStyle(scroll);
        const generated = generateTextScrollFrames(geometry, text, {
          color,
          direction,
          speed,
          maxFrames: MAX_FRAMES - frames.length,
          ...style,
        });
        frames.push(...generated);
      }
      const payload = animationToJSON(frames, geometry, { fps });
      const filename = safeFilename(args.name);
      fs.mkdirSync(outputDir, { recursive: true });
      const filePath = path.join(outputDir, filename);
      const json = JSON.stringify(payload, null, 2);
      const temporaryPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        fs.writeFileSync(temporaryPath, json, "utf8");
        fs.renameSync(temporaryPath, filePath);
      } catch (error) {
        try {
          fs.unlinkSync(temporaryPath);
        } catch {
          // The temporary file may not exist if the write failed before creating it.
        }
        throw error;
      }
      return {
        path: filePath,
        fps,
        ledCount: geometry.leds.length,
        frameCount: frames.length,
        durationSeconds: Math.round((frames.length / fps) * 1000) / 1000,
        litPerFrame: frames.map((frame) => litCount(frame)),
        bytes: Buffer.byteLength(json),
        frames,
        geometry,
        message: `Rendered ${frames.length} frame(s) at ${fps} fps → ${filePath}`,
      };
    },
  };

  let renderChain = Promise.resolve();

  async function callTool(name, args = {}) {
    const handler = handlers[name];
    if (!handler) throw new Error(`Unknown tool: ${name}`);
    const execute = async () => {
      if (name === "render_animation") {
        await publishLive({ type: "activity", busy: true, tool: name, message: "Rendering animation…" });
      }
      try {
        const output = handler(args ?? {});
        if (name === "render_animation") {
          const live = await publishRender(output.geometry, output.fps, output.frames, output.path);
          await publishLive({
            type: "activity",
            busy: false,
            tool: name,
            message: output.message,
          });
          const { frames, geometry, message: renderMessage, ...result } = output;
          const liveMessage = live.ok
            ? `live preview published via ${live.url}`
            : `live preview NOT published: ${live.error}`;
          return {
            ...result,
            message: `${renderMessage}; ${liveMessage}`,
            livePublished: live.ok,
            ...(live.url ? { liveUrl: live.url } : {}),
            ...(live.error ? { liveError: live.error } : {}),
          };
        }
        return output;
      } catch (error) {
        if (name === "render_animation") {
          await publishLive({
            type: "activity",
            busy: false,
            tool: name,
            error: true,
            message: `Error: ${error?.message ?? String(error)}`,
          });
        }
        throw error;
      }
    };
    if (name !== "render_animation") return execute();
    const result = renderChain.then(execute);
    renderChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  return { listTools: () => TOOLS, callTool };
}
