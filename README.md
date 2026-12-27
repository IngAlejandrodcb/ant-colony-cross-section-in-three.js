# ant-colony-cross-section-in-three.js

A living leafcutter ant colony in cross-section, as if the ground had been cut open behind glass. It is made with [three.js](https://threejs.org) and filmed like a nature documentary.

**To see it, download [`index.html`](index.html) and open it in a browser.** It is one 1.1 MB file that works offline. Soil, plants, ants, light and sound are all generated in code; there are no image, model or audio files.

- **Film**: a documentary that moves through the colony by itself, told with on-screen captions in English (no voice-over).
- **Explore**: move around the nest freely, jump to a chamber, follow an ant.
- **Ant's view**: ride on an ant, steer her, and switch to compound eyes.

[Watch the 33-second video](video/hormigas-x.mp4) (captions in Spanish, no sound).

## Build

```bash
npm install
```

```bash
npm run build
```

This bundles `src/` and three.js into `index.html`.

## What is where

| Path | What it is |
| --- | --- |
| `index.html` | The finished page, made by the build. Edit `src/`, not this file. |
| `src/` | The source. `main.js` is the entry point, `sim.js` the behaviour of the ants, `world.js` the nest. The `t_*.js` files are small pages for testing one part at a time. |
| `build.mjs`, `dev.mjs` | The build, and screenshots of a single test page. |
| `tests/` | `n_*.mjs` run the simulation without drawing it. The others open the page in a browser. They print measurements to read; they do not pass or fail by themselves. `dump.mjs` rewrites `nest.json`, the nest data that the `n_*.mjs` tests use. |
| `video/` | The video, and the scripts that rendered and cut it. |
| `CONTRACT.md` | Working notes: units, shared code and rules for each part. |

`dev.mjs`, the browser tests and the video scripts need [Playwright](https://playwright.dev) with Chromium, which `npm install` does not install. The video scripts also need ffmpeg, ImageMagick and Python with NumPy.

Four of the tests talk to a page that `capd.mjs` keeps open, each on its own port: `dump.mjs` 7001, `ui.mjs` 7002, `motion.mjs` 7003, and `film.mjs` takes the port as its first argument. For example:

```bash
node tests/capd.mjs 7002 index.html 390x844 'q=0&dpr=1'
```

```bash
node tests/ui.mjs
```

The order for the video, from inside `video/`: `caps.mjs` and `tag.mjs`, then `final.mjs "$(python3 jobs.py A)"` and the same for `B`, `C` and `D`, then `cut_c5.py`, `edit.py hormigas-x.mp4` and `mot.py`.

## Known flaw

In the ant's view, an ant that passes very close to the camera briefly turns see-through.

## Credits

Written by Claude from this prompt:

> Build a living ant colony in cross-section in Three.js, as if the ground was cut open behind glass. One index.html file. Make it look as close to a real nature documentary as you can and add an ants viewpoint.

three.js is bundled in `index.html` under the MIT licence; see [`THREE_LICENSE.txt`](THREE_LICENSE.txt).
