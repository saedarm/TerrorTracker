/**
 * Turns a UCDP Georeferenced Event Dataset export into events this map can draw.
 *
 *   npx tsx scripts/import-ucdp.ts <GEDEvent.csv> [--out src/data/events-ucdp.geojson]
 *                                                 [--from 1989] [--to 2025] [--min-deaths 1]
 *
 * UCDP is the backbone this project needs: free, georeferenced, and honest about how
 * precisely it knows each date and place. It is also the fix for the dataset's bias, because
 * its coverage follows the deaths rather than the prosecutions.
 *
 * Everything imported is graded `dataset`: UCDP coded the attribution, nobody adjudicated it.
 * It lands in its own file and its own map layer, never merged with the hand-curated events,
 * because the two count different things.
 *
 * Download the CSV yourself from https://ucdp.uu.se/downloads/ — this script never fetches.
 */
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import type { EventRecord, LocationPrecision } from "../src/core/types";

const UCDP_SOURCE_ID = "ucdp-ged";

/** UCDP's where_prec, 1-7, mapped onto how precisely we will claim to know the place. */
function precisionOf(wherePrec: string): LocationPrecision {
  switch (wherePrec) {
    case "1":
      return "exact";
    case "2":
    case "3":
      return "city";
    case "4":
      return "admin1";
    default:
      return "country";
  }
}

/**
 * UCDP's date_prec, 1-5. Anything vaguer than an exact day becomes a month, and a
 * year-only event becomes a year: the fuzzy date then carries the uncertainty rather
 * than hiding it behind a false day.
 */
function dateOf(start: string, prec: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(start.trim());
  if (!m) return null;
  const [, year, month, day] = m;
  if (prec === "5") return year!;
  if (prec === "1") return `${year}-${month}-${day}`;
  return `${year}-${month}`;
}

/**
 * RFC 4180 enough for UCDP: quoted fields, doubled quotes, embedded newlines and commas.
 * Written as a chunk-at-a-time state machine because the global GED export is far too big
 * to hold in one string: Node caps a single string at around a gigabyte, and reading the
 * file whole would throw before a single row was parsed.
 */
export class CsvParser {
  private header: string[] | null = null;
  private row: string[] = [];
  private field = "";
  private quoted = false;

  push(chunk: string, onRow: (row: Record<string, string>) => void): void {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (this.quoted) {
        if (c === '"') {
          if (chunk[i + 1] === '"') {
            this.field += '"';
            i++;
          } else this.quoted = false;
        } else this.field += c;
        continue;
      }
      if (c === '"') this.quoted = true;
      else if (c === ",") this.endField();
      else if (c === "\n" || c === "\r") {
        // A \r\n split across two chunks is harmless: the empty row it would make is dropped.
        if (c === "\r" && chunk[i + 1] === "\n") i++;
        this.endRow(onRow);
      } else this.field += c;
    }
  }

  end(onRow: (row: Record<string, string>) => void): void {
    this.endRow(onRow);
  }

  private endField(): void {
    this.row.push(this.field);
    this.field = "";
  }

  private endRow(onRow: (row: Record<string, string>) => void): void {
    this.endField();
    const row = this.row;
    this.row = [];
    if (!row.some((v) => v !== "")) return;
    if (!this.header) {
      this.header = row.map((h) => h.trim());
      return;
    }
    const header = this.header;
    onRow(Object.fromEntries(header.map((h, i) => [h, (row[i] ?? "").trim()])));
  }
}

/** Whole-string convenience, for fixtures and tests. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const parser = new CsvParser();
  parser.push(text, (r) => rows.push(r));
  parser.end((r) => rows.push(r));
  return rows;
}

export interface ImportOptions {
  /** UCDP's side_b name to one of our actor ids. Names UCDP uses are not names we use. */
  actorMap: Record<string, string>;
  from?: number;
  to?: number;
  minDeaths?: number;
}

export interface ImportResult {
  features: GeoJSON.Feature[];
  imported: number;
  skipped: { reason: string; count: number }[];
  /** UCDP perpetrator names with no entry in the actor map, commonest first. */
  unmapped: { name: string; events: number; deaths: number }[];
}

/** Accumulates one row at a time, so a streamed import never holds more than its output. */
export class UcdpImport {
  readonly features: GeoJSON.Feature[] = [];
  private readonly skipped = new Map<string, number>();
  private readonly unmapped = new Map<string, { events: number; deaths: number }>();

  constructor(private readonly options: ImportOptions) {}

  result(): ImportResult {
    return {
      features: this.features,
      imported: this.features.length,
      skipped: [...this.skipped]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count),
      unmapped: [...this.unmapped]
        .map(([name, v]) => ({ name, ...v }))
        .sort((a, b) => b.deaths - a.deaths)
        .slice(0, 40),
    };
  }

  add(row: Record<string, string>): void {
    const { actorMap, from = 0, to = 9999, minDeaths = 1 } = this.options;
    const features = this.features;
    const unmapped = this.unmapped;
    const skip = (reason: string) => this.skipped.set(reason, (this.skipped.get(reason) ?? 0) + 1);
    {
    const year = Number(row.year);
    if (!Number.isFinite(year) || year < from || year > to) {
      skip("outside the requested years");
      return;
    }

    const deaths = Number(row.best);
    if (!Number.isFinite(deaths) || deaths < minDeaths) {
      skip("below the death threshold");
      return;
    }

    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      skip("no usable coordinates");
      return;
    }

    const date = dateOf(row.date_start ?? "", row.date_prec ?? "");
    if (!date) {
      skip("unreadable date");
      return;
    }

    const perpetrator = (row.side_b ?? "").trim();
    const actorId = actorMap[perpetrator];
    if (!actorId) {
      const seen = unmapped.get(perpetrator) ?? { events: 0, deaths: 0 };
      unmapped.set(perpetrator, { events: seen.events + 1, deaths: seen.deaths + deaths });
      skip("perpetrator not in the actor map");
      return;
    }

    const place = [row.where_description, row.adm_1, row.country].filter(Boolean).join(", ");
    const endDate = dateOf(row.date_end ?? "", row.date_prec ?? "");

    const properties: Omit<EventRecord, "lon" | "lat"> = {
      id: `ucdp-${row.id}`,
      title: `${perpetrator} attack, ${row.country}`,
      type: "attack",
      date,
      ...(endDate && endDate !== date ? { endDate } : {}),
      place: place || (row.country ?? "unknown"),
      precision: precisionOf(row.where_prec ?? ""),
      perpetrators: [actorId],
      fatalities: deaths,
      evidence: "dataset",
      summary:
        `UCDP records ${deaths} death${deaths === 1 ? "" : "s"} in this event, coded to ${perpetrator}. ` +
        `Attribution and toll are as the dataset coded them, not as a court or a government established them.` +
        (row.source_headline ? ` UCDP's cited headline: "${row.source_headline}".` : ""),
      sources: [{ id: UCDP_SOURCE_ID, locator: `GED event ${row.id}` }],
    };

    features.push({
      type: "Feature",
      properties: properties as unknown as GeoJSON.GeoJsonProperties,
      // GeoJSON order is [lon, lat].
      geometry: { type: "Point", coordinates: [lon, lat] },
    });
  }

  }
}

/** Whole-array convenience, for fixtures and tests. */
export function importUcdp(rows: Record<string, string>[], options: ImportOptions): ImportResult {
  const run = new UcdpImport(options);
  for (const row of rows) run.add(row);
  return run.result();
}

// ---------------------------------------------------------------- command line

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const input = args.find((a) => !a.startsWith("--"));
  if (!input) {
    console.error("usage: npx tsx scripts/import-ucdp.ts <GEDEvent.csv> [--out <file>] [--from Y] [--to Y] [--min-deaths N]");
    process.exit(2);
  }
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };

  const actorMap = JSON.parse(readFileSync("src/data/actor_map.json", "utf8")) as {
    ucdp: Record<string, string>;
  };

  const run = new UcdpImport({
    actorMap: actorMap.ucdp,
    from: flag("from") ? Number(flag("from")) : undefined,
    to: flag("to") ? Number(flag("to")) : undefined,
    minDeaths: flag("min-deaths") ? Number(flag("min-deaths")) : undefined,
  });

  const parser = new CsvParser();
  let rows = 0;
  const stream = createReadStream(input, { encoding: "utf8" });
  stream.on("data", (chunk) => {
    parser.push(chunk as string, (row) => {
      rows++;
      if (rows % 100_000 === 0) process.stderr.write(`  read ${rows.toLocaleString("en-GB")} rows\n`);
      run.add(row);
    });
  });
  await new Promise<void>((resolve, reject) => {
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  parser.end((row) => run.add(row));
  const result = run.result();
  console.log(`read ${rows.toLocaleString("en-GB")} rows`);

  const out = flag("out") ?? "src/data/events-ucdp.geojson";
  writeFileSync(out, JSON.stringify({ type: "FeatureCollection", features: result.features }, null, 1));

  console.log(`${result.imported} events written to ${out}`);
  for (const s of result.skipped) console.log(`  skipped ${s.count}: ${s.reason}`);
  if (result.unmapped.length) {
    console.log(`\nUnmapped perpetrators, by deaths. Add the ones you want to src/data/actor_map.json:`);
    for (const u of result.unmapped) {
      console.log(`  ${String(u.deaths).padStart(7)} deaths  ${String(u.events).padStart(5)} events  ${u.name}`);
    }
  }
}

if (process.argv[1]?.endsWith("import-ucdp.ts")) await main();
