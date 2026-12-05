# 3Dbuildings.ai Explorer

**A browser-based 3D building explorer** — open architectural models in the browser, relight and edit materials, walk or drive the site, section and measure, and capture presentation views. Static WebGL; no backend, no login.

**[→ Live demo](https://neogeo27.github.io/building-explorer/app/index.html)** · [Repository](https://github.com/NeoGeo27/building-explorer)

---

## Live demo

The hosted build opens on a **bundled residential demo model** with a saved project (lighting, materials, camera, and scene setup) applied automatically.

| Link | What it does |
|------|----------------|
| [Open demo](https://neogeo27.github.io/building-explorer/app/index.html) | Default building + bundled project |
| [`?blank`](https://neogeo27.github.io/building-explorer/app/index.html?blank) | Empty stage — upload your own model |
| [`?noproject`](https://neogeo27.github.io/building-explorer/app/index.html?noproject) | Default model only, no saved project JSON |

**Tip:** After the loading sequence, press **Enter** when the globe view asks to continue the fly-in.

**Requirements:** WebGL 2 (Chrome, Edge, or Firefox recommended). First load pulls **three.js** from jsDelivr.

---

## Capabilities

- **Formats** — GLB/GLTF (Draco, KTX2, Meshopt), IFC, FBX, OBJ, DAE, STL, PLY, and zip bundles
- **Lighting** — Physical sky, HDR environment, sun position, window daylight, post-processing (AO, bloom, SSR, and more)
- **Materials** — In-browser PBR editor, presets, splits, and project save/restore
- **Navigation** — Orbit, walk mode, minimap, tours, driveable vehicles where placed
- **Production** — Section cuts, measure, hotspots, high-resolution screenshots
- **Deploy** — Pure static files; served from `app/` on any static host

---

## Run locally

ES modules and `fetch` require **HTTP** (not `file://`).

```bash
cd app
python -m http.server 8765 --bind 127.0.0.1
```

Open **http://127.0.0.1:8765/index.html**

From the repo root you can also open **`index.html`**, which redirects into `app/`.

---

## Repository layout

| Path | Purpose |
|------|---------|
| `app/` | Deploy root — HTML, modules, assets |
| `app/js/` | Application (ES modules) |
| `app/models/` | Building and library GLBs |
| `app/projects/demo-project.json` | Bundled demo project (lighting, materials, view) |

---

## Tech

- **three.js** 0.170 (CDN, import map + SRI)
- **WebGL 2** renderer with quality tiers and refine pass
- **No build step** for the app itself

---

## Licence & assets

Third-party models, textures, HDRIs, and audio in `app/` are under their respective licences (CC0, CC-BY, and others). Credits appear in the in-app help and object listings. Some assets may carry non-commercial or attribution requirements — check before commercial use.

---

## Contributors

| | |
|---|---|
| **[NeoGeo27](https://github.com/NeoGeo27)** | Project & product |
| **[Grok Build](https://grok.com/build)** | Development environment |

The repository sidebar lists people whose commits on `main` use a [GitHub-linked author email](https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-email-preferences/setting-your-commit-email-address).