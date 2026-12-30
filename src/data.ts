import actors from "./data/actors.json?raw";
import relationships from "./data/relationships.json?raw";
import designations from "./data/designations.json?raw";
import sources from "./data/sources.json?raw";
import events from "./data/events.geojson?raw";

/**
 * Any events-*.geojson sitting beside the hand-curated file is loaded too, so an import
 * (scripts/import-ucdp.ts writes events-ucdp.geojson) needs no wiring. Imported events are
 * graded `dataset`, which the evidence filter already separates from curated ones.
 */
const imported = import.meta.glob("./data/events-*.geojson", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;
import wilson from "./data/chronicle/wilson-2019-isis-timeline.json?raw";
import tourData from "./data/tour.json";
import land from "./data/land.geo.json";
import borders from "./data/borders.geo.json";
import { buildRaw } from "./core/load";
import { buildStore } from "./core/store";

export const store = buildStore(
  buildRaw({
    actors,
    relationships,
    designations,
    sources,
    events: [events, ...Object.keys(imported).sort().map((k) => imported[k]!)],
    chronicles: [{ name: "wilson-2019-isis-timeline.json", text: wilson }],
  }),
);

export interface TourStop {
  date: string;
  say: string;
  select?: string;
  view?: string;
}

export const tour = tourData as { title: string; note: string; stops: TourStop[] };

export const basemap = { land, borders } as {
  land: GeoJSON.FeatureCollection;
  borders: GeoJSON.GeoJSON;
};
