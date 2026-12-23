<h1 align="center">
  <img src="docs/images/logo-192.png" width="136" height="136" alt="HexWeave logo"><br>
  HexWeave
</h1>

<p align="center"><strong>Weave light into motion.</strong></p>
<p align="center">Unofficial animation studio for Twinkly Matrix 480.</p>

HexWeave is a local-first flipbook animation studio for the Twinkly Matrix 480.
Every one of the 480 LEDs is an individual pixel at its physical position, so
lines, fills, text, images and videos land where you expect on the staggered
panel. Run it in your browser with Node, no dependencies and no build step.

![HexWeave editor showing the Twinkly Matrix 480 preview, drawing tools, timeline and export controls](docs/images/editor.png)

> HexWeave is an independent, unofficial project. It is not affiliated with,
> endorsed by or sponsored by Twinkly. Twinkly is a trademark of its respective
> owner.

## Quick start

Requires **Node.js 20.11 or newer** and a modern desktop browser.

```bash
npm start   # http://127.0.0.1:5173
npm test
```

Everything runs locally. `serve.js` binds to `127.0.0.1` and serves the static
app, the live-preview hub and the Twinkly controller proxy routes. Settings,
palettes, themes and the manual color profile are stored in browser
`localStorage`; Twinkly login tokens stay in memory and are never saved.

## What you can do

- **Draw on the physical layout:** paint, erase, line, box, connected fill and
  fill-all; use the built-in 5×7, 3×5 or 7×9 bitmap fonts with scaling and bold,
  or generate scrolling text frames.
- **Animate:** a flat frame timeline with playback, frame stepping, thumbnails,
  copy/paste, add, duplicate, delete and undo/redo. Projects hold up to 600
  frames at 0.5–30 fps.
- **Import media:** native HexWeave JSON, PNG/JPG through the browser canvas,
  animated GIF through the built-in decoder, MP4/WebM where the browser can
  decode them, and native or Twinkly controller geometry.
- **Export:** native JSON, Twinkly movie bundles (`frames.rgb` +
  `manifest.json`), static PNG, animated GIF and browser-recorded WebM/MP4
  previews.
- **Push to Twinkly:** check a controller on your LAN, import its layout, pick a
  movie color profile and upload the exact RGB frames to the device.
- **Work with AI / MCP:** a local MCP server can build complete animations from
  compact frame specs, save them to `hexweave-output/`, publish a read-only
  preview at `/live`, and apply the result to an open editor tab as one
  undoable change.

The interface uses three resizable, reorderable workflow columns with
expandable cards, a dark/light theme toggle, fit-to-view preview controls and
compact icon buttons with accessible labels. Column assignments, order and
heights persist in `localStorage`.

## Twinkly controller workflow

1. Start the app and enter the controller's IPv4 address in the **Twinkly** card.
2. HexWeave checks `GET /xled/v1/gestalt` (falling back to v2 when v1 returns
   404), shows the controller name, LED profile and movie capacity, and
   remembers the last working IP.
3. Optionally open **Geometry → Import from controller** to load and use the
   controller's authoritative LED layout as one undoable step.
4. Create or import an animation, then choose **Push to Twinkly**. The server
   logs in with a temporary token, uploads the frames, configures playback and
   switches to movie mode only when needed.

Only RGB controllers are supported right now; RGBW is not implemented. Twinkly
movie bytes use the Twinkly app's 1.5 gamma correction by default. The
**Movie color profile** card offers the default **Off - Twinkly app colors**
profile or a **Custom manual** profile with editable per-channel gamma/gain and
optional saturation weighting. Profile choices are recorded in exported
manifests. See [docs/FORMATS.md](docs/FORMATS.md) for the exact contracts.

## AI assistance via MCP

`mcp/server.js` exposes two zero-dependency tools, registered as `hexweave` in
`opencode.json` for OpenCode:

- `get_animation_format` - native JSON shape, Matrix 480 indexing and drawing
  command reference.
- `render_animation` - builds and validates a complete animation from sparse
  `leds`, drawing `commands` (`pixel`, `line`, `box`, `fill`, `fillAll`,
  `circle`, `clear`), stamped `text` and optional scrolling text; saves native
  JSON and publishes one final preview to `/live`.

`/live` is a read-only preview of the last rendered animation. **Apply to
editor** copies it into an open editor tab as one undoable change. The MCP
server finds the editor through `HEXWEAVE_EDITOR_URL` or localhost/container
host aliases. MCP never pushes to Twinkly hardware; pushing stays in the editor.
Restart `npm start` and the OpenCode session after code changes.

## Built-in Matrix 480 layout

The default geometry follows the Twinkly Matrix 480 layout (product TWW480STP):
24 physical columns × 20 LEDs on 5 cm horizontal pitch, staggered on 40
half-step Y levels to fill a square 115 × 115 cm panel, with serpentine strings
wired center-out. The animation frame always stores RGB values in hardware index
order; the view, text, fill, image sampling, PNG and GIF exports all use the
physical LED positions.

A layout loaded from the controller, a geometry JSON file or an animation file
can replace the built-in geometry. When an opened animation or applied live
preview has a different layout, HexWeave asks before replacing the active one.

## Limitations

- Built and documented for the **Twinkly Matrix 480 RGB**; other Twinkly layouts
  may import as coordinates, but the workflow is not validated for them.
- Hardware playback, controller layout matching, Twinkly app GIF import and
  browser `MediaRecorder`/video import still need testing on real devices and
  browsers. Browser codec support varies.
- GIF is a handoff format; the Twinkly app may re-encode imported GIFs and shift
  colors or edges slightly. Use raw RGB / movie output when exact colors matter.
- There are no accounts, cloud sync, telemetry or multi-user collaboration.
  Undo history is limited to the current tab session.
- The local server has no user authentication and is intended only for
  `127.0.0.1`. Do not expose it to an untrusted network. See
  [SECURITY.md](SECURITY.md).

## Development

```bash
npm test
```

The suite runs with Node's built-in test runner and needs no dependencies. It
covers geometry, frames, drawing, text, sampling, GIF/PNG codecs, project
validation, server routes, MCP tools, and the editor/live UI wiring through a
small DOM harness.

```
src/          editor, geometry, frames, drawing, text, import/export codecs
mcp/          zero-dependency stdio MCP server and tools
test/         node:test checks
test-support/ small DOM stub for UI tests
docs/         format contracts and images
```

Import/export formats and file shapes are documented in
[docs/FORMATS.md](docs/FORMATS.md). Security notes are in
[SECURITY.md](SECURITY.md).

## License

MIT © 2026 d4Rk <darkdevilx@gmx.net>. See [LICENSE](LICENSE).
