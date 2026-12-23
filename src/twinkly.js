import { randomBytes } from "node:crypto";

const CHECK_TIMEOUT_MS = 4000;
const UPLOAD_TIMEOUT_MS = 15000;
const OK_CODE = 1000;

export class TwinklyError extends Error {
  constructor(message, { status = 502, httpStatus, code } = {}) {
    super(message);
    this.name = "TwinklyError";
    this.status = status;
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

/** Accept only a plain IPv4 address (no scheme, port or path) and return its canonical form. */
export function normalizeTwinklyHost(value) {
  if (typeof value !== "string") {
    throw new TwinklyError("Enter the controller's IPv4 address.", { status: 400 });
  }
  const parts = value.trim().split(".");
  const valid =
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  if (!valid) {
    throw new TwinklyError("Enter an IPv4 address such as 192.168.4.1.", { status: 400 });
  }
  return parts.map(Number).join(".");
}

function flattenedData(data) {
  const result = data?.result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return { ...data, ...result };
  }
  return data && typeof data === "object" ? data : {};
}

function responseCode(data) {
  const code = Number(flattenedData(data).code);
  return Number.isInteger(code) ? code : null;
}

function ensureOk(data, action) {
  const code = responseCode(data);
  if (code === OK_CODE) return;
  throw new TwinklyError(`${action} failed${code === null ? "" : ` (controller code ${code})`}.`, {
    code: code ?? undefined,
  });
}

function stringOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function controllerBase(host, origin) {
  return (origin ?? `http://${host}`).replace(/\/+$/, "");
}

async function requestJson(fetchImpl, url, options = {}, timeoutMs = CHECK_TIMEOUT_MS) {
  let response;
  try {
    response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new TwinklyError("The controller did not answer in time.", { status: 504 });
    }
    throw new TwinklyError("Could not reach a Twinkly controller at this address.", { status: 502 });
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Handled below as an unexpected response.
  }
  if (!response.ok) {
    const code = responseCode(data);
    throw new TwinklyError(
      `The controller answered HTTP ${response.status}${code === null ? "" : ` (code ${code})`}.`,
      { httpStatus: response.status, code: code ?? undefined },
    );
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new TwinklyError("The controller returned an unexpected response.");
  }
  return data;
}

function normalizeDevice(data, apiVersion) {
  const flat = flattenedData(data);
  const ledCount = Number(flat.number_of_led);
  if (!Number.isInteger(ledCount) || ledCount <= 0) {
    throw new TwinklyError("The controller did not report a valid LED count.");
  }
  const capacityValue = Number(flat.movie_capacity);
  const capacity = Number.isInteger(capacityValue) && capacityValue > 0 ? capacityValue : null;
  const bytesPerLedValue = Number(flat.bytes_per_led);
  return {
    apiVersion,
    name: stringOrNull(flat.device_name) ?? "Twinkly",
    productCode: stringOrNull(flat.product_code),
    firmwareFamily: stringOrNull(flat.fw_family),
    ledCount,
    profile: stringOrNull(flat.led_profile)?.toUpperCase() ?? "",
    capacity,
    bytesPerLed: Number.isInteger(bytesPerLedValue) && bytesPerLedValue > 0 ? bytesPerLedValue : null,
  };
}

/** Read /gestalt without logging in. Tries v1 first, then v2 when v1 is not implemented. */
export async function checkTwinkly(
  host,
  { fetchImpl = fetch, origin, timeoutMs = CHECK_TIMEOUT_MS } = {},
) {
  const normalizedHost = normalizeTwinklyHost(host);
  const base = controllerBase(normalizedHost, origin);
  for (const apiVersion of [1, 2]) {
    let data;
    try {
      data = await requestJson(fetchImpl, `${base}/xled/v${apiVersion}/gestalt`, {}, timeoutMs);
    } catch (error) {
      if (apiVersion === 1 && error instanceof TwinklyError && error.httpStatus === 404) continue;
      throw error;
    }
    ensureOk(data, "Connection check");
    return normalizeDevice(data, apiVersion);
  }
  throw new TwinklyError("The controller did not return device details.");
}

async function login(fetchImpl, base, apiVersion, timeoutMs) {
  const challenge = randomBytes(32).toString("base64");
  const loginUrl = `${base}/xled/v${apiVersion}/login`;
  const loginData = await requestJson(
    fetchImpl,
    loginUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge }),
    },
    timeoutMs,
  );
  ensureOk(loginData, "Login");
  const flatLogin = flattenedData(loginData);
  const token = flatLogin.authentication_token;
  if (typeof token !== "string" || !token) {
    throw new TwinklyError("The controller did not return a login token.");
  }
  const challengeResponse = flatLogin["challenge-response"];
  const verifyBody =
    typeof challengeResponse === "string" && challengeResponse
      ? { "challenge-response": challengeResponse }
      : {};
  const verifyData = await requestJson(
    fetchImpl,
    `${base}/xled/v${apiVersion}/verify`,
    {
      method: "POST",
      headers: { "X-Auth-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify(verifyBody),
    },
    timeoutMs,
  );
  ensureOk(verifyData, "Login verification");
  return token;
}

/** Fetch the controller's authoritative LED layout coordinates (authenticated). */
export async function getTwinklyLayout(
  host,
  { fetchImpl = fetch, origin, timeoutMs = CHECK_TIMEOUT_MS } = {},
) {
  const normalizedHost = normalizeTwinklyHost(host);
  const base = controllerBase(normalizedHost, origin);
  const device = await checkTwinkly(normalizedHost, { fetchImpl, origin, timeoutMs });
  const token = await login(fetchImpl, base, device.apiVersion, timeoutMs);
  const data = await requestJson(
    fetchImpl,
    `${base}/xled/v${device.apiVersion}/led/layout/full`,
    { headers: { "X-Auth-Token": token } },
    timeoutMs,
  );
  ensureOk(data, "Layout download");
  const flat = flattenedData(data);
  if (!Array.isArray(flat.coordinates) || flat.coordinates.length === 0) {
    throw new TwinklyError("The controller did not return LED coordinates.");
  }
  if (flat.coordinates.length !== device.ledCount) {
    throw new TwinklyError(
      `The controller returned ${flat.coordinates.length} coordinates for ${device.ledCount} LEDs.`,
    );
  }
  return {
    device,
    layout: {
      coordinates: flat.coordinates,
      aspectXY: flat.aspectXY,
      aspectXZ: flat.aspectXZ,
      source: flat.source,
      synthesized: flat.synthesized,
    },
  };
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new TwinklyError(`Invalid ${label}.`, { status: 400 });
  }
  return number;
}

/** Upload raw RGB frames, configure playback and switch the controller to movie mode. */
export async function pushMovie(
  host,
  {
    bytes,
    ledCount,
    fps,
    fetchImpl = fetch,
    origin,
    timeoutMs = CHECK_TIMEOUT_MS,
    uploadTimeoutMs = UPLOAD_TIMEOUT_MS,
  } = {},
) {
  const normalizedHost = normalizeTwinklyHost(host);
  const leds = positiveInteger(ledCount, "LED count");
  const framesPerSecond = Number(fps);
  if (!Number.isFinite(framesPerSecond) || framesPerSecond <= 0 || framesPerSecond > 240) {
    throw new TwinklyError("Invalid frame rate.", { status: 400 });
  }
  if (!(bytes instanceof Uint8Array)) {
    throw new TwinklyError("Invalid movie data.", { status: 400 });
  }
  const frameSize = leds * 3;
  if (bytes.length === 0 || bytes.length % frameSize !== 0) {
    throw new TwinklyError(
      `Movie data must contain whole ${frameSize}-byte RGB frames.`,
      { status: 400 },
    );
  }
  const frameCount = bytes.length / frameSize;
  const frameDelay = Math.max(1, Math.round(1000 / framesPerSecond));
  const base = controllerBase(normalizedHost, origin);

  const device = await checkTwinkly(normalizedHost, { fetchImpl, origin, timeoutMs });
  if (device.profile !== "RGB") {
    throw new TwinklyError(
      `The controller reports ${device.profile || "an unknown"} LEDs; only RGB controllers are supported right now.`,
      { status: 422 },
    );
  }
  if (device.ledCount !== leds) {
    throw new TwinklyError(
      `The animation has ${leds} LEDs but the controller reports ${device.ledCount}.`,
      { status: 422 },
    );
  }
  if (device.capacity !== null && frameCount > device.capacity) {
    throw new TwinklyError(
      `The animation has ${frameCount} frames but the controller holds up to ${device.capacity}.`,
      { status: 422 },
    );
  }

  const apiBase = `${base}/xled/v${device.apiVersion}`;
  const token = await login(fetchImpl, base, device.apiVersion, timeoutMs);
  const authHeaders = { "X-Auth-Token": token };
  const modePath = device.apiVersion >= 2 ? "application/mode" : "led/mode";
  let currentMode = null;
  try {
    const modeData = await requestJson(
      fetchImpl,
      `${apiBase}/${modePath}`,
      { headers: authHeaders },
      timeoutMs,
    );
    if (responseCode(modeData) === OK_CODE) {
      currentMode = flattenedData(modeData).mode ?? null;
    }
  } catch {
    // Older or unusual firmware may not support reading mode; fall back to setting it.
  }

  const uploadData = await requestJson(
    fetchImpl,
    `${apiBase}/led/movie/full`,
    {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/octet-stream" },
      body: Buffer.from(bytes),
    },
    uploadTimeoutMs,
  );
  ensureOk(uploadData, "Movie upload");
  const reportedFrames = Number(flattenedData(uploadData).frames_number);
  if (Number.isInteger(reportedFrames) && reportedFrames !== frameCount) {
    throw new TwinklyError(
      `The controller accepted ${reportedFrames} of ${frameCount} frames.`,
      { status: 502 },
    );
  }

  const configData = await requestJson(
    fetchImpl,
    `${apiBase}/led/movie/config`,
    {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        frame_delay: frameDelay,
        frames_number: frameCount,
        leds_number: leds,
      }),
    },
    timeoutMs,
  );
  ensureOk(configData, "Movie configuration");

  if (currentMode !== "movie") {
    const modeData = await requestJson(
      fetchImpl,
      `${apiBase}/${modePath}`,
      {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "movie" }),
      },
      timeoutMs,
    );
    ensureOk(modeData, "Playback start");
  }

  return { device, frames: frameCount, bytes: bytes.length };
}
