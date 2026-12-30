import { parseJsonc } from "./jsonc";
import type { ActorsFile, ChronicleFile, Designation, EventRecord, Relationship, Source } from "./types";
import type { RawData } from "./validate";

export interface SourceTexts {
  actors: string;
  relationships: string;
  designations: string;
  sources: string;
  /** events.geojson first, then any imported file such as events-ucdp.geojson. */
  events: string | string[];
  chronicles: { name: string; text: string }[];
}

/**
 * Reads a GeoJSON FeatureCollection of Point features into event records.
 * Hand-rolled so a bad feature is reported on its own instead of failing the file.
 */
function readEvents(text: string): EventRecord[] {
  const collection = parseJsonc<{ features?: unknown[] }>(text, "events.geojson");
  if (!Array.isArray(collection.features)) throw new Error("events.geojson has no features array");

  return collection.features.map((raw, index) => {
    const f = raw as { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: number[] } };
    const props = f.properties;
    if (!props) throw new Error(`events.geojson feature #${index + 1} has no properties`);
    if (f.geometry?.type !== "Point") throw new Error(`event "${props.id}" geometry must be a Point`);
    const coords = f.geometry.coordinates;
    if (!coords || coords.length < 2) throw new Error(`event "${props.id}" needs [lon, lat]`);
    // GeoJSON order is [lon, lat].
    return { ...props, lon: coords[0], lat: coords[1] } as EventRecord;
  });
}

export function buildRaw(texts: SourceTexts): RawData {
  return {
    actors: parseJsonc<ActorsFile>(texts.actors, "actors.json"),
    relationships: parseJsonc<Relationship[]>(texts.relationships, "relationships.json"),
    designations: parseJsonc<Designation[]>(texts.designations, "designations.json"),
    sources: parseJsonc<Source[]>(texts.sources, "sources.json"),
    events: (Array.isArray(texts.events) ? texts.events : [texts.events]).flatMap(readEvents),
    chronicles: texts.chronicles.map((c) => parseJsonc<ChronicleFile>(c.text, c.name)),
  };
}
