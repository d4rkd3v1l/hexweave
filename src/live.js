/**
 * Read-only live preview page for /live. Receives MCP push events over SSE and
 * renders them without touching the editor tab. "Apply to editor" sends the
 * current snapshot over BroadcastChannel; the editor tab decides to replace
 * its frames (with one undo step) and acknowledges.
 */

import { geometriesEquivalent } from "./geometry.js";
import { decodeLiveSnapshot } from "./live-codec.js";
import { computeView, drawScene } from "./render.js";

const CHANNEL_NAME = "hexweave-live";

const $ = (id) => document.querySelector(`#${id}`);
const canvas = $("live-canvas");
const ctx = canvas.getContext("2d");
const statusElement = $("live-status");
const dot = $("live-dot");
const applyButton = $("apply-to-editor");
const playButton = $("live-play");
const prevButton = $("live-prev");
const nextButton = $("live-next");
const frameLabel = $("live-frame-label");
const metaLabel = $("live-meta");
const strip = $("live-strip");

let geometry = null;
let fps = 10;
let frames = [];
let frameIndex = 0;
let view = null;
let playing = true;
let rafId = 0;
let lastTimestamp = 0;
let accumulator = 0;
let savedPath = null;
let stripCount = -1;
let stripGeometry = null;
let stripActive = -1;
let stripScrollFrame = 0;
let applyRequestId = 0;
let pendingApply = 0;
let busy = false;
let thumbsDirty = false;
let currentHubId = "";
let lastPreviewSeq = 0;
let lastActivitySeq = 0;
let channel = null;
let pollFailureShown = false;
let pollTimer = 0;

function reportError(error) {
  const message = error && error.message ? error.message : String(error);
  if (typeof window.__hexweaveLiveError === "function") {
    window.__hexweaveLiveError(message);
    return;
  }
  setStatus(`Live preview error: ${message}`, "error");
}

function setStatus(message, state = "") {
  statusElement.textContent = message;
  statusElement.title = message;
  dot.className = `live-dot${state ? ` is-${state}` : ""}`;
}

function fitView() {
  if (!geometry) return;
  view = computeView(geometry.leds, canvas.width, canvas.height, 56, 1);
}

function updateFrameLabel() {
  if (!frames.length) {
    frameLabel.textContent = "No frames yet";
    metaLabel.textContent = "";
    return;
  }
  frameLabel.textContent = `Frame ${frameIndex + 1} / ${frames.length} · ${(frames.length / fps).toFixed(
    2,
  )} s at ${fps} fps`;
  metaLabel.textContent = savedPath ? `Last saved: ${savedPath}` : "";
}

function drawThumbnail(index) {
  const button = strip.children[index];
  if (!button || !frames[index]) return;
  const thumb = button.children[0];
  if (!thumb || typeof thumb.getContext !== "function") return;
  if (thumb.width !== 160 || thumb.height !== 160) {
    thumb.width = 160;
    thumb.height = 160;
  }
  const thumbCtx = thumb.getContext("2d");
  if (!thumbCtx) return;
  const thumbView = computeView(geometry.leds, thumb.width, thumb.height, 12, 0.6);
  drawScene(thumbCtx, geometry, frames[index], null, thumbView, {
    brightness: 1,
    glow: false,
  });
}

function rebuildStrip() {
  strip.innerHTML = "";
  stripCount = frames.length;
  stripGeometry = geometry;
  stripActive = -1;
  for (let index = 0; index < frames.length; index++) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "frame-thumb";
    button.title = `Frame ${index + 1}`;
    button.setAttribute("aria-label", `Show frame ${index + 1}`);
    const thumb = document.createElement("canvas");
    thumb.width = 1;
    thumb.height = 1;
    button.append(thumb);
    const number = document.createElement("span");
    number.className = "frame-number";
    number.textContent = String(index + 1);
    button.append(number);
    button.addEventListener("click", () => {
      frameIndex = index;
      render();
    });
    strip.append(button);
  }
  drawVisibleThumbnails();
}

function drawVisibleThumbnails(force = false) {
  if (!frames.length || typeof strip.getBoundingClientRect !== "function") return;
  const stripRect = strip.getBoundingClientRect();
  for (let index = 0; index < strip.children.length; index++) {
    const rect = strip.children[index].getBoundingClientRect();
    if (
      rect.right >= stripRect.left &&
      rect.left <= stripRect.right &&
      rect.bottom >= stripRect.top &&
      rect.top <= stripRect.bottom
    ) {
      const thumb = strip.children[index].children[0];
      if (force || thumb?.width !== 160 || thumb?.height !== 160) drawThumbnail(index);
    }
  }
}

function renderStrip() {
  if (
    stripCount !== frames.length ||
    !geometriesEquivalent(stripGeometry, geometry)
  ) {
    rebuildStrip();
    thumbsDirty = false;
  } else if (thumbsDirty) {
    for (const button of strip.children) {
      const thumb = button.children[0];
      if (thumb) {
        thumb.width = 1;
        thumb.height = 1;
      }
    }
    drawVisibleThumbnails(true);
    drawThumbnail(frameIndex);
    thumbsDirty = false;
  }
  if (stripActive !== frameIndex) {
    const previous = strip.children[stripActive];
    previous?.classList.remove("active");
    previous?.setAttribute("aria-current", "false");
    const next = strip.children[frameIndex];
    next?.classList.add("active");
    next?.setAttribute("aria-current", "true");
    stripActive = frameIndex;
  }
}

function render() {
  if (!frames.length || !geometry) {
    updateFrameLabel();
    prevButton.disabled = true;
    nextButton.disabled = true;
    playButton.disabled = true;
    return;
  }
  drawScene(ctx, geometry, frames[frameIndex], null, view, { brightness: 1, glow: false });
  prevButton.disabled = frames.length < 2;
  nextButton.disabled = frames.length < 2;
  playButton.disabled = frames.length < 2;
  updateFrameLabel();
  renderStrip();
  if (playing && !busy && frames.length >= 2 && !rafId) {
    lastTimestamp = 0;
    accumulator = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function startTickLoop() {
  if (playing && !busy && frames.length >= 2 && !rafId) {
    lastTimestamp = 0;
    accumulator = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function setPlaying(value) {
  playing = value;
  playButton.setAttribute?.("aria-label", playing ? "Pause" : "Play");
  playButton.title = playing ? "Pause" : "Play";
  playButton.classList[playing ? "add" : "remove"]("is-playing");
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  startTickLoop();
}

function tick(timestamp) {
  if (!playing || busy || frames.length < 2) {
    rafId = 0;
    return;
  }
  if (!lastTimestamp) {
    lastTimestamp = timestamp;
    rafId = requestAnimationFrame(tick);
    return;
  }
  const elapsed = Math.min(Math.max(0, timestamp - lastTimestamp), 1000);
  lastTimestamp = timestamp;
  accumulator += elapsed;
  const interval = 1000 / fps;
  let advanced = false;
  while (accumulator >= interval) {
    accumulator -= interval;
    frameIndex = (frameIndex + 1) % frames.length;
    advanced = true;
  }
  if (advanced) render();
  rafId = requestAnimationFrame(tick);
}

function applyPreview(payload) {
  let decoded;
  try {
    decoded = decodeLiveSnapshot(payload);
  } catch (error) {
    setStatus(`Invalid live preview: ${error.message}`, "error");
    return;
  }
  const firstLoad = frames.length === 0;
  const resetFrame = ["render_animation"].includes(decoded.tool);
  geometry = decoded.geometry;
  fps = decoded.fps;
  frames = decoded.frames;
  if (Number.isInteger(payload.focusFrame) && payload.focusFrame >= 0 && payload.focusFrame < frames.length) {
    frameIndex = payload.focusFrame;
  } else if (resetFrame || firstLoad) {
    frameIndex = 0;
  } else {
    frameIndex = Math.min(frameIndex, frames.length - 1);
  }
  if (decoded.savedPath) savedPath = decoded.savedPath;
  else if (decoded.tool === "render_animation") {
    savedPath = null;
  }
  fitView();
  applyButton.disabled = false;
  thumbsDirty = true;
  render();
  if (firstLoad && !busy) {
    setStatus(`Loaded ${frames.length} frame${frames.length === 1 ? "" : "s"} at ${fps} fps.`, "live");
  }
}

function handleEvent(payload) {
  if (!payload || typeof payload !== "object") return;
  if (typeof payload.hubId === "string") {
    if (payload.hubId !== currentHubId) {
      currentHubId = payload.hubId;
      lastPreviewSeq = 0;
      lastActivitySeq = 0;
    }
    if (Number.isInteger(payload.seq)) {
      if (payload.type === "preview") {
        if (payload.seq <= lastPreviewSeq) return;
        lastPreviewSeq = payload.seq;
      } else if (payload.type === "activity") {
        if (payload.seq <= lastActivitySeq) return;
        lastActivitySeq = payload.seq;
      }
    }
  }
  if (payload.type === "preview") {
    applyPreview(payload);
  } else if (payload.type === "activity") {
    const message = typeof payload.message === "string" && payload.message ? payload.message : "AI activity";
    if (payload.busy) {
      busy = true;
      setStatus(`AI: ${message}`, "busy");
    } else {
      busy = false;
      if (payload.error) setStatus(`AI: ${message}`, "error");
      else setStatus(`AI: ${message}`, "live");
      startTickLoop();
    }
  }
}

async function syncState() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (!response.ok) throw new Error(`/api/state returned ${response.status}`);
    const state = await response.json();
    pollFailureShown = false;
    if (state?.preview) handleEvent(state.preview);
    if (state?.activity) handleEvent(state.activity);
  } catch (error) {
    if (!pollFailureShown) {
      pollFailureShown = true;
      setStatus(`Cannot reach HexWeave server (${error.message}). Retrying…`, "error");
    }
  }
}

function startPolling() {
  if (pollTimer) return;
  syncState();
  pollTimer = setInterval(syncState, 1500);
  try {
    pollTimer?.unref?.();
  } catch {
    // Browser timer ids are plain numbers; nothing to unref.
  }
}

function stopPolling() {
  if (!pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = 0;
}

function startEventSource() {
  if (typeof EventSource !== "function") {
    setStatus("Live stream not supported here — polling for updates…");
    startPolling();
    return;
  }
  let source;
  try {
    source = new EventSource("/api/events");
  } catch (error) {
    reportError(`Live stream failed (${error.message}); polling for updates.`);
    startPolling();
    return;
  }
  source.onopen = () => {
    stopPolling();
    if (!busy) {
      if (!frames.length) setStatus("Connected — waiting for AI activity…");
      else setStatus("Live connection ready.", "live");
    }
  };
  source.onmessage = (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    handleEvent(payload);
  };
  source.onerror = () => {
    setStatus("Live stream interrupted — polling for updates…", frames.length ? "live" : "error");
    startPolling();
  };
}

strip.addEventListener("scroll", () => {
  if (thumbsDirty || stripScrollFrame) return;
  const run = () => {
    stripScrollFrame = 0;
    drawVisibleThumbnails();
  };
  if (typeof requestAnimationFrame === "function") stripScrollFrame = requestAnimationFrame(run);
  else run();
});

playButton.addEventListener("click", () => setPlaying(!playing));
prevButton.addEventListener("click", () => {
  if (!frames.length) return;
  frameIndex = (frameIndex - 1 + frames.length) % frames.length;
  render();
});
nextButton.addEventListener("click", () => {
  if (!frames.length) return;
  frameIndex = (frameIndex + 1) % frames.length;
  render();
});

function onChannelMessage(event) {
  const message = event.data;
  if (!message || message.type !== "applied") return;
  if (pendingApply && message.requestId !== pendingApply) return;
  pendingApply = 0;
  if (message.ok) {
    setStatus(
      `Applied to editor (${message.frameCount} frame${message.frameCount === 1 ? "" : "s"}) — Undo there to revert.`,
      "live",
    );
  } else {
    setStatus(`Editor could not apply: ${message.error ?? "unknown error"}`, "error");
  }
}

function getChannel() {
  if (channel) return channel;
  if (typeof BroadcastChannel !== "function") return null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.addEventListener("message", onChannelMessage);
    return channel;
  } catch {
    channel = null;
    return null;
  }
}

function applyToEditor() {
  if (!frames.length || !geometry) return;
  const targetChannel = getChannel();
  if (!targetChannel) {
    setStatus("Apply to editor is not supported in this browser. Import the saved JSON instead.", "error");
    return;
  }
  applyRequestId += 1;
  pendingApply = applyRequestId;
  const requestId = pendingApply;
  try {
    targetChannel.postMessage({
      type: "apply",
      requestId,
      project: {
        geometry,
        fps,
        frames: frames.map((frame) => Uint8ClampedArray.from(frame)),
        savedPath,
      },
    });
  } catch (error) {
    pendingApply = 0;
    reportError(`Apply to editor failed: ${error.message}`);
    return;
  }
  setStatus("Applying to editor…", "busy");
  setTimeout(() => {
    if (pendingApply !== requestId) return;
    pendingApply = 0;
    setStatus("No HexWeave editor tab open. Import the saved JSON instead.", "error");
  }, 5000);
}

applyButton.addEventListener("click", applyToEditor);

function boot() {
  try {
    setPlaying(true);
  } catch (error) {
    reportError(`Playback setup failed: ${error.message}`);
  }
  try {
    startEventSource();
  } catch (error) {
    reportError(`Live stream setup failed: ${error.message}; polling continues.`);
    startPolling();
  }
}

try {
  boot();
} catch (error) {
  reportError(error);
}
