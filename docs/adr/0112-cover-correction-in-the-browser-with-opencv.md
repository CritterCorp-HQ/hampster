# 0112 — Cover photos corrected in the browser with OpenCV.js

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

Source covers often don't show the edition a household owns (a steelbook, a mediabook), and
retailer images are third-party photos that are often missing. A photo taken with the laptop or
phone camera is the household's own, but it is skewed, has background around it and the colour of
the room light. Correcting it must not need a server round trip or a third-party service, and
covers stay in PostgreSQL ([ADR 0104](0104-covers-in-postgresql.md)).

## Decision

- "Cover fotografieren" opens a camera dialog (`getUserMedia`, the same camera choice as
  "Erfassen"). **OpenCV.js** (`@techstark/opencv-js`, Apache-2.0) finds the cover's four corners,
  live on a downscaled frame and shown as an outline. The shutter is manual.
- After the shutter the person can drag the four corners; the result is the quadrilateral
  straightened and cropped on the full-resolution still, with mild auto levels and white balance,
  and it is uploaded as a JPEG to the existing cover endpoint. **No server change**: it is
  processed like every upload and counts as corrected, because its hash differs from the source
  snapshot ([ADR 0105](0105-source-snapshot-and-corrected-fields.md)).
- The maths (ordering corners, ratio estimate and snapping to square, DVD, Blu-ray and book
  within 5 %, default frames, auto levels, the perspective warp) is pure and lives in
  `packages/core/src/cover-photo.ts`, unit-tested. OpenCV.js is used only for **finding** the
  corners; the warp is our own bilinear implementation, so the dialog also works by hand when
  OpenCV.js can't be loaded or finds nothing.
- The 13 MB `opencv.js` (wasm embedded) is built into the app as a separate asset, served by the
  app itself like the zxing wasm, and loaded only when the dialog opens. It is not in the main
  bundle.

## Consequences

- No third-party host and no upload of photos anywhere but the household's own server.
- A heavy dependency in the image, paid only by those who open the dialog.
- Corner detection is heuristic (the largest convex quadrilateral among the edges); that is why
  the corners can always be corrected by hand.
- Not covered: detecting rotation (a button turns the result), glare, and correction of uploaded
  files.
