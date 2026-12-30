// One-off: turns world-atlas TopoJSON into the two GeoJSON files the basemap draws.
// Run with: npx tsx scripts/make-land.ts
import { writeFileSync } from "node:fs";
import { feature, mesh } from "topojson-client";
import topo from "world-atlas/countries-110m.json" with { type: "json" };

const t = topo as any;
const land = feature(t, t.objects.countries) as any;
const borders = mesh(t, t.objects.countries, (a: any, b: any) => a !== b);

const round = (o: unknown) =>
  JSON.parse(JSON.stringify(o), (_k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v));

writeFileSync("src/data/land.geo.json", JSON.stringify(round({ type: "FeatureCollection", features: land.features.map((f: any) => ({ type: "Feature", properties: {}, geometry: f.geometry })) })));
writeFileSync("src/data/borders.geo.json", JSON.stringify(round(borders)));
console.log("land + borders written");
