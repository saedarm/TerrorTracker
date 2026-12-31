// MapLibre 6 loads its worker from a separate file, resolved at runtime against
// import.meta.url. Bundled, that points at our own chunk, so the worker 404s and the map
// renders nothing but its background colour: no land, no borders, no links, no events.
// Asking Vite for the worker's URL makes it emit the file and hand back the real path.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import {
  AttributionControl,
  GeoJSONSource,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
  type MapOptions,
} from "maplibre-gl";
import { basemap } from "./data";
import { EVENT_INK, NETWORK_INK } from "./palette";
import type { Evidence, EventType } from "./core/types";

setWorkerUrl(workerUrl);

/** Meridians and parallels every 15°, drawn as hairlines like an engraved plate. */
function graticule(): GeoJSON.FeatureCollection {
  const lines: GeoJSON.Feature[] = [];
  for (let lon = -180; lon <= 180; lon += 15) {
    const coords: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) coords.push([lon, lat]);
    lines.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const coords: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) coords.push([lon, lat]);
    lines.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });
  }
  return { type: "FeatureCollection", features: lines };
}

const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Evidence is carried by the line itself: court heavy and solid, press light and dotted. */
const EVIDENCE_LINE: Record<Evidence, { width: number; dash?: number[] }> = {
  adjudicated: { width: 2.4 },
  official: { width: 1.6 },
  dataset: { width: 1.3, dash: [3, 2] },
  reported: { width: 1.3, dash: [1, 2.2] },
};

type Style = NonNullable<MapOptions["style"]>;

function style(): Style {
  const linkLayers = (Object.keys(EVIDENCE_LINE) as Evidence[]).map((grade) => {
    const spec = EVIDENCE_LINE[grade];
    return {
      id: `links-${grade}`,
      type: "line" as const,
      source: "links",
      filter: ["==", ["get", "evidence"], grade] as never,
      paint: {
        "line-color": ["case", ["get", "dim"], "#A9ADA4", ["get", "past"], "#8D9299", "#2C3136"] as never,
        "line-width": ["case", ["get", "dim"], spec.width * 0.7, spec.width] as never,
        "line-opacity": ["case", ["get", "dim"], 0.35, ["get", "past"], 0.55, 0.85] as never,
        ...(spec.dash ? { "line-dasharray": spec.dash } : {}),
      },
    };
  });

  return {
    version: 8,
    sources: {
      land: { type: "geojson", data: basemap.land },
      borders: { type: "geojson", data: basemap.borders as never },
      graticule: { type: "geojson", data: graticule() },
      links: { type: "geojson", data: empty },
      track: { type: "geojson", data: empty },
      events: { type: "geojson", data: empty },
    },
    layers: [
      { id: "sea", type: "background", paint: { "background-color": "#DBDED6" } },
      {
        id: "graticule",
        type: "line",
        source: "graticule",
        paint: { "line-color": "#CBCFC5", "line-width": 0.6 },
      },
      { id: "land", type: "fill", source: "land", paint: { "fill-color": "#F3F2EC" } },
      {
        id: "coast",
        type: "line",
        source: "land",
        paint: { "line-color": "#AFB4A8", "line-width": 0.8 },
      },
      {
        id: "borders",
        type: "line",
        source: "borders",
        paint: { "line-color": "#C7CABF", "line-width": 0.7, "line-dasharray": [2, 2] },
      },
      {
        id: "track-line",
        type: "line",
        source: "track",
        filter: ["==", ["geometry-type"], "LineString"],
        paint: {
          "line-color": ["get", "ink"],
          "line-width": 1.2,
          "line-dasharray": [4, 3],
          "line-opacity": 0.75,
        },
      },
      ...linkLayers,
      {
        id: "track-stops",
        type: "circle",
        source: "track",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 3,
          "circle-color": ["get", "ink"],
          "circle-opacity": ["case", ["get", "future"], 0.25, 0.8],
          "circle-stroke-width": 1,
          "circle-stroke-color": "#F3F2EC",
        },
      },
      {
        id: "events",
        type: "circle",
        source: "events",
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": ["get", "ink"],
          "circle-opacity": ["case", ["get", "dim"], 0.18, 0.5],
          "circle-stroke-width": ["case", ["get", "selected"], 2, 1],
          "circle-stroke-color": ["case", ["get", "selected"], "#1B1E22", ["get", "ink"]],
          "circle-stroke-opacity": ["case", ["get", "dim"], 0.3, 0.95],
        },
      },
    ],
  };
}

export interface LinkShape {
  id: string;
  evidence: Evidence;
  from: [number, number];
  to: [number, number];
  past: boolean;
  dim: boolean;
}

export interface EventShape {
  id: string;
  type: EventType;
  lon: number;
  lat: number;
  fatalities?: number;
  dim: boolean;
  selected: boolean;
}

export interface TrackShape {
  ink: string;
  runs: [number, number][][];
  stops: { lon: number; lat: number; future: boolean }[];
}

export function createMap(container: HTMLElement): MapLibreMap {
  const map = new MapLibreMap({
    container,
    style: style(),
    center: [28, 24],
    zoom: 2.4,
    minZoom: 1.2,
    maxZoom: 9,
    attributionControl: false,
    dragRotate: false,
    renderWorldCopies: true,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }), "top-right");
  map.addControl(
    new AttributionControl({
      compact: true,
      customAttribution: "Outlines: Natural Earth, via world-atlas",
    }),
    "bottom-right",
  );
  return map;
}

/** Fatalities size the dot only where a source states them; unknown gets a middle size. */
function eventRadius(e: EventShape): number {
  if (e.fatalities === undefined) return 5;
  return Math.min(16, 4 + 2.6 * Math.log10(1 + e.fatalities));
}

function source(map: MapLibreMap, id: string): GeoJSONSource | null {
  // render() can run before the style finishes loading, and getSource is undefined until then,
  // so the existence of the source is the guard. Not isStyleLoaded(): that stays false while the
  // style has any outstanding work, including well after the load event, and every setData call
  // was being dropped on the floor. The map kept its land and borders, which are baked into the
  // style, and silently lost everything we feed it at runtime: links, tracks and all the events.
  return (map.getSource(id) as GeoJSONSource | undefined) ?? null;
}

export function setLinks(map: MapLibreMap, links: LinkShape[]): void {
  const src = source(map, "links");
  if (!src) return;
  const data: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: links.map((l) => ({
      type: "Feature",
      properties: { id: l.id, evidence: l.evidence, past: l.past, dim: l.dim },
      geometry: { type: "LineString", coordinates: [l.from, l.to] },
    })),
  };
  src.setData(data);
}

export function setEvents(map: MapLibreMap, events: EventShape[]): void {
  const src = source(map, "events");
  if (!src) return;
  const data: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: events.map((e) => ({
      type: "Feature",
      properties: {
        id: e.id,
        ink: EVENT_INK[e.type],
        radius: eventRadius(e),
        dim: e.dim,
        selected: e.selected,
      },
      geometry: { type: "Point", coordinates: [e.lon, e.lat] },
    })),
  };
  src.setData(data);
}

export function setTrack(map: MapLibreMap, track: TrackShape | null): void {
  const src = source(map, "track");
  if (!src) return;
  const features: GeoJSON.Feature[] = [];
  if (track) {
    for (const run of track.runs) {
      if (run.length > 1) {
        features.push({
          type: "Feature",
          properties: { ink: track.ink },
          geometry: { type: "LineString", coordinates: run },
        });
      }
    }
    for (const stop of track.stops) {
      features.push({
        type: "Feature",
        properties: { ink: track.ink, future: stop.future },
        geometry: { type: "Point", coordinates: [stop.lon, stop.lat] },
      });
    }
  }
  src.setData({ type: "FeatureCollection", features });
}

export const inkFor = (network: string): string => NETWORK_INK[network] ?? NETWORK_INK.none!;
