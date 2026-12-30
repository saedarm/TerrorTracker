import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importUcdp, parseCsv } from "../scripts/import-ucdp";

const rows = parseCsv(readFileSync(join(process.cwd(), "test/fixtures/ged-sample.csv"), "utf8"));
const actorMap = {
  "Al-Shabaab": "al-shabaab",
  "Jama'atu Ahlis Sunna Lidda'awati wal-Jihad": "boko-haram",
  IS: "isis",
};
const run = () => importUcdp(rows, { actorMap });

describe("the UCDP importer", () => {
  it("reads quoted fields with commas in them", () => {
    expect(rows).toHaveLength(6);
    expect(rows[1]!.source_headline).toBe("Attack on town, dozens dead");
  });

  it("imports the rows it can map and place", () => {
    expect(run().imported).toBe(3);
  });

  it("carries UCDP's date precision into a fuzzy date rather than inventing a day", () => {
    const byId = new Map(run().features.map((f) => [f.properties!.id, f.properties!]));
    expect(byId.get("ucdp-101")!.date).toBe("2015-04-02");
    expect(byId.get("ucdp-102")!.date).toBe("2014-08");
  });

  it("carries UCDP's location precision too", () => {
    const byId = new Map(run().features.map((f) => [f.properties!.id, f.properties!]));
    expect(byId.get("ucdp-101")!.precision).toBe("exact");
    expect(byId.get("ucdp-102")!.precision).toBe("city");
    expect(byId.get("ucdp-103")!.precision).toBe("city");
  });

  it("writes coordinates in GeoJSON order", () => {
    const f = run().features.find((f) => f.properties!.id === "ucdp-101")!;
    expect((f.geometry as GeoJSON.Point).coordinates).toEqual([39.6461, -0.4536]);
  });

  it("grades everything as dataset attribution, never higher", () => {
    expect(run().features.every((f) => f.properties!.evidence === "dataset")).toBe(true);
  });

  it("reports unmapped perpetrators instead of dropping them silently", () => {
    const unmapped = run().unmapped;
    expect(unmapped[0]!.name).toBe("Unknown armed group");
    expect(unmapped[0]!.deaths).toBe(587);
  });

  it("drops rows with impossible coordinates and zero-death rows", () => {
    const reasons = Object.fromEntries(run().skipped.map((s) => [s.reason, s.count]));
    expect(reasons["no usable coordinates"]).toBe(1);
    expect(reasons["below the death threshold"]).toBe(1);
  });

  it("honours a year filter", () => {
    expect(importUcdp(rows, { actorMap, from: 2015, to: 2016 }).imported).toBe(2);
  });
});

describe("streaming", () => {
  it("parses the same rows when the file arrives in awkward chunks", async () => {
    const { CsvParser } = await import("../scripts/import-ucdp");
    const text = readFileSync(join(process.cwd(), "test/fixtures/ged-sample.csv"), "utf8");
    for (const size of [1, 7, 64, 4096]) {
      const parser = new CsvParser();
      const streamed: Record<string, string>[] = [];
      for (let i = 0; i < text.length; i += size) {
        parser.push(text.slice(i, i + size), (r) => streamed.push(r));
      }
      parser.end((r) => streamed.push(r));
      expect(streamed, `chunk size ${size}`).toEqual(rows);
    }
  });

  it("keeps a quoted comma intact across a chunk boundary", async () => {
    const { CsvParser } = await import("../scripts/import-ucdp");
    const parser = new CsvParser();
    const out: Record<string, string>[] = [];
    parser.push('a,b\n1,"x', (r) => out.push(r));
    parser.push(', y"\n', (r) => out.push(r));
    parser.end((r) => out.push(r));
    expect(out).toEqual([{ a: "1", b: "x, y" }]);
  });
});
