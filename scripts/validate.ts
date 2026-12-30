// Runs the same checks the app runs, headless. Exits 1 on any error, so CI can gate on it:
//   npm run validate
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildRaw } from "../src/core/load";
import { buildStore } from "../src/core/store";

const dir = join(process.cwd(), "src/data");
const read = (name: string) => readFileSync(join(dir, name), "utf8");
const chronicleDir = join(dir, "chronicle");

const store = buildStore(
  buildRaw({
    actors: read("actors.json"),
    relationships: read("relationships.json"),
    designations: read("designations.json"),
    sources: read("sources.json"),
    events: read("events.geojson"),
    chronicles: readdirSync(chronicleDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((name) => ({ name, text: readFileSync(join(chronicleDir, name), "utf8") })),
  }),
);

const { reportToText } = await import("../src/core/validate");
console.log(reportToText(store.report));
console.log(
  `${store.actors.size} actors, ${store.links.length} links, ${store.designations.length} designations, ` +
    `${store.events.length} events, ${store.sources.size} sources, ${store.chronicle.length} timeline notes`,
);
process.exit(store.report.errors > 0 ? 1 : 0);
