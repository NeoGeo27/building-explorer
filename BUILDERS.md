# Grok for Builders — publish checklist

Use this when applying at [Grok for Builders](https://grok.com/builders). Keep it **low profile**: no personal bio in the README, neutral repo name, neutral git author.

## What to publish

Only these paths (handover/migration zips are **local-only**, listed in `.gitignore`):

- `app/` — the product
- `index.html` — redirect to `app/`
- `README.md`
- `.gitignore`

Not included on purpose: `.cursor/`, `AGENTS.md`, `RELEASE-CHECK.md`, `handover/`, migration archives.

## Repo name ideas (neutral)

- `building-explorer`
- `3d-building-viewer`
- `webgl-building-explorer`

Avoid old product names, personal handles, or deployment URLs in the name or description.

## GitHub (public)

1. Install [Git for Windows](https://git-scm.com/download/win) and [GitHub CLI](https://cli.github.com/) (optional but faster).
2. Set a **neutral** commit identity (your choice, not tied to real name if you prefer):

   ```powershell
   git config --global user.name "3DBLD"
   git config --global user.email "you@users.noreply.github.com"
   ```

   Use the noreply address from GitHub → Settings → Emails.

3. From this folder:

   ```powershell
   cd C:\Users\NewPC\Downloads\3DBLD
   git init -b main
   git add app index.html README.md .gitignore
   git commit -m "Initial public snapshot: 3Dbuildings.ai Explorer"
   gh auth login
   gh repo create building-explorer --public --source=. --remote=origin --push
   ```

   Change `building-explorer` if the name is taken.

4. **GitHub Pages** (optional demo link for the application): Repository → Settings → Pages → Build from branch `main`, folder `/ (root)`. Demo: `https://<github-user>.github.io/building-explorer/app/index.html`

## Without Git (upload once)

1. Open `publish-3dbld.zip` in this folder (created when you run the publish script below).
2. GitHub → **New repository** → public → **upload** the zip contents.

## Application text (template)

- **Project**: Browser-based 3D building explorer (WebGL2, static site).
- **Repo**: `https://github.com/<org>/<repo>`
- **Demo**: GitHub Pages URL above (after Pages is enabled).
- **Stack**: HTML, ES modules, three.js; no backend.

Do not mention AI tooling in the repo or application unless the program explicitly asks how you build.