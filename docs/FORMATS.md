# HexWeave export formats

Short contract for every format HexWeave reads or writes. Everything is
manufacturer-independent unless a section says otherwise.

| Format | Purpose |
|---|---|
| Native JSON | Save/reopen an animation with its geometry |
| Raw RGB / Twinkly movie | Exact per-LED frames for the Matrix 480 (`frames.rgb` + `manifest.json`) |
| GIF | Convenience import through the Twinkly app; animated GIF import |
| PNG | Static image export / import |
| Video (MP4/WebM) | Import frames as the timeline; record preview video |
| Geometry JSON | Physical layout, native or from Twinkly |

Browser video codec support and hardware validation are noted in the README
limitations.

## Native JSON (`hexweave`)

```json
{
  "format": "hexweave",
  "version": 1,
  "geometry": {
    "name": "twinkly-matrix-480",
    "leds": [
      { "index": 0, "string": 0, "positionInString": 0, "x": 0, "y": 0 }
    ]
  },
  "animation": {
    "fps": 10,
    "frameCount": 1,
    "frames": [
      {
        "leds": [
          { "index": 0, "rgb": [255, 0, 0] }
        ]
      }
    ]
  }
}
```

- `index` is the hardware address; every `frame.leds` list is in ascending index
  order and contains exactly `ledCount` entries (480 on Matrix 480).
- `geometry.leds` carries physical positions in centimetres (or raw device
  coordinates when imported from Twinkly). `string` / `positionInString` may be
  `null` for imported layouts.
- Native format is not tied to Twinkly.
- `animation.frames` is the whole animation: an ordered flipbook played at `fps`
  and looped. Exports always write this flat shape. Legacy v1 files that still
  contain `animation.layers` or `keyframes` are accepted; those fields are
  ignored and the composited `animation.frames` list is loaded.

## Frame RGB (editor/internal)

- Exactly `ledCount × 3` bytes in hardware index order: `R, G, B` per LED.
- 480 LEDs → 1440 bytes. No header, no padding.
- Native JSON, PNG and GIF exports keep these source-color values. The Twinkly
  movie bundle applies the Twinkly gamma first; see below.

## Twinkly movie bundle

The local API takes frames separately from playback settings, so a downloaded
handoff is a pair of files (`frames.rgb` + `manifest.json`) that any external
tool can send. HexWeave's **Push to Twinkly** button sends the same bytes
directly through `serve.js`: it checks `/gestalt`, logs in for a temporary
token, uploads the frames, posts playback config and switches to movie mode
unless the controller reports it is already in movie mode.

- `frames.rgb`: frames concatenated with no separators. Each frame is
  `ledCount × bytesPerLed` bytes. Matrix 480 RGB: `480 × 3 = 1440` bytes per frame.
  Byte order follows the device profile; RGB is `R, G, B`. RGBW (4 bytes) is not
  supported yet - confirm byte order against `/gestalt` before adding it.
  Channels are gamma-corrected for Twinkly movie playback before writing:
  `floor(255 × (value / 255) ^ 1.5)`, matching the Twinkly app's gamma 1.5
  conversion; editor frames, native JSON, PNG and GIF files keep their normal
  source colors. The optional **Movie color profile** selector adds
  per-channel gamma and gain:
  `min(255, floor(255 × (value / 255) ^ gamma × gain))`, with `0` unchanged.
  Off uses Twinkly app gamma `1.5` on all channels with gain `1`. The
  optional `custom` manual profile starts at Off-equivalent values
  (gamma `1.5`, gain `1`, saturation weighting off), applies editable
  per-channel gamma/gain, and optionally blends correction with Twinkly
  gamma-1.5 output using source saturation `(max - min) / max` so neutral
  greys/whites stay neutral. Custom manifests record `colorProfile: "custom"`
  and `colorProfileParams`. Profiles are stored only in browser local storage
  and can be exported/imported as JSON.
- `manifest.json`:

```json
{
  "format": "twinkly-movie",
  "version": 1,
  "profile": "RGB",
  "ledCount": 480,
  "frames": 120,
  "frameDelayMs": 40,
  "gamma": 1.5,
  "colorProfile": "off"
}
```

- Maps to `POST /led/movie/config`: `frames_number = frames`,
  `frame_delay = frameDelayMs`, `leds_number = ledCount`. Playback requires
  `mode = movie`.
- Frame count is bounded by the device's `movie_capacity` (read from
  `/gestalt`); the bundle must not assume a fixed capacity.
- LED order is ascending hardware index, which is wiring order starting nearest
  the controller. Geometry only affects how frames are generated.

## GIF

Convenience export for import through the Twinkly app's FX-Wizard GIF importer.
It is not a pixel-exact transport.

- Animated GIF89a, fixed global 6×6×6 palette (no dithering), loop forever, frame
  delay from the animation frame rate (GIF stores centiseconds, minimum 10 ms).
- Longest side is 240 px by default; the other side follows the geometry bounds
  aspect ratio.
- Rectangular, panel-aspect image where each pixel takes the color of its
  nearest LED (solid cells, not sparse dots). The Twinkly app maps the image onto
  the mapped installation and offers FIT / COVER / RESIZE.
- Target size: **≤ 2 MB** (Twinkly app limit; larger uploads may be shortened or
  frames cut). The app warns when the generated file exceeds the limit; reduce
  frames, fps or duration.
- RGB devices only (not RGBW). Twinkly may shift colors slightly.
- Twinkly may re-encode imported GIFs and apply its own scaling, so slight
  colour or edge shifts are possible. Raw RGB / movie upload bypasses this and
  remains the exact route.

## Geometry JSON

Native shape: `{ "name": "...", "leds": [{ index, string, positionInString, x, y }] }`
with unique, contiguous indices `0..n-1` and finite coordinates.

Twinkly `/xled/v1/led/layout/full` responses are accepted directly: each
entry of `coordinates` becomes one LED in array order (array order is hardware
index order). Twinkly normalizes `x` to −1..1 across the panel and `y` to 0..1
upward; HexWeave converts them to the same square 0..115 cm canvas used by the
built-in layout via `x = (x + 1) / 2 × 115` and `y = (1 − y) × 115`. The
coordinates are never snapped to a grid. The built-in Matrix 480 geometry
matches the standard Twinkly Matrix 480 layout; a controller layout fetched
with **Import from controller** overrides it (undoable).

## PNG

- Static export of the current frame: 8-bit RGBA PNG, nearest-LED raster (same
  geometry bounds and longest-side sizing as GIF, default 480 px), opaque
  background equal to LED colors.
- The encoder uses uncompressed (stored) deflate blocks, so files are larger
  than optimized PNGs but require no dependency.

## Image and animated GIF import

- Source images are decoded by the browser (canvas) or the built-in GIF decoder
  and sampled at each LED's physical coordinates with `src/sampling.js`.
  GIFs are capped at 600 frames and 8M decoded image pixels; large browser
  images are reduced to a 2048 px raster before sampling.
- Fit modes: `fit` (letterbox), `fill` (crop), `stretch`; sampling modes:
  geometry-aware bilinear or nearest LED. Transparent pixels composite over
  black (`[0, 0, 0]`).
- Animated GIF import samples every decoded frame (after disposal compositing)
  into one timeline frame each; the animation fps is set from the average frame
  delay (clamped to 1–30 fps, rounded). Imported frames replace the current
  timeline.

## Video import and export

- **Import:** MP4/WebM files are decoded by a browser `<video>` element and
  sampled at evenly spaced times (up to 600 frames; the sampling fps is lowered
  for long videos down to the 0.5 fps animation minimum, and longer videos are
  rejected rather than sped up). Each seeked frame is drawn to a scaled canvas
  (longest side ≤ 640 px) and sampled through the same geometry-aware path as
  images, then replace the timeline frames. Browser codec support controls which
  containers decode; seeking accuracy is browser-defined.
- **Export:** the preview is drawn to an offscreen canvas at 900×900 and
  recorded in real time with `MediaRecorder` from `canvas.captureStream(fps)`.
  Preferred MIME types are `video/webm;codecs=vp9`, `video/webm;codecs=vp8`,
  `video/webm`, then `video/mp4`; output is `.webm` or `.mp4` accordingly and
  contains no audio. Codec availability and recording quality are
  browser-dependent and unverified against specific browsers.
