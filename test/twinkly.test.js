import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  TwinklyError,
  checkTwinkly,
  getTwinklyLayout,
  normalizeTwinklyHost,
  pushMovie,
} from "../src/twinkly.js";

async function startMockController({
  apiVersion = 1,
  profile = "RGB",
  ledCount = 480,
  capacity = 100,
  reportedFrames = null,
  currentMode = "color",
  modeGetStatus = 200,
} = {}) {
  const token = "mock-token";
  const challengeResponse = "mock-challenge-response";
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const path = new URL(req.url, "http://mock").pathname;
      requests.push({ method: req.method, path, headers: req.headers, raw });
      const send = (status, payload) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET" && path === `/xled/v${apiVersion}/gestalt`) {
        const details = {
          code: 1000,
          device_name: "Twinkly_Test",
          product_code: "TWW480STP",
          fw_family: "F",
          number_of_led: ledCount,
          led_profile: profile,
          movie_capacity: capacity,
          bytes_per_led: 3,
        };
        send(200, apiVersion === 2 ? { result: details } : details);
        return;
      }
      if (req.method === "POST" && path === `/xled/v${apiVersion}/login`) {
        send(200, {
          code: 1000,
          authentication_token: token,
          "challenge-response": challengeResponse,
        });
        return;
      }
      if (req.method === "POST" && path === `/xled/v${apiVersion}/verify`) {
        send(200, { code: 1000 });
        return;
      }
      if (req.method === "POST" && path === `/xled/v${apiVersion}/led/movie/full`) {
        send(200, { code: 1000, frames_number: reportedFrames ?? raw.length / (ledCount * 3) });
        return;
      }
      if (req.method === "POST" && path === `/xled/v${apiVersion}/led/movie/config`) {
        send(200, { code: 1000 });
        return;
      }
      if (
        req.method === "GET" &&
        (path === `/xled/v${apiVersion}/led/mode` ||
          path === `/xled/v${apiVersion}/application/mode`)
      ) {
        if (modeGetStatus !== 200) {
          send(modeGetStatus, { code: modeGetStatus });
          return;
        }
        const mode = { code: 1000, mode: currentMode };
        send(200, apiVersion === 2 ? { result: mode } : mode);
        return;
      }
      if (req.method === "GET" && path === `/xled/v${apiVersion}/led/layout/full`) {
        send(200, {
          code: 1000,
          source: "2d",
          synthesized: false,
          coordinates: Array.from({ length: ledCount }, (_, index) => ({
            x: ((index % 24) / 23) * 2 - 1,
            y: Math.floor(index / 24) / 19,
            z: 0,
          })),
        });
        return;
      }
      if (
        req.method === "POST" &&
        (path === `/xled/v${apiVersion}/led/mode` ||
          path === `/xled/v${apiVersion}/application/mode`)
      ) {
        send(200, { code: 1000 });
        return;
      }
      send(404, { code: 404 });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    requests,
    token,
    challengeResponse,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function movieBytes(frameCount, byte = 7) {
  return Uint8Array.from({ length: frameCount * 480 * 3 }, () => byte);
}

test("Twinkly host input accepts only a plain IPv4 address", () => {
  assert.equal(normalizeTwinklyHost(" 192.168.4.1 "), "192.168.4.1");
  assert.equal(normalizeTwinklyHost("192.168.004.001"), "192.168.4.1");
  for (const invalid of [
    "http://192.168.4.1",
    "192.168.4.1:80",
    "192.168.4",
    "999.1.1.1",
    "twinkly.local",
    "",
    null,
    123,
  ]) {
    assert.throws(() => normalizeTwinklyHost(invalid), /IPv4 address/);
  }
});

test("checkTwinkly reads v1 gestalt without authenticating", async () => {
  const controller = await startMockController();
  try {
    const device = await checkTwinkly("192.168.4.1", { origin: controller.origin });
    assert.deepEqual(device, {
      apiVersion: 1,
      name: "Twinkly_Test",
      productCode: "TWW480STP",
      firmwareFamily: "F",
      ledCount: 480,
      profile: "RGB",
      capacity: 100,
      bytesPerLed: 3,
    });
    assert.deepEqual(
      controller.requests.map((request) => `${request.method} ${request.path}`),
      ["GET /xled/v1/gestalt"],
    );
    assert.equal(controller.requests[0].headers["x-auth-token"], undefined);
  } finally {
    await controller.close();
  }
});

test("checkTwinkly falls back to v2 and reads a wrapped result", async () => {
  const controller = await startMockController({ apiVersion: 2 });
  try {
    const device = await checkTwinkly("192.168.4.1", { origin: controller.origin });
    assert.equal(device.apiVersion, 2);
    assert.equal(device.ledCount, 480);
    assert.deepEqual(
      controller.requests.map((request) => request.path),
      ["/xled/v1/gestalt", "/xled/v2/gestalt"],
    );
  } finally {
    await controller.close();
  }
});

test("checkTwinkly reports an unreachable controller", async () => {
  const controller = await startMockController();
  const origin = controller.origin;
  await controller.close();
  await assert.rejects(
    () => checkTwinkly("127.0.0.1", { origin, timeoutMs: 500 }),
    (error) =>
      error instanceof TwinklyError &&
      error.status === 502 &&
      /Could not reach a Twinkly controller/.test(error.message),
  );
});

test("getTwinklyLayout authenticates and returns controller coordinates in index order", async () => {
  const controller = await startMockController();
  try {
    const { device, layout } = await getTwinklyLayout("192.168.4.1", {
      origin: controller.origin,
    });
    assert.equal(device.ledCount, 480);
    assert.equal(layout.source, "2d");
    assert.equal(layout.coordinates.length, 480);
    assert.deepEqual(layout.coordinates[0], { x: -1, y: 0, z: 0 });
    const layoutRequest = controller.requests.at(-1);
    assert.equal(layoutRequest.path, "/xled/v1/led/layout/full");
    assert.equal(layoutRequest.headers["x-auth-token"], controller.token);
    assert.deepEqual(
      controller.requests.map((request) => request.path),
      [
        "/xled/v1/gestalt",
        "/xled/v1/login",
        "/xled/v1/verify",
        "/xled/v1/led/layout/full",
      ],
    );
  } finally {
    await controller.close();
  }
});

test("pushMovie authenticates, uploads exact RGB bytes, configures and starts playback", async () => {
  const controller = await startMockController({ capacity: 10 });
  try {
    const bytes = movieBytes(2);
    const result = await pushMovie("192.168.4.1", {
      bytes,
      ledCount: 480,
      fps: 10,
      origin: controller.origin,
    });
    assert.equal(result.device.name, "Twinkly_Test");
    assert.equal(result.frames, 2);
    assert.equal(result.bytes, 2880);

    const byPath = (path) => controller.requests.filter((request) => request.path === path);
    assert.deepEqual(
      controller.requests.map((request) => `${request.method} ${request.path}`),
      [
        "GET /xled/v1/gestalt",
        "POST /xled/v1/login",
        "POST /xled/v1/verify",
        "GET /xled/v1/led/mode",
        "POST /xled/v1/led/movie/full",
        "POST /xled/v1/led/movie/config",
        "POST /xled/v1/led/mode",
      ],
    );

    const login = byPath("/xled/v1/login")[0];
    const challenge = JSON.parse(login.raw.toString("utf8")).challenge;
    assert.equal(Buffer.from(challenge, "base64").length, 32);

    const verify = byPath("/xled/v1/verify")[0];
    assert.equal(verify.headers["x-auth-token"], controller.token);
    assert.deepEqual(JSON.parse(verify.raw.toString("utf8")), {
      "challenge-response": controller.challengeResponse,
    });

    const upload = byPath("/xled/v1/led/movie/full")[0];
    assert.equal(upload.headers["x-auth-token"], controller.token);
    assert.equal(upload.headers["content-type"], "application/octet-stream");
    assert.equal(Buffer.compare(upload.raw, Buffer.from(bytes)), 0);

    const config = byPath("/xled/v1/led/movie/config")[0];
    assert.equal(config.headers["x-auth-token"], controller.token);
    assert.deepEqual(JSON.parse(config.raw.toString("utf8")), {
      frame_delay: 100,
      frames_number: 2,
      leds_number: 480,
    });

    const modeRequests = byPath("/xled/v1/led/mode");
    const modeGet = modeRequests.find((request) => request.method === "GET");
    assert.equal(modeGet.headers["x-auth-token"], controller.token);
    const mode = modeRequests.find((request) => request.method === "POST");
    assert.equal(mode.headers["x-auth-token"], controller.token);
    assert.deepEqual(JSON.parse(mode.raw.toString("utf8")), { mode: "movie" });
  } finally {
    await controller.close();
  }
});

test("pushMovie skips the redundant mode request when the controller is already in movie mode", async () => {
  const controller = await startMockController({ capacity: 10, currentMode: "movie" });
  try {
    await pushMovie("192.168.4.1", {
      bytes: movieBytes(1),
      ledCount: 480,
      fps: 10,
      origin: controller.origin,
    });
    assert.ok(
      controller.requests.some((request) => request.method === "GET" && request.path === "/xled/v1/led/mode"),
    );
    assert.equal(
      controller.requests.some((request) => request.method === "POST" && request.path === "/xled/v1/led/mode"),
      false,
    );
    assert.ok(controller.requests.some((request) => request.path === "/xled/v1/led/movie/full"));
    assert.ok(controller.requests.some((request) => request.path === "/xled/v1/led/movie/config"));
  } finally {
    await controller.close();
  }
});

test("pushMovie still starts movie mode when reading the current mode fails", async () => {
  const controller = await startMockController({ capacity: 10, modeGetStatus: 404 });
  try {
    await pushMovie("192.168.4.1", {
      bytes: movieBytes(1),
      ledCount: 480,
      fps: 10,
      origin: controller.origin,
    });
    const modeRequest = controller.requests.find(
      (request) => request.method === "POST" && request.path === "/xled/v1/led/mode",
    );
    assert.ok(modeRequest);
    assert.deepEqual(JSON.parse(modeRequest.raw.toString("utf8")), { mode: "movie" });
  } finally {
    await controller.close();
  }
});

test("pushMovie uses the v2 application/mode endpoint when the controller is v2", async () => {
  const controller = await startMockController({ apiVersion: 2, capacity: 5 });
  try {
    const result = await pushMovie("192.168.4.1", {
      bytes: movieBytes(1),
      ledCount: 480,
      fps: 4,
      origin: controller.origin,
    });
    assert.equal(result.frames, 1);
    const paths = controller.requests.map((request) => request.path);
    assert.ok(paths.includes("/xled/v2/led/movie/full"));
    assert.ok(paths.includes("/xled/v2/led/movie/config"));
    assert.ok(paths.includes("/xled/v2/application/mode"));
    assert.ok(!paths.includes("/xled/v2/led/mode"));
  } finally {
    await controller.close();
  }
});

test("pushMovie rejects incompatible controllers and invalid data before logging in", async () => {
  const cases = [
    {
      options: { profile: "RGBW" },
      bytes: movieBytes(1),
      error: /only RGB controllers/,
    },
    {
      options: { ledCount: 360 },
      bytes: movieBytes(1),
      error: /reports 360/,
    },
    {
      options: { capacity: 1 },
      bytes: movieBytes(2),
      error: /holds up to 1/,
    },
  ];
  for (const { options, bytes, error } of cases) {
    const controller = await startMockController(options);
    try {
      await assert.rejects(
        () =>
          pushMovie("192.168.4.1", {
            bytes,
            ledCount: 480,
            fps: 10,
            origin: controller.origin,
          }),
        error,
      );
      assert.equal(controller.requests.length, 1, "only the gestalt check should run");
      assert.equal(controller.requests[0].path, "/xled/v1/gestalt");
    } finally {
      await controller.close();
    }
  }

  const controller = await startMockController();
  try {
    await assert.rejects(
      () =>
        pushMovie("192.168.4.1", {
          bytes: movieBytes(1).slice(1),
          ledCount: 480,
          fps: 10,
          origin: controller.origin,
        }),
      /whole 1440-byte RGB frames/,
    );
    await assert.rejects(
      () =>
        pushMovie("192.168.4.1", {
          bytes: movieBytes(1),
          ledCount: 480,
          fps: 0,
          origin: controller.origin,
        }),
      /frame rate/,
    );
    assert.equal(controller.requests.length, 0, "invalid input never contacts the controller");
  } finally {
    await controller.close();
  }
});

test("pushMovie rejects a controller that accepts fewer frames than sent", async () => {
  const controller = await startMockController({ capacity: 10, reportedFrames: 1 });
  try {
    await assert.rejects(
      () =>
        pushMovie("192.168.4.1", {
          bytes: movieBytes(2),
          ledCount: 480,
          fps: 10,
          origin: controller.origin,
        }),
      /accepted 1 of 2 frames/,
    );
  } finally {
    await controller.close();
  }
});
