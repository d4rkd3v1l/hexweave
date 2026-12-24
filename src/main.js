import {
  DEFAULT_PALETTE,
  MAX_PALETTE_COLORS,
  addPaletteColor,
  fillConnectedRegion,
  ledsAlongLine,
  ledsInBox,
  removePaletteColor,
  sanitizePalette,
} from "./drawing.js";
import {
  createFrame,
  getLed,
  litCount,
  movieManifest,
  setLed,
  twinklyMovieBytes,
} from "./frame.js";
import {
  geometriesEquivalent,
  geometryBounds,
  matrix480Geometry,
  parseGeometry,
  resolveGeometryReplacement,
  validateGeometry,
} from "./geometry.js";
import { decodeGif } from "./gif-decode.js";
import { encodeAnimationGif } from "./gif-export.js";
import {
  LAYOUT_COLUMNS,
  clampHeight,
  moveWidgetBy,
  moveWidgetTo,
  sanitizeLayout,
} from "./layout.js";
import { createHistory } from "./history.js";
import { frameToPng } from "./png-export.js";
import { MAX_FRAMES, animationToJSON, parseAnimationJSON } from "./project.js";
import { computeView, drawScene, hitTest, setLedScale } from "./render.js";
import { sampleImageToFrame } from "./sampling.js";
import { FONTS } from "./text.js";
import { drawTextOnFrame, generateTextScrollFrames } from "./text-draw.js";
import {
  CUSTOM_PROFILE_ID,
  CUSTOM_PROFILE_STORAGE_KEY,
  DEFAULT_MANUAL_PROFILE,
  DEFAULT_TWINKLY_COLOR_PROFILE,
  TWINKLY_COLOR_PROFILES,
  normalizeTwinklyColorProfile,
  parseManualProfile,
  sanitizeManualProfile,
} from "./twinkly-color.js";
import { chooseRecordingMimeType, videoFrameTimes } from "./video.js";

const $ = (id) => document.querySelector(`#${id}`);
const VALIDATION_PATCHES = [
  ["Red", [255, 0, 0]], ["Green", [0, 255, 0]], ["Blue", [0, 0, 255]], ["White", [255, 255, 255]],
  ["Yellow", [255, 255, 0]], ["Skin", [234, 158, 34]], ["Cyan", [0, 255, 255]], ["Magenta", [255, 0, 255]],
  ["Maroon", [128, 0, 0]], ["Mid green", [0, 128, 0]], ["Navy", [0, 0, 128]], ["Grey", [128, 128, 128]],
  ["Olive", [107, 109, 0]], ["Dark green", [0, 90, 20]], ["Brown", [140, 70, 20]], ["Dark grey", [64, 64, 64]],
].map(([label, rgb]) => ({ label, rgb }));
const MAX_IMPORT_IMAGE_PIXELS = 64_000_000;
const MAX_RASTER_SIDE = 2048;
const canvas = $("preview");
const ctx = canvas.getContext("2d");
const colorInput = $("color");
const indexInput = $("led-index");
const fpsInput = $("fps");
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const colorPaletteContainer = $("color-palette");
const addPaletteButton = $("add-palette-color");
const removePaletteButton = $("remove-palette-color");
const resetPaletteButton = $("reset-palette");
const playButton = $("play");
const addFrameButton = $("add-frame");
const duplicateFrameButton = $("duplicate-frame");
const deleteFrameButton = $("delete-frame");
const clearFrameButton = $("clear-frame");
const clearFramesButton = $("clear-frames");
const frameSlider = $("frame-slider");
const frameLabel = $("frame-label");
const selectionLabel = $("selection");
const selectionMeta = $("selection-meta");
const litLabel = $("lit");
const countLabel = $("count");
const statusElement = $("status");
const statusLabel = {
  get textContent() {
    return statusElement.textContent;
  },
  set textContent(value) {
    statusElement.textContent = value;
    statusElement.title = value;
  },
};
const layoutFile = $("layout-file");
const animationFile = $("animation-file");
const imageFile = $("image-file");
const videoFile = $("video-file");
const imageFit = $("image-fit");
const imageSample = $("image-sample");
const ledSizeInput = $("led-size");
const brightnessInput = $("brightness");
const glowInput = $("glow");
const themeToggle = $("theme-toggle");
const undoButton = $("undo");
const redoButton = $("redo");
const frameStrip = $("frame-strip");
const textPanel = $("text-panel");
const textContentInput = $("text-content");
const textFontSelect = $("text-font");
const textHeightInput = $("text-height");
const textBoldInput = $("text-bold");
const textDirectionInput = $("text-direction");
const textSpeedInput = $("text-speed");
const generateTextScrollButton = $("generate-text-scroll");
const twinklyHostInput = $("twinkly-host");
const twinklyColorProfileSelect = $("twinkly-color-profile");
const manualProfileDetails = $("manual-profile-details");
const manualGammaInputs = [
  $("manual-gamma-r"),
  $("manual-gamma-g"),
  $("manual-gamma-b"),
];
const manualGainInputs = [
  $("manual-gain-r"),
  $("manual-gain-g"),
  $("manual-gain-b"),
];
const manualGammaRanges = [
  $("manual-gamma-r-range"),
  $("manual-gamma-g-range"),
  $("manual-gamma-b-range"),
];
const manualGainRanges = [
  $("manual-gain-r-range"),
  $("manual-gain-g-range"),
  $("manual-gain-b-range"),
];
const manualSaturationInput = $("manual-saturation-weighted");
const manualProfileStatus = $("manual-profile-status");
const manualPreviewBefore = $("manual-preview-before");
const manualPreviewAfter = $("manual-preview-after");
const manualResetButton = $("manual-reset");
const manualDownloadButton = $("manual-download");
const manualImportInput = $("manual-import");
const twinklyPushButton = $("twinkly-push");
const twinklyLayoutButton = $("twinkly-layout");
const twinklyDeviceLabel = $("twinkly-device");
const twinklyStatusLabel = $("twinkly-status");
const geometryHeaderBadge = $("geometry-header-badge");
const geometryActiveTitle = $("geometry-active-title");
const geometryActiveMeta = $("geometry-active-meta");
const geometryStatus = $("geometry-status");
const resetGeometryButton = $("reset-geometry");

let geometry = matrix480Geometry();
let frames = [createFrame(geometry.leds.length)];
let paintColor = hexToRgb(colorInput.value);
let fps = Number(fpsInput.value);
let tool = "paint";
let drawPalette = readSavedPalette();
let frameIndex = 0;
let selectedIndex = null;
let playing = false;
let rafId = 0;
let lastTimestamp = 0;
let accumulator = 0;
let view;
let ledScale = Number(ledSizeInput.value);
let previewBrightness = Number(brightnessInput.value);
let previewGlow = glowInput.checked;
let painting = false;
let lastPainted = null;
let shapeStart = null;
let hoverIndex = null;
let videoBusy = false;
let frameClipboard = null;
const TWINKLY_STORAGE_KEY = "hexweave-twinkly-host";
const TWINKLY_PROFILE_STORAGE_KEY = "hexweave-twinkly-color-profile";
let twinklyColorProfileId = DEFAULT_TWINKLY_COLOR_PROFILE;
let manualProfile = DEFAULT_MANUAL_PROFILE;
let twinklyDevice = null;
let twinklyHostChecked = "";
let twinklyCheckState = "idle";
let twinklyCheckError = "";
let twinklyCheckSeq = 0;
let twinklyCheckTimer = 0;
let twinklyPushState = "idle";
let twinklyPushFrames = 0;
let twinklyPushBytes = 0;
let twinklyLayoutBusy = false;
const history = createHistory(50);
let editRevision = 0;
let hasUnsavedChanges = false;
let stripCount = -1;
let stripGeometry = null;
let stripActive = -1;
let stripThumbDirty = false;
let stripScrollFrame = 0;

try {
  const savedManual = parseManualProfile(localStorage.getItem(CUSTOM_PROFILE_STORAGE_KEY));
  if (savedManual) manualProfile = savedManual;
} catch {
  // Keep the default manual profile when storage is blocked.
}
for (const [id, profile] of Object.entries(TWINKLY_COLOR_PROFILES)) {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = profile.label;
  twinklyColorProfileSelect.append(option);
}
const customProfileOption = document.createElement("option");
customProfileOption.value = CUSTOM_PROFILE_ID;
customProfileOption.textContent = manualProfile.label;
twinklyColorProfileSelect.append(customProfileOption);
function twinklyProfileLabel(id) {
  if (id === CUSTOM_PROFILE_ID) return manualProfile?.label ?? "Custom manual";
  return TWINKLY_COLOR_PROFILES[id]?.label ?? id;
}
try {
  twinklyColorProfileId = normalizeTwinklyColorProfile(
    localStorage.getItem(TWINKLY_PROFILE_STORAGE_KEY),
    { custom: true },
  );
} catch {
  // Keep the default profile when storage is unavailable.
}
twinklyColorProfileSelect.value = twinklyColorProfileId;
twinklyColorProfileSelect.addEventListener("change", () => {
  twinklyColorProfileId = normalizeTwinklyColorProfile(twinklyColorProfileSelect.value, {
    custom: true,
  });
  twinklyColorProfileSelect.value = twinklyColorProfileId;
  try {
    localStorage.setItem(TWINKLY_PROFILE_STORAGE_KEY, twinklyColorProfileId);
  } catch {
    // The selection still applies for this page load.
  }
  if (twinklyColorProfileId === CUSTOM_PROFILE_ID) manualProfileDetails.open = true;
  renderManualControls();
  statusLabel.textContent = `Twinkly movie color profile: ${twinklyProfileLabel(twinklyColorProfileId)}.`;
});

function rgbToHex([r, g, b]) {
  return "#" + [r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function saveManualProfile() {
  try {
    localStorage.setItem(CUSTOM_PROFILE_STORAGE_KEY, JSON.stringify(manualProfile));
  } catch {
    // The manual profile still applies for this page load.
  }
}

function setInlineStatus(element, message, state = "") {
  if (!element) return;
  element.textContent = message ?? "";
  if (state) element.dataset.state = state;
  else delete element.dataset.state;
  element.hidden = !message;
}

function renderManualPreview() {
  const frame = createFrame(VALIDATION_PATCHES.length);
  VALIDATION_PATCHES.forEach((patch, index) => setLed(frame, index, patch.rgb));
  let bytes;
  try {
    bytes = twinklyMovieBytes([frame], {
      colorProfile: CUSTOM_PROFILE_ID,
      manualProfile,
    });
  } catch {
    manualPreviewBefore.textContent = "";
    manualPreviewAfter.textContent = "";
    return;
  }
  manualPreviewBefore.textContent = "";
  manualPreviewAfter.textContent = "";
  VALIDATION_PATCHES.forEach((patch, index) => {
    const output = [bytes[index * 3], bytes[index * 3 + 1], bytes[index * 3 + 2]];
    const before = document.createElement("div");
    before.className = "manual-preview-tile";
    before.style.background = `rgb(${patch.rgb.join(",")})`;
    before.title = `${patch.label}: source ${patch.rgb.join(",")}`;
    manualPreviewBefore.append(before);
    const after = document.createElement("div");
    after.className = "manual-preview-tile";
    after.style.background = `rgb(${output.join(",")})`;
    after.title = `${patch.label}: upload bytes ${output.join(",")}`;
    manualPreviewAfter.append(after);
  });
}

function renderManualControls() {
  manualGammaInputs.forEach((input, index) => {
    input.value = String(manualProfile.channelGamma[index]);
  });
  manualGainInputs.forEach((input, index) => {
    input.value = String(manualProfile.channelGain[index]);
  });
  manualGammaRanges.forEach((range, index) => {
    range.value = String(manualProfile.channelGamma[index]);
  });
  manualGainRanges.forEach((range, index) => {
    range.value = String(manualProfile.channelGain[index]);
  });
  manualSaturationInput.checked = manualProfile.saturationWeighted;
  customProfileOption.textContent = manualProfile.label;
  const editable = twinklyColorProfileId === CUSTOM_PROFILE_ID;
  for (const input of [
    ...manualGammaInputs,
    ...manualGainInputs,
    ...manualGammaRanges,
    ...manualGainRanges,
    manualSaturationInput,
    manualResetButton,
    manualDownloadButton,
    manualImportInput,
  ]) {
    input.disabled = !editable;
  }
  manualImportInput.closest?.(".file-button")?.classList.toggle("is-disabled", !editable);
  renderManualPreview();
}

function updateManualProfileFromInputs() {
  const gammas = manualGammaInputs.map((input) =>
    input.value.trim() === "" ? NaN : Number(input.value),
  );
  const gains = manualGainInputs.map((input) =>
    input.value.trim() === "" ? NaN : Number(input.value),
  );
  if (![...gammas, ...gains].every(Number.isFinite)) {
    setInlineStatus(
      manualProfileStatus,
      "Enter valid numbers for every gamma and gain field.",
      "error",
    );
    return;
  }
  manualProfile = sanitizeManualProfile({
    ...manualProfile,
    channelGamma: gammas,
    channelGain: gains,
    saturationWeighted: manualSaturationInput.checked,
  });
  manualGammaRanges.forEach((range, index) => {
    range.value = String(manualProfile.channelGamma[index]);
  });
  manualGainRanges.forEach((range, index) => {
    range.value = String(manualProfile.channelGain[index]);
  });
  saveManualProfile();
  customProfileOption.textContent = manualProfile.label;
  renderManualPreview();
  setInlineStatus(
    manualProfileStatus,
    `R ${manualProfile.channelGamma[0].toFixed(2)}/${manualProfile.channelGain[0].toFixed(2)} · G ${manualProfile.channelGamma[1].toFixed(2)}/${manualProfile.channelGain[1].toFixed(2)} · B ${manualProfile.channelGamma[2].toFixed(2)}/${manualProfile.channelGain[2].toFixed(2)} · neutral protection ${manualProfile.saturationWeighted ? "on" : "off"}.`,
  );
}

for (let index = 0; index < 3; index++) {
  manualGammaRanges[index].addEventListener("input", () => {
    manualGammaInputs[index].value = manualGammaRanges[index].value;
    updateManualProfileFromInputs();
  });
  manualGainRanges[index].addEventListener("input", () => {
    manualGainInputs[index].value = manualGainRanges[index].value;
    updateManualProfileFromInputs();
  });
}
for (const input of [...manualGammaInputs, ...manualGainInputs]) {
  input.addEventListener("input", updateManualProfileFromInputs);
  input.addEventListener("change", () => {
    updateManualProfileFromInputs();
    renderManualControls();
  });
}
manualSaturationInput.addEventListener("change", updateManualProfileFromInputs);
manualResetButton.addEventListener("click", () => {
  manualProfile = DEFAULT_MANUAL_PROFILE;
  saveManualProfile();
  renderManualControls();
  setInlineStatus(manualProfileStatus, "Current profile reset to Off-equivalent values.");
});
manualDownloadButton.addEventListener("click", () => {
  download(
    JSON.stringify(manualProfile, null, 2),
    "hexweave-manual-color-profile.json",
    "application/json",
  );
  setInlineStatus(manualProfileStatus, "Downloaded manual color profile JSON.", "ok");
});
manualImportInput.addEventListener("change", async () => {
  const file = manualImportInput.files?.[0];
  if (!file) return;
  try {
    const parsed = parseManualProfile(await file.text());
    if (!parsed) {
      throw new Error("Invalid manual color profile JSON.");
    }
    manualProfile = parsed;
    saveManualProfile();
    twinklyColorProfileId = CUSTOM_PROFILE_ID;
    twinklyColorProfileSelect.value = CUSTOM_PROFILE_ID;
    try {
      localStorage.setItem(TWINKLY_PROFILE_STORAGE_KEY, CUSTOM_PROFILE_ID);
    } catch {
      // The selection still applies for this page load.
    }
    renderManualControls();
    manualProfileDetails.open = true;
    setInlineStatus(manualProfileStatus, `Imported manual profile from ${file.name}.`, "ok");
  } catch (error) {
    setInlineStatus(manualProfileStatus, `Could not import profile: ${error.message}`, "error");
  } finally {
    manualImportInput.value = "";
  }
});

renderManualControls();
if (twinklyColorProfileId === CUSTOM_PROFILE_ID) manualProfileDetails.open = true;

const PALETTE_STORAGE_KEY = "hexweave-palette";

const autoFontOption = document.createElement("option");
autoFontOption.value = "auto";
autoFontOption.textContent = "Auto (by height)";
textFontSelect.append(autoFontOption);
for (const [key, font] of Object.entries(FONTS)) {
  const option = document.createElement("option");
  option.value = key;
  option.textContent = font.label;
  textFontSelect.append(option);
}
textFontSelect.value = "auto";

function readSavedPalette() {
  try {
    return sanitizePalette(JSON.parse(localStorage.getItem(PALETTE_STORAGE_KEY) ?? "null"));
  } catch {
    return sanitizePalette(null);
  }
}

function savePalette() {
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(drawPalette));
  } catch {
    // Palette edits still work for this page load when storage is unavailable.
  }
}

function setPaintColor(hex) {
  colorInput.value = hex;
  paintColor = hexToRgb(hex);
  syncPalette();
}

function syncPalette() {
  colorPaletteContainer.innerHTML = "";
  const active = rgbToHex(paintColor);
  for (const hex of drawPalette) {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "swatch";
    swatch.style.background = hex;
    swatch.title = hex;
    swatch.setAttribute("aria-label", `Use color ${hex}`);
    swatch.setAttribute("aria-pressed", String(hex === active));
    swatch.addEventListener("click", () => setPaintColor(hex));
    colorPaletteContainer.append(swatch);
  }
  removePaletteButton.disabled = !drawPalette.includes(active);
}

function setTool(next) {
  if (!toolButtons.some((button) => button.dataset.tool === next)) return;
  tool = next;
  painting = false;
  lastPainted = null;
  shapeStart = null;
  textPanel.hidden = tool !== "text";
  for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  }
}

function fitView() {
  view = computeView(geometry.leds, canvas.width, canvas.height, 56, ledScale);
}

function geometryDisplay(activeGeometry) {
  const source = activeGeometry.source ?? "custom";
  const name = activeGeometry.name ?? "layout";
  const sourceName = activeGeometry.sourceName ?? "";
  let badge = "Custom";
  let title = `Custom layout · ${name}`;
  let short = `Custom (${name})`;
  let detail = "";
  if (source === "built-in") {
    badge = "Built-in";
    title = "Built-in Matrix 480";
    short = "Built-in Matrix 480";
  } else if (source === "controller") {
    badge = "Controller";
    title = `Controller layout · ${name}`;
    short = "Controller layout";
    detail = sourceName;
  } else if (source === "file") {
    badge = "Imported";
    title = sourceName ? `Imported file · ${sourceName}` : `Imported layout · ${name}`;
    short = `Imported (${sourceName || name})`;
    detail = sourceName ? name : "";
  } else if (source === "animation") {
    badge = "Animation";
    title = sourceName ? `From animation · ${sourceName}` : "From animation file";
    short = `Animation geometry (${sourceName || name})`;
    detail = name;
  } else if (source === "live") {
    badge = "Live";
    title = "Live preview layout";
    short = "Live preview layout";
    detail = name;
  }
  const bounds = geometryBounds(activeGeometry.leds);
  const round = (value) => Math.round(value * 10) / 10;
  const meta = [
    detail,
    `${activeGeometry.leds.length} LEDs`,
    `${round(bounds.width)} × ${round(bounds.height)} cm`,
  ].filter(Boolean);
  return { source, badge, title, short, meta: meta.join(" · ") };
}

function renderGeometryUi() {
  const info = geometryDisplay(geometry);
  geometryHeaderBadge.textContent = info.badge;
  geometryHeaderBadge.dataset.source = info.source;
  geometryActiveTitle.textContent = info.title;
  geometryActiveMeta.textContent = info.meta;
  resetGeometryButton.disabled = info.source === "built-in";
}

function confirmDiscardCurrent(message) {
  if (!hasUnsavedChanges) return true;
  return typeof window.confirm === "function" ? window.confirm(message) : true;
}

function chooseGeometryForIncoming(incomingGeometry, originLabel) {
  if (geometriesEquivalent(geometry, incomingGeometry)) return geometry;
  const active = geometryDisplay(geometry);
  const incomingDesc = `${incomingGeometry.name ?? "incoming layout"} (${
    incomingGeometry.leds.length
  } LEDs)`;
  const activeDesc = `${active.title} (${geometry.leds.length} LEDs)`;
  const sameCount = geometry.leds.length === incomingGeometry.leds.length;
  const message = sameCount
    ? `${originLabel} was saved with a different geometry.\n\nIncoming: ${incomingDesc}\nActive: ${activeDesc}\n\nOK = use the incoming geometry\nCancel = keep the active geometry`
    : `${originLabel} uses a different LED count.\n\nIncoming: ${incomingDesc}\nActive: ${activeDesc}\n\nOK = use the incoming geometry\nCancel = cancel`;
  const confirmed =
    typeof window.confirm === "function" ? window.confirm(message) : true;
  return resolveGeometryReplacement(geometry, incomingGeometry, confirmed).geometry;
}

function captureSnapshot() {
  return {
    frames: frames.slice(),
    frameIndex,
    fps,
    geometry,
  };
}

function syncHistoryButtons() {
  undoButton.disabled = !history.canUndo;
  redoButton.disabled = !history.canRedo;
}

function recordHistory() {
  history.push(captureSnapshot());
  editRevision += 1;
  hasUnsavedChanges = true;
  syncHistoryButtons();
}

function clearHistory() {
  history.clear();
  editRevision += 1;
  syncHistoryButtons();
}

function cloneCurrentFrame() {
  frames[frameIndex] = Uint8ClampedArray.from(frames[frameIndex]);
}

function stopInteraction() {
  painting = false;
  lastPainted = null;
  shapeStart = null;
}

function restoreSnapshot(snapshot, message) {
  setPlaying(false);
  stopInteraction();
  if (snapshot.geometry) geometry = snapshot.geometry;
  if (snapshot.fps > 0) {
    fps = snapshot.fps;
    fpsInput.value = String(fps);
  }
  frames = snapshot.frames.slice();
  editRevision += 1;
  invalidateFrameStrip();
  frameIndex = snapshot.frameIndex;
  if (
    selectedIndex !== null &&
    !geometry.leds.some((led) => led.index === selectedIndex)
  ) {
    selectedIndex = null;
  }
  hasUnsavedChanges = true;
  fitView();
  refresh();
  syncHistoryButtons();
  statusLabel.textContent = message;
}

function normalizeLiveProject(project) {
  if (!project || typeof project !== "object") {
    throw new Error("Missing animation data.");
  }
  const appliedGeometry = validateGeometry(project.geometry);
  if (
    typeof project.fps !== "number" ||
    !Number.isFinite(project.fps) ||
    project.fps < 0.5 ||
    project.fps > 30
  ) {
    throw new Error("Invalid fps.");
  }
  if (!Array.isArray(project.frames) || project.frames.length === 0) {
    throw new Error("No frames to apply.");
  }
  if (project.frames.length > MAX_FRAMES) {
    throw new Error(`Animation has more than ${MAX_FRAMES} frames.`);
  }
  const frameSize = appliedGeometry.leds.length * 3;
  const appliedFrames = project.frames.map((frame, index) => {
    if (!frame || frame.length !== frameSize) {
      throw new Error(`Frame ${index + 1} must contain ${frameSize} bytes.`);
    }
    return Uint8ClampedArray.from(frame);
  });
  return {
    geometry: { name: appliedGeometry.name ?? "applied", leds: appliedGeometry.leds },
    fps: project.fps,
    frames: appliedFrames,
  };
}

function applyLiveProject(project) {
  const normalized = normalizeLiveProject(project);
  const incomingGeometry = { ...normalized.geometry, source: "live" };
  const chosenGeometry = chooseGeometryForIncoming(incomingGeometry, "The live preview");
  if (!chosenGeometry) {
    throw new Error("Cancelled because the live preview uses a different LED layout.");
  }
  setPlaying(false);
  stopInteraction();
  recordHistory();
  geometry = chosenGeometry;
  fps = normalized.fps;
  fpsInput.value = String(fps);
  frames = normalized.frames;
  invalidateFrameStrip();
  frameIndex = 0;
  selectedIndex = null;
  frameClipboard = null;
  fitView();
  refresh();
  syncHistoryButtons();
  statusLabel.textContent = `Applied AI animation (${frames.length} frame${
    frames.length === 1 ? "" : "s"
  }, ${fps} fps). Undo to restore your work.`;
}

function setupEditorLiveBridge() {
  if (typeof BroadcastChannel !== "function") return;
  const channel = new BroadcastChannel("hexweave-live");
  channel.addEventListener?.("message", (event) => {
    const message = event.data;
    if (!message || message.type !== "apply") return;
    try {
      applyLiveProject(message.project);
      channel.postMessage({
        type: "applied",
        requestId: message.requestId,
        ok: true,
        frameCount: frames.length,
      });
    } catch (error) {
      statusLabel.textContent = `Could not apply AI animation: ${error.message}`;
      channel.postMessage({
        type: "applied",
        requestId: message.requestId,
        ok: false,
        error: error.message,
      });
    }
  });
}

function undo() {
  const snapshot = history.undo(captureSnapshot());
  if (!snapshot) return;
  restoreSnapshot(snapshot, "Undid last edit.");
}

function redo() {
  const snapshot = history.redo(captureSnapshot());
  if (!snapshot) return;
  restoreSnapshot(snapshot, "Redid edit.");
}

function updateFramePosition() {
  const count = Math.max(1, frames.length);
  frameSlider.max = String(Math.max(0, frames.length - 1));
  frameSlider.value = String(frameIndex);
  frameLabel.textContent = `Frame ${frameIndex + 1} / ${count} · ${(frames.length / fps).toFixed(
    2,
  )} s at ${fps} fps`;
  deleteFrameButton.disabled = frames.length <= 1;
}

function drawThumbnail(index) {
  const button = frameStrip.children[index];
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

function drawVisibleThumbnails() {
  if (!frames.length || typeof frameStrip.getBoundingClientRect !== "function") return;
  const stripRect = frameStrip.getBoundingClientRect();
  for (let index = 0; index < frameStrip.children.length; index++) {
    const rect = frameStrip.children[index].getBoundingClientRect();
    if (
      rect.right >= stripRect.left &&
      rect.left <= stripRect.right &&
      rect.bottom >= stripRect.top &&
      rect.top <= stripRect.bottom
    ) {
      const thumb = frameStrip.children[index].children[0];
      if (thumb?.width !== 160 || thumb?.height !== 160) drawThumbnail(index);
    }
  }
}

function createThumbButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "frame-thumb";
  button.addEventListener("click", () => setFrameIndex(Number(button.dataset.frameIndex)));
  const thumb = document.createElement("canvas");
  thumb.width = 1;
  thumb.height = 1;
  button.append(thumb);
  const number = document.createElement("span");
  number.className = "frame-number";
  button.append(number);
  return button;
}

function labelThumbButtons(fromIndex = 0) {
  for (let index = fromIndex; index < frameStrip.children.length; index++) {
    const button = frameStrip.children[index];
    button.dataset.frameIndex = String(index);
    button.title = `Frame ${index + 1}`;
    button.setAttribute("aria-label", `Show frame ${index + 1}`);
    button.children[1].textContent = String(index + 1);
  }
}

function rebuildFrameStrip() {
  frameStrip.innerHTML = "";
  stripCount = frames.length;
  stripGeometry = geometry;
  for (let index = 0; index < frames.length; index++) {
    const button = createThumbButton();
    frameStrip.append(button);
    if (index === frameIndex) button.classList.add("active");
  }
  labelThumbButtons(0);
  stripActive = frameIndex;
  stripThumbDirty = false;
  drawVisibleThumbnails();
}

function insertFrameStripButton(index) {
  const button = createThumbButton();
  frameStrip.insertBefore(button, frameStrip.children[index] ?? null);
  labelThumbButtons(index);
  stripCount = frames.length;
  drawThumbnail(index);
}

function removeFrameStripButton(index) {
  frameStrip.children[index]?.remove();
  labelThumbButtons(index);
  stripCount = frames.length;
  stripActive = -1;
}

function invalidateFrameStrip() {
  stripCount = -1;
}

function updateFrameStrip() {
  if (stripCount !== frames.length || stripGeometry !== geometry) rebuildFrameStrip();
  const activeChanged = stripActive !== frameIndex;
  if (activeChanged) {
    const previous = frameStrip.children[stripActive];
    previous?.classList.remove("active");
    previous?.setAttribute("aria-current", "false");
    const next = frameStrip.children[frameIndex];
    next?.classList.add("active");
    next?.setAttribute("aria-current", "true");
    stripActive = frameIndex;
  }
  if (stripThumbDirty) {
    drawThumbnail(frameIndex);
    stripThumbDirty = false;
  }
  if (!playing && activeChanged) {
    const button = frameStrip.children[frameIndex];
    if (button && frameStrip.scrollWidth > frameStrip.clientWidth) {
      const left = button.offsetLeft;
      const right = left + button.offsetWidth;
      if (left < frameStrip.scrollLeft) frameStrip.scrollLeft = left;
      else if (right > frameStrip.scrollLeft + frameStrip.clientWidth) {
        frameStrip.scrollLeft = right - frameStrip.clientWidth;
      }
    }
  }
}

frameStrip.addEventListener("scroll", () => {
  if (stripScrollFrame) return;
  const run = () => {
    stripScrollFrame = 0;
    drawVisibleThumbnails();
  };
  if (typeof requestAnimationFrame === "function") stripScrollFrame = requestAnimationFrame(run);
  else run();
});

function updatePanel() {
  const frame = frames[frameIndex];
  if (!frame) return;
  const lit = litCount(frame);
  countLabel.textContent = String(geometry.leds.length);
  indexInput.max = String(geometry.leds.length - 1);
  litLabel.textContent = String(lit);
  clearFrameButton.disabled = lit === 0;
  clearFramesButton.disabled = frames.length === 1 && lit === 0;
  addFrameButton.disabled = frames.length >= MAX_FRAMES;
  duplicateFrameButton.disabled = frames.length >= MAX_FRAMES;
  playButton.disabled = frames.length < 2;
  updateFramePosition();
  updateFrameStrip();

  if (selectedIndex === null) {
    selectionLabel.textContent = "No LED selected";
    selectionMeta.textContent = "Click an LED in the preview.";
    return;
  }
  const led = geometry.leds.find((candidate) => candidate.index === selectedIndex);
  const [r, g, b] = getLed(frame, selectedIndex);
  selectionLabel.textContent = `LED ${selectedIndex}`;
  selectionMeta.textContent =
    led.string === null
      ? `position ${led.x.toFixed(1)}, ${led.y.toFixed(1)} · RGB(${r}, ${g}, ${b})`
      : `string ${led.string} · position ${led.positionInString} · RGB(${r}, ${g}, ${b})`;
  indexInput.value = String(selectedIndex);
}

function drawPreview() {
  if (!frames.length) return;
  drawScene(ctx, geometry, frames[frameIndex], selectedIndex, view, {
    brightness: previewBrightness,
    glow: previewGlow,
    hoverIndex,
  });
}

function render() {
  if (!frames.length) return;
  drawPreview();
  updatePanel();
}

function refresh() {
  if (frameIndex >= frames.length) frameIndex = frames.length - 1;
  if (frameIndex < 0) frameIndex = 0;
  if (playing && frames.length < 2) setPlaying(false);
  if (twinklyPushState === "pushed") twinklyPushState = "idle";
  stripThumbDirty = true;
  render();
  renderGeometryUi();
  renderTwinklyUi();
}

function setPlaying(value) {
  if (value && frames.length < 2) return;
  playing = value;
  playButton.setAttribute?.("aria-label", playing ? "Pause" : "Play");
  playButton.title = playing ? "Pause" : "Play";
  playButton.classList[playing ? "add" : "remove"]("is-playing");
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (playing) {
    lastTimestamp = 0;
    accumulator = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function setFrameIndex(index) {
  frameIndex = ((index % frames.length) + frames.length) % frames.length;
  render();
}

function tick(timestamp) {
  if (!playing) return;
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

function select(index) {
  if (!Number.isInteger(index) || index < 0 || index >= geometry.leds.length) return;
  selectedIndex = index;
  render();
}

function paintLed(index) {
  cloneCurrentFrame();
  setLed(frames[frameIndex], index, tool === "erase" ? [0, 0, 0] : paintColor);
  render();
}

function paintLine(startIndex, endIndex) {
  const indices = ledsAlongLine(geometry, view, startIndex, endIndex);
  for (const index of indices) setLed(frames[frameIndex], index, paintColor);
  refresh();
}

function paintBox(startIndex, endIndex) {
  const indices = ledsInBox(geometry, startIndex, endIndex);
  for (const index of indices) setLed(frames[frameIndex], index, paintColor);
  refresh();
}

function fillArea(startIndex) {
  fillConnectedRegion(frames[frameIndex], geometry.leds, startIndex, paintColor);
  refresh();
}

function stampTextAt(index) {
  const text = textContentInput.value;
  if (!text.trim()) {
    statusLabel.textContent = "Enter text first.";
    render();
    return;
  }
  recordHistory();
  cloneCurrentFrame();
  const painted = drawTextOnFrame(frames[frameIndex], geometry, text, {
    color: paintColor,
    startIndex: index,
    ...readTextStyle(),
  });
  refresh();
  statusLabel.textContent = `Stamped text on frame ${frameIndex + 1} (${painted} LED${
    painted === 1 ? "" : "s"
  } painted).`;
}

function readTextHeight() {
  const height = Math.max(5, Math.min(20, Math.round(Number(textHeightInput.value) || 7)));
  textHeightInput.value = String(height);
  return height;
}

function readTextStyle() {
  return {
    font: FONTS[textFontSelect.value] ? textFontSelect.value : "auto",
    height: readTextHeight(),
    bold: textBoldInput.checked === true,
  };
}

function readTextSpeed() {
  const speed = Math.max(1, Math.min(5, Math.round(Number(textSpeedInput.value) || 2)));
  textSpeedInput.value = String(speed);
  return speed;
}

function setHover(index) {
  const next = index ?? null;
  if (hoverIndex === next) return false;
  hoverIndex = next;
  canvas.style.cursor = next === null ? "" : "pointer";
  return true;
}

function readFps(input, fallback) {
  const value = Number(input.value);
  if (!Number.isFinite(value)) {
    input.value = String(fallback);
    return fallback;
  }
  const next = Math.min(30, Math.max(0.5, value));
  input.value = String(next);
  return next;
}

function pointerIndex(event) {
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) * canvas.width) / rect.width;
  const y = ((event.clientY - rect.top) * canvas.height) / rect.height;
  return hitTest(geometry, view, x, y);
}

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== undefined && event.button !== 0) return;
  const index = pointerIndex(event);
  if (index === null) return;
  selectedIndex = index;
  setHover(index);
  if (tool === "text") {
    stampTextAt(index);
    return;
  }
  if (tool === "line" || tool === "box") {
    shapeStart = index;
    canvas.setPointerCapture?.(event.pointerId);
    render();
    return;
  }
  if (tool === "fill") {
    recordHistory();
    cloneCurrentFrame();
    fillArea(index);
    return;
  }
  recordHistory();
  painting = true;
  lastPainted = index;
  canvas.setPointerCapture?.(event.pointerId);
  paintLed(index);
});

canvas.addEventListener("pointermove", (event) => {
  const index = pointerIndex(event);
  if (shapeStart !== null) {
    setHover(index);
    if (index !== null) {
      selectedIndex = index;
      render();
    } else {
      drawPreview();
    }
    return;
  }
  if (painting) {
    setHover(index);
    if (index === null || index === lastPainted) return;
    selectedIndex = index;
    lastPainted = index;
    paintLed(index);
    return;
  }
  if (setHover(index)) drawPreview();
});

canvas.addEventListener("pointerleave", () => {
  if (!painting && shapeStart === null && setHover(null)) drawPreview();
});

canvas.addEventListener("pointerup", (event) => {
  if (painting) {
    painting = false;
    lastPainted = null;
    refresh();
    return;
  }
  if (shapeStart !== null) {
    const index = pointerIndex(event);
    const start = shapeStart;
    shapeStart = null;
    const end = index ?? start;
    recordHistory();
    cloneCurrentFrame();
    if (tool === "box") paintBox(start, end);
    else paintLine(start, end);
  }
});

canvas.addEventListener("pointercancel", () => {
  const wasPainting = painting;
  const hadShape = shapeStart !== null;
  painting = false;
  lastPainted = null;
  shapeStart = null;
  if (wasPainting) refresh();
  else if (hadShape) drawPreview();
});

colorInput.addEventListener("input", () => {
  setPaintColor(colorInput.value);
});

addPaletteButton.addEventListener("click", () => {
  const hex = rgbToHex(paintColor);
  if (drawPalette.includes(hex)) {
    statusLabel.textContent = `${hex} is already in the palette.`;
    return;
  }
  if (drawPalette.length >= MAX_PALETTE_COLORS) {
    statusLabel.textContent = `Palette is full (${MAX_PALETTE_COLORS} colors).`;
    return;
  }
  drawPalette = addPaletteColor(drawPalette, hex);
  savePalette();
  syncPalette();
  statusLabel.textContent = `Added ${hex} to the palette.`;
});

removePaletteButton.addEventListener("click", () => {
  const hex = rgbToHex(paintColor);
  if (!drawPalette.includes(hex)) return;
  drawPalette = removePaletteColor(drawPalette, hex);
  savePalette();
  syncPalette();
  statusLabel.textContent = `Removed ${hex} from the palette.`;
});

resetPaletteButton.addEventListener("click", () => {
  drawPalette = [...DEFAULT_PALETTE];
  savePalette();
  syncPalette();
  statusLabel.textContent = "Palette reset to defaults.";
});

for (const button of toolButtons) {
  button.addEventListener("click", () => setTool(button.dataset.tool));
}

textHeightInput.addEventListener("change", () => {
  readTextHeight();
});

textSpeedInput.addEventListener("change", () => {
  readTextSpeed();
});

generateTextScrollButton.addEventListener("click", () => {
  const text = textContentInput.value;
  if (!text.trim()) {
    statusLabel.textContent = "Enter text first.";
    return;
  }
  const direction = textDirectionInput.value === "right" ? "right" : "left";
  const speed = readTextSpeed();
  let generated;
  try {
    generated = generateTextScrollFrames(geometry, text, {
      color: paintColor,
      direction,
      speed,
      maxFrames: MAX_FRAMES - frames.length,
      ...readTextStyle(),
    });
  } catch (error) {
    statusLabel.textContent = `Could not generate scrolling text: ${error.message}`;
    return;
  }
  recordHistory();
  const firstFrame = frames.length;
  frames.push(...generated);
  for (let index = firstFrame; index < frames.length; index++) {
    const button = createThumbButton();
    frameStrip.append(button);
    labelThumbButtons(index);
    drawThumbnail(index);
  }
  stripCount = frames.length;
  frameIndex = firstFrame;
  refresh();
  statusLabel.textContent = `Added ${generated.length} scrolling text frame(s) to the timeline.`;
});

undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);

document.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  if (event.repeat) return;
  const key = String(event.key ?? "").toLowerCase();
  if (key === "s") {
    event.preventDefault();
    saveProjectJson();
    return;
  }
  if (key === "o") {
    event.preventDefault();
    animationFile.value = "";
    animationFile.click();
    return;
  }
  const target = event.target;
  const tag = target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
    return;
  }
  if (key === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (key === "y") {
    event.preventDefault();
    redo();
  }
});

indexInput.addEventListener("change", () => {
  if (indexInput.value === "") return;
  select(Number(indexInput.value));
});

fpsInput.addEventListener("change", () => {
  const nextFps = readFps(fpsInput, fps);
  if (nextFps === fps) return;
  recordHistory();
  fps = nextFps;
  hasUnsavedChanges = true;
  refresh();
});

playButton.addEventListener("click", () => setPlaying(!playing));
$("prev-frame").addEventListener("click", () => setFrameIndex(frameIndex - 1));
$("next-frame").addEventListener("click", () => setFrameIndex(frameIndex + 1));
frameSlider.addEventListener("input", () => {
  setFrameIndex(Number(frameSlider.value));
});

$("fill-all").addEventListener("click", () => {
  recordHistory();
  cloneCurrentFrame();
  for (const led of geometry.leds) setLed(frames[frameIndex], led.index, paintColor);
  refresh();
});

$("copy-frame").addEventListener("click", () => {
  frameClipboard = Uint8ClampedArray.from(frames[frameIndex]);
  statusLabel.textContent = `Copied frame ${frameIndex + 1}.`;
});

$("paste-frame").addEventListener("click", () => {
  if (!frameClipboard || frameClipboard.length !== geometry.leds.length * 3) {
    statusLabel.textContent = "Copy a frame before pasting.";
    return;
  }
  recordHistory();
  cloneCurrentFrame();
  frames[frameIndex].set(frameClipboard);
  refresh();
  statusLabel.textContent = `Pasted frame into frame ${frameIndex + 1}.`;
});

addFrameButton.addEventListener("click", () => {
  if (frames.length >= MAX_FRAMES) {
    statusLabel.textContent = `Animation is limited to ${MAX_FRAMES} frames.`;
    return;
  }
  recordHistory();
  frames.splice(frameIndex + 1, 0, createFrame(geometry.leds.length));
  frameIndex += 1;
  insertFrameStripButton(frameIndex);
  refresh();
});

duplicateFrameButton.addEventListener("click", () => {
  if (frames.length >= MAX_FRAMES) {
    statusLabel.textContent = `Animation is limited to ${MAX_FRAMES} frames.`;
    return;
  }
  recordHistory();
  const copy = Uint8ClampedArray.from(frames[frameIndex]);
  frames.splice(frameIndex + 1, 0, copy);
  frameIndex += 1;
  insertFrameStripButton(frameIndex);
  refresh();
});

deleteFrameButton.addEventListener("click", () => {
  if (frames.length <= 1) return;
  recordHistory();
  const removedIndex = frameIndex;
  frames.splice(frameIndex, 1);
  frameIndex = Math.min(frameIndex, frames.length - 1);
  removeFrameStripButton(removedIndex);
  refresh();
});

clearFrameButton.addEventListener("click", () => {
  if (litCount(frames[frameIndex]) === 0) {
    statusLabel.textContent = `Frame ${frameIndex + 1} is already empty.`;
    return;
  }
  recordHistory();
  cloneCurrentFrame();
  frames[frameIndex].fill(0);
  refresh();
  statusLabel.textContent = `Cleared frame ${frameIndex + 1}.`;
});

clearFramesButton.addEventListener("click", () => {
  if (frames.length === 1 && litCount(frames[0]) === 0) {
    statusLabel.textContent = "Animation is already empty.";
    return;
  }
  recordHistory();
  setPlaying(false);
  frames = [createFrame(geometry.leds.length)];
  frameIndex = 0;
  refresh();
  statusLabel.textContent = "Cleared all frames (Undo to restore).";
});

function download(data, filename, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Revoking immediately can cancel a download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function canonicalIpv4(value) {
  const parts = String(value ?? "").trim().split(".");
  const valid =
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  return valid ? parts.map(Number).join(".") : "";
}

function twinklyCompatibility(device) {
  const ledCount = geometry.leds.length;
  const frameCount = frames.length;
  if (device.profile !== "RGB") {
    return {
      ok: false,
      state: "warn",
      message: `Controller reports ${device.profile || "an unknown"} LEDs; only RGB controllers are supported right now.`,
    };
  }
  if (device.ledCount !== ledCount) {
    return {
      ok: false,
      state: "warn",
      message: `Animation has ${ledCount} LEDs but the controller reports ${device.ledCount}.`,
    };
  }
  if (device.capacity !== null && frameCount > device.capacity) {
    return {
      ok: false,
      state: "warn",
      message: `Animation has ${frameCount} frames but the controller holds up to ${device.capacity}.`,
    };
  }
  const byteCount = frameCount * ledCount * 3;
  return {
    ok: true,
    state: "ok",
    message: `Ready — ${frameCount} frame${frameCount === 1 ? "" : "s"} (${Math.ceil(byteCount / 1024)} KB).`,
  };
}

function renderTwinklyUi() {
  const raw = twinklyHostInput.value.trim();
  const host = canonicalIpv4(raw);
  const pushing = twinklyPushState === "pushing";
  const loadingLayout = twinklyLayoutBusy;
  const pushedAtHost = Boolean(host && host === twinklyHostChecked);
  const checked = twinklyCheckState === "ok" && Boolean(twinklyDevice) && pushedAtHost;
  twinklyHostInput.disabled = pushing || loadingLayout;

  let state = "idle";
  let message = "Enter the controller IP to check the connection.";
  let canPush = false;

  if (pushing) {
    state = "busy";
    message = `Pushing ${twinklyPushFrames} frame${twinklyPushFrames === 1 ? "" : "s"} (${Math.ceil(twinklyPushBytes / 1024)} KB)…`;
  } else if (twinklyCheckState === "checking") {
    state = "busy";
    message = `Checking ${twinklyHostChecked}…`;
  } else if (twinklyCheckState === "error") {
    state = "error";
    message = twinklyCheckError;
  } else if (checked) {
    const compatibility = twinklyCompatibility(twinklyDevice);
    canPush = compatibility.ok;
    if (compatibility.ok && twinklyPushState === "pushed") {
      state = "ok";
      message = `Playing on Twinkly — ${twinklyPushFrames} frame${twinklyPushFrames === 1 ? "" : "s"} sent (${Math.ceil(twinklyPushBytes / 1024)} KB).`;
    } else {
      state = compatibility.state;
      message = compatibility.message;
    }
  } else if (raw && !host) {
    message = "Enter a complete IPv4 address, e.g. 192.168.4.1.";
  }

  if (twinklyDevice && pushedAtHost) {
    const parts = [twinklyDevice.name];
    if (twinklyDevice.productCode) parts.push(twinklyDevice.productCode);
    parts.push(`${twinklyDevice.ledCount} ${twinklyDevice.profile || "unknown-profile"} LEDs`);
    parts.push(
      twinklyDevice.capacity === null
        ? "movie capacity unknown"
        : `up to ${twinklyDevice.capacity.toLocaleString()} frames`,
    );
    twinklyDeviceLabel.textContent = parts.join(" · ");
    twinklyDeviceLabel.hidden = false;
  } else {
    twinklyDeviceLabel.hidden = true;
    twinklyDeviceLabel.textContent = "";
  }

  twinklyStatusLabel.textContent = message;
  twinklyStatusLabel.dataset.state = state;
  twinklyPushButton.disabled = pushing || loadingLayout || !canPush;
  twinklyPushButton.textContent = pushing ? "Pushing…" : "Push to Twinkly";
  twinklyLayoutButton.disabled = pushing || loadingLayout || !checked;
  twinklyLayoutButton.textContent = loadingLayout ? "Importing…" : "Import from controller";
}

async function checkTwinklyNow() {
  if (twinklyPushState === "pushing" || twinklyLayoutBusy) return;
  const host = canonicalIpv4(twinklyHostInput.value);
  if (!host) {
    renderTwinklyUi();
    return;
  }
  clearTimeout(twinklyCheckTimer);
  twinklyCheckTimer = 0;
  const seq = ++twinklyCheckSeq;
  twinklyHostChecked = host;
  twinklyDevice = null;
  twinklyCheckState = "checking";
  twinklyCheckError = "";
  twinklyPushState = "idle";
  renderTwinklyUi();
  try {
    const response = await fetch("/api/twinkly/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host }),
    });
    const data = await response.json().catch(() => ({}));
    if (seq !== twinklyCheckSeq || canonicalIpv4(twinklyHostInput.value) !== host) return;
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error || `Connection check failed (HTTP ${response.status}).`);
    }
    twinklyDevice = data.device;
    twinklyHostChecked = host;
    twinklyCheckState = "ok";
    twinklyCheckError = "";
    try {
      localStorage.setItem(TWINKLY_STORAGE_KEY, host);
    } catch {
      // The check still works when storage is unavailable.
    }
    renderTwinklyUi();
  } catch (error) {
    if (seq !== twinklyCheckSeq) return;
    const message =
      error instanceof TypeError ? "Could not reach the local HexWeave server." : error.message;
    twinklyDevice = null;
    twinklyHostChecked = host;
    twinklyCheckState = "error";
    twinklyCheckError = `${message} Press Enter to try again.`;
    renderTwinklyUi();
  }
}

async function pushCurrentToTwinkly() {
  if (
    twinklyPushState === "pushing" ||
    twinklyLayoutBusy ||
    twinklyCheckState !== "ok" ||
    !twinklyDevice
  ) {
    return;
  }
  const host = canonicalIpv4(twinklyHostInput.value);
  if (
    !host ||
    host !== twinklyHostChecked ||
    !twinklyCompatibility(twinklyDevice).ok
  ) {
    return;
  }
  let bytes;
  try {
    bytes = twinklyMovieBytes(frames, {
      colorProfile: twinklyColorProfileId,
      manualProfile,
    });
  } catch (error) {
    twinklyCheckState = "error";
    twinklyCheckError = `${error.message} Press Enter to check again.`;
    renderTwinklyUi();
    return;
  }
  const frameCount = frames.length;
  const ledCount = geometry.leds.length;
  const byteCount = bytes.length;
  twinklyPushState = "pushing";
  twinklyPushFrames = frameCount;
  twinklyPushBytes = byteCount;
  renderTwinklyUi();
  statusLabel.textContent = `Pushing ${frameCount} frame(s) to Twinkly at ${host}…`;
  try {
    const query = new URLSearchParams({
      host,
      fps: String(fps),
      ledCount: String(ledCount),
    });
    const response = await fetch(`/api/twinkly/push?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.ok || !data.device) {
      throw new Error(data?.error || `Push failed (HTTP ${response.status}).`);
    }
    twinklyDevice = data.device;
    twinklyHostChecked = host;
    twinklyCheckState = "ok";
    twinklyCheckError = "";
    twinklyPushState = "pushed";
    twinklyPushFrames = frameCount;
    twinklyPushBytes = byteCount;
    statusLabel.textContent = `Pushed ${frameCount} frame(s) to ${twinklyDevice.name}; playing now.`;
    renderTwinklyUi();
  } catch (error) {
    const message =
      error instanceof TypeError ? "Could not reach the local HexWeave server." : error.message;
    twinklyDevice = null;
    twinklyHostChecked = host;
    twinklyCheckState = "error";
    twinklyCheckError = `${message} Press Enter to check again.`;
    twinklyPushState = "idle";
    statusLabel.textContent = `Could not push to Twinkly: ${message}`;
    renderTwinklyUi();
  }
}

async function loadControllerLayout() {
  if (
    twinklyLayoutBusy ||
    twinklyPushState === "pushing" ||
    twinklyCheckState !== "ok" ||
    !twinklyDevice
  ) {
    return;
  }
  const host = canonicalIpv4(twinklyHostInput.value);
  if (!host || host !== twinklyHostChecked) return;
  const expectedCount = geometry.leds.length;
  const revision = editRevision;
  twinklyLayoutBusy = true;
  renderTwinklyUi();
  statusLabel.textContent = `Importing LED layout from Twinkly at ${host}…`;
  setInlineStatus(geometryStatus, "Importing the controller layout…", "busy");
  try {
    const response = await fetch("/api/twinkly/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.ok || !data.geometry) {
      throw new Error(data?.error || `Layout download failed (HTTP ${response.status}).`);
    }
    const nextGeometry = validateGeometry(data.geometry);
    if (nextGeometry.leds.length !== expectedCount) {
      throw new Error(
        `Controller layout has ${nextGeometry.leds.length} LEDs but the editor has ${expectedCount}.`,
      );
    }
    if (revision !== editRevision) {
      throw new Error("Project changed during layout import; import cancelled.");
    }
    twinklyLayoutBusy = false;
    twinklyDevice = data.device ?? twinklyDevice;
    twinklyCheckState = "ok";
    recordHistory();
    geometry = {
      ...nextGeometry,
      name: nextGeometry.name ?? "twinkly-controller",
      source: "controller",
      sourceName: host,
    };
    fitView();
    refresh();
    statusLabel.textContent = `Imported the controller layout (${geometry.leds.length} LEDs). Undo to restore the previous geometry.`;
    setInlineStatus(geometryStatus, `Imported ${geometry.leds.length} LEDs from ${host}.`, "ok");
    renderTwinklyUi();
  } catch (error) {
    twinklyLayoutBusy = false;
    const message =
      error instanceof TypeError ? "Could not reach the local HexWeave server." : error.message;
    statusLabel.textContent = `Could not import controller layout: ${message}`;
    setInlineStatus(geometryStatus, `Could not import controller layout: ${message}`, "error");
    renderTwinklyUi();
  }
}

twinklyPushButton.addEventListener("click", pushCurrentToTwinkly);
twinklyLayoutButton.addEventListener("click", loadControllerLayout);

twinklyHostInput.addEventListener("input", () => {
  if (twinklyPushState === "pushing" || twinklyLayoutBusy) return;
  twinklyCheckSeq++;
  clearTimeout(twinklyCheckTimer);
  twinklyCheckTimer = 0;
  twinklyDevice = null;
  twinklyHostChecked = "";
  twinklyCheckState = "idle";
  twinklyCheckError = "";
  twinklyPushState = "idle";
  renderTwinklyUi();
  const host = canonicalIpv4(twinklyHostInput.value);
  if (!host) return;
  twinklyCheckTimer = setTimeout(() => {
    twinklyCheckTimer = 0;
    if (canonicalIpv4(twinklyHostInput.value) === host) checkTwinklyNow();
  }, 500);
});

twinklyHostInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (twinklyPushState === "pushing" || twinklyLayoutBusy) return;
  checkTwinklyNow();
});

twinklyHostInput.addEventListener("blur", () => {
  if (twinklyPushState === "pushing" || twinklyLayoutBusy) return;
  const host = canonicalIpv4(twinklyHostInput.value);
  if (!host) return;
  if (twinklyHostChecked === host && (twinklyCheckState === "ok" || twinklyCheckState === "checking")) {
    return;
  }
  if (twinklyCheckTimer) {
    clearTimeout(twinklyCheckTimer);
    twinklyCheckTimer = 0;
  }
  checkTwinklyNow();
});

let savedTwinklyHost = "";
try {
  savedTwinklyHost = canonicalIpv4(localStorage.getItem(TWINKLY_STORAGE_KEY) ?? "");
} catch {
  // Keep the field empty when storage is unavailable.
}
if (savedTwinklyHost) {
  twinklyHostInput.value = savedTwinklyHost;
  checkTwinklyNow();
} else {
  renderTwinklyUi();
}

function saveProjectJson() {
  const exported = animationToJSON(frames, geometry, { fps });
  download(JSON.stringify(exported, null, 2), "hexweave-animation.json", "application/json");
  hasUnsavedChanges = false;
  statusLabel.textContent = `Saved project JSON with ${frames.length} frame(s), ${geometry.leds.length} LEDs.`;
}

$("export-json").addEventListener("click", saveProjectJson);

$("export-movie").addEventListener("click", () => {
  const bytes = twinklyMovieBytes(frames, {
    colorProfile: twinklyColorProfileId,
    manualProfile,
  });
  const manifest = movieManifest(frames, fps, {
    colorProfile: twinklyColorProfileId,
    manualProfile,
  });
  download(bytes, "frames.rgb", "application/octet-stream");
  download(JSON.stringify(manifest, null, 2), "manifest.json", "application/json");
  const profileNote =
    twinklyColorProfileId === DEFAULT_TWINKLY_COLOR_PROFILE
      ? ""
      : ` · profile ${twinklyProfileLabel(twinklyColorProfileId)}`;
  statusLabel.textContent = `Exported ${frames.length} frame(s), ${bytes.length} bytes, plus manifest.json${profileNote}.`;
});

$("export-png").addEventListener("click", () => {
  try {
    const { bytes, width, height } = frameToPng(frames[frameIndex], geometry);
    download(bytes, "hexweave.png", "image/png");
    statusLabel.textContent = `Exported ${width}×${height} PNG (${Math.ceil(bytes.length / 1024)} KB).`;
  } catch (error) {
    statusLabel.textContent = `Could not export PNG: ${error.message}`;
  }
});

$("export-gif").addEventListener("click", () => {
  try {
    const { bytes, width, height } = encodeAnimationGif(frames, geometry, { fps });
    download(bytes, "hexweave.gif", "image/gif");
    const kilobytes = Math.ceil(bytes.length / 1024);
    const tooBig = bytes.length > 2 * 1024 * 1024;
    statusLabel.textContent = `Exported ${width}×${height} GIF, ${frames.length} frame(s), ${kilobytes} KB${
      tooBig ? " — over Twinkly's 2 MB import limit." : "."
    }`;
  } catch (error) {
    statusLabel.textContent = `Could not export GIF: ${error.message}`;
  }
});

$("export-video").addEventListener("click", async () => {
  if (videoBusy) return;
  if (typeof MediaRecorder === "undefined") {
    statusLabel.textContent = "Could not export video: MediaRecorder is not available in this browser.";
    return;
  }
  videoBusy = true;
  let stream = null;
  const exportFrames = frames.map((frame) => Uint8ClampedArray.from(frame));
  const exportGeometry = geometry;
  const exportFps = fps;
  try {
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    if (typeof exportCanvas.captureStream !== "function") {
      throw new Error("canvas.captureStream is not supported.");
    }
    const exportCtx = exportCanvas.getContext("2d");
    stream = exportCanvas.captureStream(exportFps);
    const mimeType = chooseRecordingMimeType((type) => MediaRecorder.isTypeSupported?.(type) ?? false);
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (event) => reject(event.error ?? new Error("Video recording failed."));
    });
    const exportView = computeView(exportGeometry.leds, exportCanvas.width, exportCanvas.height, 56, 1);
    setPlaying(false);
    statusLabel.textContent = `Recording ${exportFrames.length} frame(s) at ${exportFps} fps…`;
    recorder.start();
    try {
      const start = performance.now();
      for (let index = 0; index < exportFrames.length; index++) {
        drawScene(exportCtx, exportGeometry, exportFrames[index], null, exportView, {
          brightness: 1,
          glow: false,
        });
        const target = start + ((index + 1) * 1000) / exportFps;
        const wait = target - performance.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      }
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
    }
    await stopped;
    const recordedType = recorder.mimeType || mimeType || "video/webm";
    const blob = new Blob(chunks, { type: recordedType });
    const extension = recordedType.includes("mp4") ? "mp4" : "webm";
    download(blob, `hexweave-preview.${extension}`, recordedType);
    statusLabel.textContent = `Exported ${exportFrames.length}-frame ${extension.toUpperCase()} video (${Math.ceil(
      blob.size / 1024,
    )} KB).`;
  } catch (error) {
    statusLabel.textContent = `Could not export video: ${error.message}`;
  } finally {
    stream?.getTracks?.().forEach((track) => track.stop());
    videoBusy = false;
  }
});

layoutFile.addEventListener("change", async () => {
  const file = layoutFile.files[0];
  if (!file) return;
  const revision = editRevision;
  try {
    const nextGeometry = parseGeometry(JSON.parse(await file.text()));
    if (revision !== editRevision) {
      statusLabel.textContent = "Layout load cancelled because the project changed.";
      return;
    }
    if (
      !confirmDiscardCurrent(
        `Loading layout ${file.name} will replace the current animation and clear undo history. Continue?`,
      )
    ) {
      statusLabel.textContent = "Layout load cancelled; current project kept.";
      setInlineStatus(geometryStatus, "Layout load cancelled; current project kept.");
      return;
    }
    setPlaying(false);
    geometry = { ...nextGeometry, source: "file", sourceName: file.name };
    frames = [createFrame(geometry.leds.length)];
    invalidateFrameStrip();
    frameClipboard = null;
    selectedIndex = null;
    frameIndex = 0;
    clearHistory();
    hasUnsavedChanges = false;
    fitView();
    refresh();
    statusLabel.textContent = `Loaded ${geometry.leds.length} LEDs from ${file.name}.`;
    setInlineStatus(geometryStatus, `Loaded ${geometry.leds.length} LEDs from ${file.name}.`, "ok");
  } catch (error) {
    statusLabel.textContent = `Could not load layout: ${error.message}`;
    setInlineStatus(geometryStatus, `Could not load layout: ${error.message}`, "error");
  } finally {
    layoutFile.value = "";
  }
});

resetGeometryButton.addEventListener("click", () => {
  const nextGeometry = matrix480Geometry();
  if (nextGeometry.leds.length !== geometry.leds.length) {
    const message = `Built-in layout has ${nextGeometry.leds.length} LEDs; the current animation has ${geometry.leds.length}.`;
    statusLabel.textContent = message;
    setInlineStatus(geometryStatus, message, "error");
    return;
  }
  if (geometry.source === "built-in" && geometriesEquivalent(geometry, nextGeometry)) {
    statusLabel.textContent = "Already using the built-in Matrix 480 layout.";
    setInlineStatus(geometryStatus, "Already using the built-in Matrix 480 layout.");
    return;
  }
  recordHistory();
  geometry = nextGeometry;
  fitView();
  refresh();
  statusLabel.textContent = "Reset to the built-in Matrix 480 layout (Undo to restore the previous geometry).";
  setInlineStatus(geometryStatus, "Reset to the built-in Matrix 480 layout.", "ok");
});

$("export-geometry").addEventListener("click", () => {
  const exported = { name: geometry.name, leds: geometry.leds };
  download(JSON.stringify(exported, null, 2), "hexweave-geometry.json", "application/json");
  statusLabel.textContent = `Exported geometry JSON with ${geometry.leds.length} LEDs.`;
});

animationFile.addEventListener("change", async () => {
  const file = animationFile.files[0];
  if (!file) return;
  const revision = editRevision;
  try {
    const loaded = parseAnimationJSON(JSON.parse(await file.text()));
    if (revision !== editRevision) {
      statusLabel.textContent = "Opening animation cancelled because the project changed.";
      return;
    }
    if (
      !confirmDiscardCurrent(
        `Opening ${file.name} will replace the current animation and clear undo history. Continue?`,
      )
    ) {
      statusLabel.textContent = "Opening animation cancelled; current project kept.";
      return;
    }
    setPlaying(false);
    const incomingGeometry = {
      ...loaded.geometry,
      source: "animation",
      sourceName: file.name,
    };
    const chosenGeometry = chooseGeometryForIncoming(incomingGeometry, "This animation");
    if (!chosenGeometry) {
      statusLabel.textContent = "Opening animation cancelled; active geometry was kept.";
      return;
    }
    geometry = chosenGeometry;
    frames = loaded.frames;
    invalidateFrameStrip();
    fps = loaded.fps;
    fpsInput.value = String(fps);
    frameIndex = 0;
    selectedIndex = null;
    frameClipboard = null;
    clearHistory();
    hasUnsavedChanges = false;
    fitView();
    refresh();
    const geometryNote =
      chosenGeometry === incomingGeometry
        ? `using file geometry “${chosenGeometry.name ?? "geometry"}”`
        : "using the active geometry";
    statusLabel.textContent = `Opened ${frames.length} frame(s), ${fps} fps, ${geometry.leds.length} LEDs (${geometryNote}).`;
  } catch (error) {
    statusLabel.textContent = `Could not open animation: ${error.message}`;
  } finally {
    animationFile.value = "";
  }
});

function replaceFrames(importedFrames, importedFps = null) {
  const frameSize = geometry.leds.length * 3;
  if (
    !Array.isArray(importedFrames) ||
    importedFrames.length === 0 ||
    importedFrames.length > MAX_FRAMES ||
    importedFrames.some((frame) => !frame || frame.length !== frameSize)
  ) {
    throw new Error(`Imported frames must be 1-${MAX_FRAMES} frames of ${frameSize} bytes.`);
  }
  if (
    !confirmDiscardCurrent(
      "Importing will replace the current animation and clear undo history. Continue?",
    )
  ) {
    statusLabel.textContent = "Import cancelled; current animation kept.";
    return false;
  }
  setPlaying(false);
  frames = importedFrames;
  invalidateFrameStrip();
  frameIndex = 0;
  if (importedFps !== null) {
    fps = Math.min(30, Math.max(0.5, importedFps));
    fpsInput.value = String(Math.round(fps * 100) / 100);
  }
  clearHistory();
  hasUnsavedChanges = true;
  refresh();
  return true;
}

imageFile.addEventListener("change", async () => {
  const file = imageFile.files[0];
  if (!file) return;
  const revision = editRevision;
  try {
    if (file.type === "image/gif" || /\.gif$/i.test(file.name ?? "")) {
      const buffer = await file.arrayBuffer();
      if (revision !== editRevision) {
        statusLabel.textContent = "GIF import cancelled because the project changed.";
        return;
      }
      const decoded = decodeGif(new Uint8Array(buffer), { maxFrames: MAX_FRAMES });
      const delays = decoded.frames.map((frame) => frame.delayMs).filter((delay) => delay > 0);
      const averageDelay = delays.length
        ? delays.reduce((sum, delay) => sum + delay, 0) / delays.length
        : 100;
      const gifFps = Math.min(30, Math.max(1, Math.round(1000 / averageDelay)));
      const options = { fit: imageFit.value, sample: imageSample.value };
      const importedFrames = decoded.frames.map((frame) =>
        sampleImageToFrame(
          geometry.leds,
          { width: decoded.width, height: decoded.height, data: frame.rgba },
          options,
        ),
      );
      if (!replaceFrames(importedFrames, gifFps)) return;
      statusLabel.textContent = `Imported GIF ${decoded.width}×${decoded.height}, ${importedFrames.length} frame(s), ${gifFps} fps (${geometry.leds.length} LEDs).`;
      return;
    }

    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener(
          "error",
          () => reject(new Error("Could not decode image.")),
          { once: true },
        );
        image.src = url;
      });
      if (revision !== editRevision) {
        statusLabel.textContent = "Image import cancelled because the project changed.";
        return;
      }
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height) throw new Error("Image has no pixels.");
      if (width * height > MAX_IMPORT_IMAGE_PIXELS) {
        throw new Error(`Image is too large to import (${width}×${height}).`);
      }
      const rasterScale = Math.min(1, MAX_RASTER_SIDE / Math.max(width, height));
      const rasterWidth = Math.max(1, Math.round(width * rasterScale));
      const rasterHeight = Math.max(1, Math.round(height * rasterScale));
      const raster = document.createElement("canvas");
      raster.width = rasterWidth;
      raster.height = rasterHeight;
      const rasterCtx = raster.getContext("2d");
      rasterCtx.drawImage(image, 0, 0, rasterWidth, rasterHeight);
      const pixels = rasterCtx.getImageData(0, 0, rasterWidth, rasterHeight);
      const frame = sampleImageToFrame(
        geometry.leds,
        { width: rasterWidth, height: rasterHeight, data: pixels.data },
        {
          fit: imageFit.value,
          sample: imageSample.value,
          sourceWidth: width,
          sourceHeight: height,
        },
      );
      if (!replaceFrames([frame])) return;
      statusLabel.textContent = `Imported ${width}×${height} image (${geometry.leds.length} LEDs).`;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (error) {
    statusLabel.textContent = `Could not import image or GIF: ${error.message}`;
  } finally {
    imageFile.value = "";
  }
});

function seekVideo(video, time) {
  return new Promise((resolve, reject) => {
    const target = Math.min(
      Math.max(0, time),
      Math.max(0, video.duration - 0.001),
    );
    if (Math.abs(video.currentTime - target) < 0.0005 && video.readyState >= 2) {
      resolve();
      return;
    }
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Video seek failed."));
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = target;
  });
}

async function decodeVideoToFrames(file, revision) {
  const importGeometry = geometry;
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener("loadedmetadata", onMeta);
        video.removeEventListener("error", onError);
      };
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Could not decode video file."));
      };
      video.addEventListener("loadedmetadata", onMeta, { once: true });
      video.addEventListener("error", onError, { once: true });
      video.src = url;
      video.load?.();
    });
    if (video.readyState < 2) {
      await new Promise((resolve, reject) => {
        video.addEventListener("loadeddata", () => resolve(), { once: true });
        video.addEventListener(
          "error",
          () => reject(new Error("Video has no decodable frames.")),
          { once: true },
        );
      });
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Video has no duration.");
    }
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("Video has no picture.");
    }
    const requestedFps = Math.min(30, Math.max(1, Number(fpsInput.value) || 10));
    const { fps: sampleFps, times } = videoFrameTimes(duration, requestedFps, {
      maxFrames: MAX_FRAMES,
    });
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const raster = document.createElement("canvas");
    raster.width = width;
    raster.height = height;
    const rasterCtx = raster.getContext("2d");
    const importedFrames = [];
    const options = { fit: imageFit.value, sample: imageSample.value };
    for (let index = 0; index < times.length; index++) {
      if (revision !== editRevision) return null;
      if (index > 0 || times[index] > 0) {
        await seekVideo(video, times[index]);
      }
      if (revision !== editRevision) return null;
      if (geometry !== importGeometry) {
        throw new Error("Geometry changed during video import; import cancelled.");
      }
      rasterCtx.drawImage(video, 0, 0, width, height);
      const pixels = rasterCtx.getImageData(0, 0, width, height);
      importedFrames.push(
        sampleImageToFrame(
          importGeometry.leds,
          { width, height, data: pixels.data },
          options,
        ),
      );
      statusLabel.textContent = `Importing video frame ${index + 1} / ${times.length}…`;
      if (index % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { frames: importedFrames, fps: Math.round(sampleFps * 100) / 100 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

videoFile.addEventListener("change", async () => {
  const file = videoFile.files[0];
  if (!file) return;
  const revision = editRevision;
  try {
    const decoded = await decodeVideoToFrames(file, revision);
    if (!decoded || revision !== editRevision) {
      statusLabel.textContent = "Video import cancelled because the project changed.";
      return;
    }
    if (!replaceFrames(decoded.frames, decoded.fps)) return;
    statusLabel.textContent = `Imported video: ${decoded.frames.length} frame(s) at ${decoded.fps} fps (${geometry.leds.length} LEDs).`;
  } catch (error) {
    statusLabel.textContent = `Could not import video: ${error.message}`;
  } finally {
    videoFile.value = "";
  }
});

ledSizeInput.addEventListener("input", () => {
  ledScale = Number(ledSizeInput.value);
  view = setLedScale(view, ledScale);
  render();
});

brightnessInput.addEventListener("input", () => {
  previewBrightness = Number(brightnessInput.value);
  render();
});

glowInput.addEventListener("change", () => {
  previewGlow = glowInput.checked;
  render();
});

const LAYOUT_STORAGE_KEY = "hexweave-layout";

function readSavedLayout() {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "null");
  } catch {
    return null;
  }
}

function setupWidgetLayout() {
  const layout = $("layout");
  if (!layout || typeof layout.querySelectorAll !== "function") return;
  const cards = [...layout.querySelectorAll(".widget")];
  if (!cards.length) return;
  const byId = new Map(cards.map((card) => [card.dataset.widget, card]));
  const ids = cards.map((card) => card.dataset.widget);
  const state = sanitizeLayout(readSavedLayout(), ids);
  let dragged = null;
  let dropTarget = null;
  let domOrderKey = "";
  let scheduled = 0;
  const placeholder = document.createElement("div");
  placeholder.className = "layout-drop-placeholder";
  placeholder.hidden = true;
  layout.append(placeholder);
  const gap = 16;

  function isNarrow() {
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(max-width: 980px)").matches;
    }
    return typeof window.innerWidth === "number" && window.innerWidth <= 980;
  }

  function contentBox() {
    const rect = layout.getBoundingClientRect();
    const style =
      typeof window.getComputedStyle === "function" ? window.getComputedStyle(layout) : null;
    const padLeft = parseFloat(style?.paddingLeft) || 0;
    const padRight = parseFloat(style?.paddingRight) || 0;
    const padTop = parseFloat(style?.paddingTop) || 0;
    const padBottom = parseFloat(style?.paddingBottom) || 0;
    return {
      width: Math.max(0, rect.width - padLeft - padRight),
      padLeft,
      padTop,
      padBottom,
    };
  }

  function setPx(element, prop, value) {
    if (element.style[prop] !== value) element.style[prop] = value;
  }

  function syncDomOrder() {
    if (dragged) return;
    const idsInOrder = state.columnItems.flat();
    const key = idsInOrder.join("|");
    if (key === domOrderKey) return;
    domOrderKey = key;
    for (const id of idsInOrder) {
      const card = byId.get(id);
      if (card) layout.append(card);
    }
  }

  function showDropMarker(target) {
    if (!target) {
      placeholder.hidden = true;
      return;
    }
    const box = contentBox();
    const colWidth = Math.max(0, (box.width - gap * (LAYOUT_COLUMNS - 1)) / LAYOUT_COLUMNS);
    const items = state.columnItems[target.col].filter(
      (id) => id !== dragged?.dataset.widget,
    );
    const layoutRect = layout.getBoundingClientRect();
    const x = box.padLeft + target.col * (colWidth + gap);
    let top = box.padTop;
    if (items.length > 0 && target.index < items.length) {
      const rect = byId.get(items[target.index]).getBoundingClientRect();
      top = rect.top - layoutRect.top - gap / 2;
    } else if (items.length > 0) {
      const rect = byId.get(items.at(-1)).getBoundingClientRect();
      top = rect.bottom - layoutRect.top + gap / 2;
    }
    placeholder.hidden = false;
    placeholder.style.left = `${x}px`;
    placeholder.style.top = `${top}px`;
    placeholder.style.width = `${colWidth}px`;
  }

  function dropTargetFromEvent(event) {
    const rect = layout.getBoundingClientRect();
    const box = contentBox();
    const colWidth = Math.max(0, (box.width - gap * (LAYOUT_COLUMNS - 1)) / LAYOUT_COLUMNS);
    const x = event.clientX - rect.left - box.padLeft;
    const col = Math.max(
      0,
      Math.min(LAYOUT_COLUMNS - 1, Math.floor(x / Math.max(1, colWidth + gap))),
    );
    const items = state.columnItems[col].filter((id) => id !== dragged?.dataset.widget);
    let index = items.length;
    for (let i = 0; i < items.length; i++) {
      const cardRect = byId.get(items[i]).getBoundingClientRect();
      if (event.clientY < cardRect.top + cardRect.height / 2) {
        index = i;
        break;
      }
    }
    return { col, index };
  }

  function clearDrag() {
    dragged?.classList.remove("dragging");
    dragged = null;
    dropTarget = null;
    placeholder.hidden = true;
  }

  function applyLayout() {
    for (const id of ids) {
      const card = byId.get(id);
      const height = state.sizes[id].height;
      if (height) {
        setPx(card, "height", `${height}px`);
        card.classList.add("is-sized");
      } else {
        setPx(card, "height", "");
        card.classList.remove("is-sized");
      }
    }
    syncDomOrder();
    if (isNarrow()) {
      layout.classList.remove("is-packed");
      for (const card of byId.values()) {
        setPx(card, "left", "");
        setPx(card, "top", "");
        setPx(card, "width", "");
      }
      setPx(layout, "height", "");
      return;
    }
    layout.classList.add("is-packed");
    const box = contentBox();
    if (box.width <= 0) return;
    const colWidth = Math.max(0, (box.width - gap * (LAYOUT_COLUMNS - 1)) / LAYOUT_COLUMNS);
    for (const id of ids) setPx(byId.get(id), "width", `${colWidth}px`);
    const heights = new Map();
    for (const id of ids) {
      const height = byId.get(id).getBoundingClientRect().height;
      if (!(height > 0)) {
        scheduleLayout();
        return;
      }
      heights.set(id, height);
    }
    let bottom = 0;
    for (let col = 0; col < LAYOUT_COLUMNS; col++) {
      let y = 0;
      for (const id of state.columnItems[col]) {
        const card = byId.get(id);
        setPx(card, "left", `${box.padLeft + col * (colWidth + gap)}px`);
        setPx(card, "top", `${box.padTop + y}px`);
        setPx(card, "width", `${colWidth}px`);
        y += heights.get(id) + gap;
      }
      if (y > 0) bottom = Math.max(bottom, y - gap);
    }
    setPx(layout, "height", `${box.padTop + bottom + box.padBottom}px`);
  }

  function scheduleLayout() {
    if (scheduled) return;
    if (typeof requestAnimationFrame !== "function") {
      applyLayout();
      return;
    }
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      applyLayout();
    });
  }

  function saveState() {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Layout still works for this page load when storage is unavailable.
    }
  }

  function resetCard(card) {
    state.sizes[card.dataset.widget].height = null;
    applyLayout();
    saveState();
  }

  for (const card of byId.values()) {
    const id = card.dataset.widget;
    const dragHandle = card.querySelector(".widget-drag");
    const resizeHandle = card.querySelector(".widget-resize");
    const details = card.querySelector("details");

    details?.addEventListener("toggle", () => scheduleLayout());
    dragHandle?.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    dragHandle?.addEventListener("dragstart", (event) => {
      dragged = card;
      dropTarget = null;
      card.classList.add("dragging");
      try {
        event.dataTransfer?.setData("text/plain", id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      } catch {
        // Some browsers restrict dataTransfer writes; reordering still works.
      }
    });
    dragHandle?.addEventListener("dragend", () => {
      clearDrag();
      applyLayout();
      saveState();
    });
    dragHandle?.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      let next;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        next = moveWidgetBy(state.columnItems, id, event.key === "ArrowRight" ? 1 : -1, 0);
      } else {
        next = moveWidgetBy(state.columnItems, id, 0, event.key === "ArrowDown" ? 1 : -1);
      }
      if (next === state.columnItems) return;
      state.columnItems = next;
      applyLayout();
      saveState();
      byId.get(id)?.querySelector(".widget-drag")?.focus();
    });

    resizeHandle?.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      resizeHandle.setPointerCapture?.(event.pointerId);
      const startY = event.clientY;
      const startHeight = card.getBoundingClientRect().height;
      const onMove = (moveEvent) => {
        const dy = moveEvent.clientY - startY;
        if (Math.abs(dy) <= 4) return;
        const nextHeight = clampHeight(startHeight + dy) ?? startHeight;
        if (nextHeight !== state.sizes[id].height) {
          state.sizes[id].height = nextHeight;
          applyLayout();
        }
      };
      const onUp = () => {
        window.removeEventListener?.("pointermove", onMove);
        window.removeEventListener?.("pointerup", onUp);
        window.removeEventListener?.("pointercancel", onUp);
        resizeHandle.releasePointerCapture?.(event.pointerId);
        saveState();
      };
      window.addEventListener?.("pointermove", onMove);
      window.addEventListener?.("pointerup", onUp);
      window.addEventListener?.("pointercancel", onUp);
    });
    resizeHandle?.addEventListener("dblclick", () => resetCard(card));
  }

  layout.addEventListener("dragover", (event) => {
    if (!dragged) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dropTarget = dropTargetFromEvent(event);
    showDropMarker(dropTarget);
  });
  layout.addEventListener("drop", (event) => {
    if (!dragged) return;
    event.preventDefault();
    if (dropTarget) {
      state.columnItems = moveWidgetTo(
        state.columnItems,
        dragged.dataset.widget,
        dropTarget.col,
        dropTarget.index,
      );
      saveState();
    }
    clearDrag();
    applyLayout();
  });

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(layout);
    for (const card of byId.values()) observer.observe(card);
  }
  window.addEventListener?.("resize", scheduleLayout);

  applyLayout();
}

function currentTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function syncThemeToggle() {
  const light = currentTheme() === "light";
  const label = light ? "Switch to dark mode" : "Switch to light mode";
  themeToggle.setAttribute?.("aria-pressed", String(light));
  themeToggle.setAttribute?.("aria-label", label);
  themeToggle.title = label;
}

themeToggle.addEventListener("click", () => {
  const next = currentTheme() === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("hexweave-theme", next);
  } catch {
    // Theme still applies for this page load when storage is unavailable.
  }
  syncThemeToggle();
});
syncThemeToggle();
setupWidgetLayout();
setupEditorLiveBridge();
syncPalette();
setTool(tool);
syncHistoryButtons();
window.addEventListener?.("beforeunload", (event) => {
  if (!hasUnsavedChanges) return;
  event.preventDefault();
  event.returnValue = "";
});

fitView();
refresh();
