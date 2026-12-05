# 3Dbuildings.ai Explorer

Browser-based 3D building viewer: open GLB/IFC/OBJ and related formats, adjust lighting and materials, walk or drive through the model, section and measure, capture screenshots. Static files only — no server-side app, no accounts.

## Run locally

Serve the `app/` folder over HTTP (required for ES modules and model loading).

```bash
cd app
python -m http.server 8765 --bind 127.0.0.1
```

Open [http://127.0.0.1:8765/index.html](http://127.0.0.1:8765/index.html) (from `app/`, or open the repo-root `index.html` which redirects to `app/`).

For a static host (e.g. GitHub Pages), enable Pages from the `main` branch at repo root; the demo URL is `https://<user>.github.io/<repo>/app/index.html` (or use the root `index.html` redirect).

Optional query: `?blank` for an empty stage without the default model.

## Requirements

- A current desktop browser with WebGL 2 (Chrome, Edge, or Firefox recommended)
- Network access for three.js (loaded from jsDelivr on first visit)

## Layout

| Path | Contents |
|------|----------|
| `app/` | Everything served to the browser |
| `app/js/` | ES module application code |
| `app/models/` | Default and library models |

## Licence

Third-party models, textures, and environment maps in `app/` carry their own licences; credits appear in the app where required. See in-app help and asset listings for details.