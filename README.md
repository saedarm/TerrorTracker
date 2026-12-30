# TerrorTracker

**[Open the map →](https://saedarm.github.io/TerrorTracker/)**

An interactive map of terrorist networks on a draggable timeline: people, organisations, the documented links between them, and the attacks and counterterrorism actions that tie them to places. A static web app, so it deploys as a link rather than an installer.

The schema enforces "facts only" mechanically. Every claim carries an evidence grade, and the validator checks that the cited sources can actually carry it. Nothing renders that hasn't passed.

Start with **[Take the tour](https://saedarm.github.io/TerrorTracker/#t=0)**, twelve stops from bin Laden leaving Sudan in 1996 to what the map is still missing.

New to the project? **[docs/SETUP.md](docs/SETUP.md)** walks through the whole thing on Windows: installing Node, running it locally, importing UCDP, pushing to GitHub and hosting it.

## Running it

```
npm install
npm run dev        # http://localhost:5173
npm run validate   # the data checks on their own; exits 1 on any error
npm test           # unit tests, including a regression guard on the shipped data
npm run build      # validate, type-check, then bundle to dist/
```

No API key, no account, no tile server. The basemap is Natural Earth country outlines bundled as GeoJSON, drawn as a plate rather than a street map.

## Layout

```
src/
  core/      fuzzydate · types · jsonc · load · validate · store     (no DOM, no map)
  data/      actors.json · relationships.json · designations.json
             sources.json · events.geojson · tour.json
             actor_map.json · chronicle/*.json
  map.ts     every MapLibre layer and style
  panel.ts   the side panel's markup
  timeline.ts the scrubber
  main.ts    state, wiring, URL, the guided tour
scripts/
  validate.ts      the same checks, headless, for CI
  import-ucdp.ts   UCDP GED CSV into map events
  make-land.ts     one-off: world-atlas TopoJSON into the two basemap files
test/              vitest; core logic, the validator's rules, the importer, the shipped data
```

`src/core` has no browser dependency, so the validator and the position logic run in Node and are tested without a map.

## The rules the data follows

Every fact points at a record in `sources.json`, and each source needs a URL or a formal citation. The validator checks that the sources can carry the evidence grade claimed: either one authoritative document of the right kind, or two press or analysis reports from different publishers.

| Grade | Meaning | Backed by |
|---|---|---|
| `adjudicated` | Established in court: judgment, verdict or guilty plea | A judgment source, or two independent reports of the outcome |
| `official` | Stated by a government: designation, inquiry, prosecution filing | Any official document, or two independent reports of it |
| `dataset` | Coded that way by a research dataset (UCDP, GTD) | A dataset source |
| `reported` | Reported by independent outlets | Two press or analysis sources from different publishers |

On the map the line itself carries the grade: heavy solid for court, solid for official, dashed for datasets, dotted for press. Narrowing the filter visibly thins the network, which is the point.

A few conventions keep the map from saying more than its sources do.

A link's `start` is the earliest date the cited sources document, not necessarily when it began. Awlaki's AQAP leadership starts at the July 2010 Treasury designation; Zawahiri's al-Qaeda leadership starts at the 2022 statement that describes it, because no source here dates the succession.

People move in steps rather than gliding between keyframes, and a `hidden` keyframe takes an actor off the map when the sources lose track of them, which is why bin Laden disappears between 2002 and Abbottabad. A position more than two years old is faded and labelled "as of".

Organisations can be in several places at once. A keyframe may carry a `theatre`, and keyframes sharing one form an independent track, so Wagner holds Mali, the Central African Republic and Sudan simultaneously and leaving Mali in 2025 does not remove the other two. Links anchor to one position per actor so a multi-theatre group doesn't sprout a copy of every edge.

Fatalities appear only where a source states a figure. Where sources disagree, the field stays empty and the summary says why. Where a source gives a floor ("over 200"), the floor is recorded and the summary says so.

Designations are dated records of a government's decision rather than labels, so revocations and differences between countries come through as they are.

An actor marked `livingUnconvicted` may only carry `adjudicated` or `official` claims. A press-reported allegation about a named living person who has never been convicted is a liability rather than a sourcing question, and the validator rejects it.

## What the map is made of

The interface carries a "What this map is made of" panel that counts the dataset's own sources rather than asserting anything about them: how many are court or government documents, which publishers appear most, how many events record a death toll and what those tolls add up to.

This matters more than any feature here. The sources available free and indexed are overwhelmingly American government records, and a map built from them will plot Western-casualty attacks densely and everything else sparsely — the exact distortion that makes this kind of project worthless. The honest response is to say so in the interface, and to keep importing the events that correct it. Camp Speicher and the 2017 Mogadishu bombing between them killed roughly nine times as many people as every other event currently on the map combined.

## Timeline notes

The Wilson Center's ISIS timeline is imported as 457 dated notes in `src/data/chronicle/`. They scroll past with the slider, each with the links the compilation itself cites. They are context: not plotted, not counted toward any grade, and not checked by this project. To promote one, copy it into `events.geojson` with coordinates and a second, independent source.

## The tour

`src/data/tour.json` holds twelve stops, each a date, an optional selection and an optional viewport, plus a line of narration. The tour is the thing to link from a piece of writing: a reader who lands on a static map has to work out the controls, and one who lands on the tour is walked through an argument.

The narration is the only editorial writing in the project, and it is placeholder. Rewrite it. The stops are just coordinates in time, and everything the narration points at is a record the reader can open.

## Importing UCDP

Download the CSV yourself; the script never fetches. The current release is GED Global 26.1, covering 1989 to 2025. Open https://ucdp.uu.se/downloads/ in a browser and take the GED Global CSV, or:

```powershell
# Windows PowerShell
Invoke-WebRequest https://ucdp.uu.se/downloads/ged/ged261-csv.zip -OutFile ged261-csv.zip
Expand-Archive .\ged261-csv.zip -DestinationPath .
dir *.csv                            # the file is named for the version, e.g. GEDEvent_v26_1.csv
npx tsx scripts/import-ucdp.ts .\GEDEvent_v26_1.csv --from 2000 --min-deaths 5
```

```bash
# macOS or Linux
curl -O https://ucdp.uu.se/downloads/ged/ged261-csv.zip
unzip ged261-csv.zip
npx tsx scripts/import-ucdp.ts GEDEvent_v26_1.csv --from 2000 --min-deaths 5
```

The CSV runs to hundreds of megabytes, so the importer streams it rather than reading it whole: a single string that size is past what Node will allocate. It prints progress every 100,000 rows.

The codebook, which documents every column the importer reads, is at https://ucdp.uu.se/downloads/ged/ged261.pdf. UCDP requires citation; the required form is already in the `ucdp-ged` record in `sources.json`. It writes `src/data/events-ucdp.geojson`, which the app picks up automatically — any `events-*.geojson` beside the curated file is loaded. Imported events are graded `dataset`, so the existing evidence filter already separates them from curated ones and no new layer toggle is needed.

The real work is `src/data/actor_map.json`. UCDP's perpetrator names are its own and rarely match ours, so the importer prints every unmapped perpetrator ranked by death toll; add the ones worth having and run it again. UCDP's `where_prec` and `date_prec` map onto this project's location precision and fuzzy dates, so an event UCDP knows only to the month arrives as a month.

GTD can be imported locally but not redistributed, so only an import script for it would ever be committed.

## Adding data

Add the source first, then the fact that cites it. The data files are JSON with `//` comments, which are part of the record and survive the loader.

```json
{ "id": "headley-surveils-for-let", "from": "headley", "to": "lashkar-e-taiba",
  "type": "conducted_surveillance_for", "start": "2005", "end": "2008-11", "evidence": "adjudicated",
  "claim": "Admitted that from late 2005 he made five surveillance trips to India before the Mumbai attacks.",
  "sources": [ { "id": "doj-2010-headley-plea" } ] }
```

Relationship types are a fixed vocabulary in `src/core/types.ts`. Dates are `yyyy`, `yyyy-MM` or `yyyy-MM-dd`. Event geometry is GeoJSON, so coordinates are `[lon, lat]`; keyframes use named `lat` and `lon` fields, and the validator flags out-of-range values either way. `network` on an actor is a colour grouping and says nothing about membership.

## What is in the data

Twenty-four actors, eighteen links, sixteen designations, twenty-five events and fifty-six sources, traceable to the 9/11 Commission Report, DOJ plea and sentencing releases, Treasury and State designations, the Webster Commission, UNITAD, UN Security Council statements, the Federal Register, Hansard, CTC Sentinel and AP.

## What is deliberately missing

**Territory.** The Islamic State at its peak held ground the size of a country and the map draws it as a dot on Raqqa. The schema has no territory field because populating one would mean drawing borders no source in this project gives. The fix is a sourced conflict-mapping shapefile, not a guess, and until there is one the gap stays visible.

**Succession.** `succeeded_by` exists in the vocabulary and is used only for Wagner and Africa Corps. Bin Laden to Zawahiri is the obvious second case, and it is absent because the sources here describe Zawahiri as deputy and later as emir without ever dating the handover.

**Whole regions and groups.** No AQIM or JNIM, no ISWAP, no Houthis, no TTP or Haqqani network, no Hamas or Palestinian Islamic Jihad, no Abu Sayyaf. Boko Haram is present as a designation with no attacks attached. Al-Shabaab's history, including the 2012 al-Qaeda merger, is unsourced here.

**Specific records.** Zarqawi before 2004; Wagner outside Mali, CAR and Sudan; the 1983 Beirut barracks and 2003 Baghdad UN bombings; a Treasury designation for MOIS. Khalid Sheikh Mohammed sits at country precision because the White House statement announcing his detention does not name Rawalpindi. Soleimani sits at country precision because the Defence Department statement never says where the strike happened.

**Counterterrorism without a cost column.** Drone strikes are plotted as clean blue dots with no civilian casualty figures, and Awlaki was a US citizen killed without trial. The map records the operations and says nothing about what they cost or whether they were lawful, which is a real gap rather than neutrality.

Two analytical framings from Benjamin and Simon's May 2024 Atlantic essay sit in the al-Qaeda and ISIS summaries, named as their reading rather than stated as fact. The schema has no slot for an argument, so an interpretation travels in a summary with its author named, never as a link, a date or an evidence grade.

## Deploying

Live at **https://saedarm.github.io/TerrorTracker/**.

`.github/workflows/deploy.yml` builds and deploys there on every push to `main`, after the data checks and tests pass, so a sourcing error never reaches the web. It is already switched on (Settings → Pages → Source → GitHub Actions). Cloudflare Pages works too: build command `npm run build`, output directory `dist`. The build uses relative asset paths, so a project subfolder in the URL needs no configuration.

Imported UCDP events are bundled into the JavaScript at build time, so keep an import filtered — under about 5 MB in `src/data/events-ucdp.geojson`. Loading it at runtime instead is the change to make before importing the whole dataset.

## Licence

MIT, with the cited documents remaining their publishers' property. See LICENSE.
