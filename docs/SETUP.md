# Setup, start to finish

Windows, from the zip to a public URL. Every command goes in **PowerShell**, not Command Prompt. Open it with Start → type `powershell` → Enter.

macOS and Linux differences are noted where they matter.

---

## 1. What you need installed

Two things. Check whether you already have them:

```powershell
node --version
git --version
```

If either says "not recognized", install it:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Then **close PowerShell and open a new one**. Installers change your PATH and the old window won't see it. Check again; you want Node 20 or newer.

No winget? Download from [nodejs.org](https://nodejs.org) (take the LTS button) and [git-scm.com](https://git-scm.com/download/win). Accept every default in the Git installer.

---

## 2. Unzip the project

Unzip `terrornetwork-web.zip` somewhere you'll find again — `C:\Users\<you>\Projects\` is fine. Avoid OneDrive folders; its sync fights with `node_modules` and you'll get strange file-locking errors.

The folder inside the zip is called `tn`. Rename it to `TerrorTracker`, to match the repository.

Now point PowerShell at it. Every command after this runs from inside that folder:

```powershell
cd C:\Users\<you>\Projects\TerrorTracker
```

Confirm you're in the right place — this should list `package.json`, `index.html`, `src`:

```powershell
dir
```

---

## 3. Install and run it

```powershell
npm install
npm run dev
```

The second command prints something like `Local: http://localhost:5173/`. Open that in a browser and the map is running.

Leave that window alone while you work — it's the server. Edit a file in `src` and the browser updates by itself. To stop it, click the window and press `Ctrl+C`.

**If `npm install` fails** with a script-execution error, Windows is blocking npm's launcher. Run this once, then try again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

**If port 5173 is busy**, Vite picks the next free port and prints it. Use whatever it printed.

That's the app working. Everything below is optional.

---

## 4. Check the data

Two commands worth knowing, in a *second* PowerShell window so the dev server keeps running:

```powershell
npm run validate   # the sourcing rules; prints every problem, exits non-zero on errors
npm test           # 55 unit tests, including a guard on the shipped data
```

`npm run validate` is the one to run after editing anything in `src/data`. Three warnings are expected and harmless: one low-confidence keyframe, 14 unlinked timeline notes, and an unused UCDP source until you do step 5.

---

## 5. Import UCDP (optional)

Skip this and the app still works on its 25 curated events. Do it when you want real coverage.

### Download

Easiest: open <https://ucdp.uu.se/downloads/> in a browser, find **GED Global 26.1**, click the CSV link, unzip it in Explorer.

Or in PowerShell:

```powershell
Invoke-WebRequest https://ucdp.uu.se/downloads/ged/ged261-csv.zip -OutFile ged261-csv.zip
Expand-Archive .\ged261-csv.zip -DestinationPath .
dir *.csv
```

Do **not** type `curl -O` on Windows. In PowerShell `curl` is an alias for `Invoke-WebRequest`, which takes different flags and will fail. Use `curl.exe` if you want the real curl.

`dir *.csv` shows the actual filename — it's versioned, something like `GEDEvent_v26_1.csv`. Use whatever it prints.

### Import

```powershell
npx tsx scripts/import-ucdp.ts .\GEDEvent_v26_1.csv --from 2010 --min-deaths 25
```

**Start tight.** That filter gives a few thousand events. Dropping the filters gives well over a hundred thousand, and every imported event is bundled into the JavaScript at build time, so a loose import makes a site nobody can load. Keep the output under about 5 MB:

```powershell
dir src\data\events-ucdp.geojson
```

If it's bigger, raise `--min-deaths` or `--from` and run again. (Loading the file at runtime instead of bundling it is the change to make if you ever want the whole dataset. It isn't written yet.)

### Then widen the actor map

The importer ends by printing every perpetrator it couldn't map, ranked by death toll:

```
1260000 deaths  52500 events  Government forces
1207500 deaths  52500 events  Unknown armed group
```

Those are the groups being dropped. Open `src\data\actor_map.json`, add the ones worth having — UCDP's name on the left, an actor id from `actors.json` on the right — and run the import again. A name with no matching actor in `actors.json` will fail validation, so add the actor first if it's new.

The app picks the file up automatically; no wiring needed. Imported events are graded `dataset`, so they're hidden unless the evidence filter is set to "Plus research datasets" or wider.

Never commit the raw CSV. `.gitignore` already blocks it.

---

## 6. Push to GitHub

### Create the repository

Go to [github.com/new](https://github.com/new). Name it `TerrorTracker`. Leave every initialisation box **unchecked** — no README, no .gitignore, no licence. The project already has them, and letting GitHub add its own creates a conflict on your first push.

### Push

```powershell
git init -b main
git add .
git commit -m "TerrorTracker: sourced terror-network map on a timeline"
git remote add origin https://github.com/saedarm/TerrorTracker.git
git push -u origin main
```

The first push opens a browser window to sign in to GitHub. Do that once and Git remembers.

If Git complains it doesn't know who you are:

```powershell
git config --global user.name "Sam Armentrout"
git config --global user.email "searmentrout@gmail.com"
```

Then run the commit again.

**Check what you're about to commit** before the first push, especially after a UCDP import:

```powershell
git status
```

No `.csv`, no `.zip`, no `node_modules`, no `dist`. If any of those appear, stop and check `.gitignore`.

---

## 7. Put it on the web

Two good options. Both are free and neither needs a server.

### GitHub Pages

The repo already has `.github/workflows/deploy.yml`, which validates, tests, builds and deploys on every push to `main`. You just have to switch Pages on:

1. Your repo on GitHub → **Settings** → **Pages** (left sidebar)
2. Under **Build and deployment**, set **Source** to **GitHub Actions**
3. That's all. No branch to pick.

Then push anything, or go to the **Actions** tab and run "Deploy to GitHub Pages" by hand. The run takes a couple of minutes and the finished deploy prints your URL:

```
https://saedarm.github.io/TerrorTracker/
```

The build uses relative asset paths, so the subfolder in that URL works with no configuration.

If a deploy fails, open the Actions tab and read the failed step. A red `npm run validate` means a sourcing error in your data, which is the workflow doing its job — fix the data and push again.

### Cloudflare Pages

Better if you want a custom domain or faster builds.

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**
2. Authorise GitHub, pick `TerrorTracker`
3. Build command: `npm run build`
4. Build output directory: `dist`
5. Save and deploy

You get `terrortracker.pages.dev`, and a custom domain is a few clicks in the same panel. It redeploys on every push.

Don't use both at once, or you'll have two URLs drifting apart.

---

## 8. Day-to-day

```powershell
npm run dev        # work on it
npm run validate   # after editing src/data
npm test           # after editing src/core
npm run build      # what CI runs; catches type errors
```

To publish a change:

```powershell
git add .
git commit -m "what changed"
git push
```

The deploy runs itself.

---

## 9. When something breaks

**"npm is not recognized"** — Node isn't installed, or PowerShell is stale. Close the window, open a new one, run `node --version`.

**"running scripts is disabled on this system"** — `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then retry.

**`npm install` errors about file locks** — the project is in a OneDrive folder. Move it somewhere local.

**The map is blank but the panel works** — WebGL is off or unavailable in that browser. Check `chrome://gpu`. The markers are HTML and draw anyway, which is why the page half-works.

**`npm run build` fails on a validation error** — intended. The message names the record and the problem. Fix it in `src/data` and build again.

**A push is rejected as "non-fast-forward"** — you initialised the GitHub repo with a README. Either delete the repo and recreate it with everything unchecked, or run `git pull --rebase origin main` and push again.

**The site deploys but shows nothing** — look in the browser console. If assets 404, the `base` setting in `vite.config.ts` has been changed from `"./"`; put it back.

---

## macOS and Linux

Same steps, different shell:

```bash
curl -O https://ucdp.uu.se/downloads/ged/ged261-csv.zip
unzip ged261-csv.zip
npx tsx scripts/import-ucdp.ts GEDEvent_v26_1.csv --from 2010 --min-deaths 25
```

Node via `brew install node` or your package manager. Everything with `npm` and `git` is identical.
