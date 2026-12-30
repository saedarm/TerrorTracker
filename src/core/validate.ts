import { parseFuzzyDate } from "./fuzzydate";
import {
  EVIDENCE_ORDER,
  RELATIONSHIP_TYPES,
  type Actor,
  type ActorsFile,
  type ChronicleFile,
  type Designation,
  type Evidence,
  type EventRecord,
  type Relationship,
  type Source,
  type SourceRef,
  type SourceType,
} from "./types";

export type Severity = "error" | "warning";
export type RecordKind =
  | "network" | "source" | "actor" | "relationship" | "designation" | "event" | "chronicle";

export interface Issue {
  severity: Severity;
  kind: RecordKind;
  id: string;
  message: string;
}

export interface RawData {
  actors: ActorsFile;
  relationships: Relationship[];
  designations: Designation[];
  sources: Source[];
  events: EventRecord[];
  chronicles: ChronicleFile[];
}

export interface Report {
  issues: Issue[];
  errors: number;
  warnings: number;
  failed: Set<string>;
}

/** Which single document types are authoritative enough on their own for a grade. */
function supports(claimed: Evidence, type: SourceType): boolean {
  switch (claimed) {
    case "adjudicated":
      return type === "judgment";
    case "official":
      return ["judgment", "prosecution", "designation", "government", "inquiry"].includes(type);
    case "dataset":
      return type === "dataset";
    case "reported":
      return !["dataset", "press", "analysis"].includes(type);
  }
}

const REQUIREMENT: Record<Evidence, string> = {
  adjudicated: "a judgment source, or two independent reports of the court outcome",
  official: "an official source, or two independent reports of it",
  dataset: "a dataset source",
  reported: "two press or analysis sources from different publishers",
};

export function validate(raw: RawData): Report {
  const issues: Issue[] = [];
  const failed = new Set<string>();

  const error = (kind: RecordKind, id: string, message: string) => {
    issues.push({ severity: "error", kind, id, message });
    failed.add(`${kind}:${id}`);
  };
  const warn = (kind: RecordKind, id: string, message: string) =>
    issues.push({ severity: "warning", kind, id, message });

  // --- sources -------------------------------------------------------------
  const sources = new Map<string, Source>();
  for (const s of raw.sources) {
    const id = s.id || "(no id)";
    if (sources.has(s.id)) { error("source", id, "Duplicate id."); continue; }
    if (!s.title) error("source", id, "Missing title.");
    if (!s.publisher) error("source", id, "Missing publisher.");
    if (!s.url && !s.citation) error("source", id, "Needs a url or a citation.");
    for (const [field, value] of [["url", s.url], ["mirror", s.mirror]] as const) {
      if (value && !/^https?:\/\//.test(value)) error("source", id, `${field} is not an absolute http(s) link.`);
    }
    if (!failed.has(`source:${id}`)) sources.set(s.id, s);
  }

  const checkRefs = (refs: SourceRef[] | undefined, kind: RecordKind, id: string, where = "") => {
    for (const r of refs ?? []) {
      if (!sources.has(r.id)) error(kind, id, `${where}unknown source "${r.id}".`);
    }
  };

  /** At least one source, all resolvable, and enough to carry the claimed grade. */
  const checkSourced = (refs: SourceRef[], claimed: Evidence, kind: RecordKind, id: string) => {
    if (!refs?.length) { error(kind, id, "No sources."); return; }
    checkRefs(refs, kind, id);
    const docs = refs.map((r) => sources.get(r.id)).filter((s): s is Source => Boolean(s));
    if (!docs.length) return;
    if (docs.some((d) => supports(claimed, d.type))) return;
    const publishers = new Set(
      docs.filter((d) => d.type === "press" || d.type === "analysis").map((d) => d.publisher.toLowerCase()),
    );
    if (claimed !== "dataset" && publishers.size >= 2) return;
    error(kind, id, `Evidence "${claimed}" needs ${REQUIREMENT[claimed]}.`);
  };

  // --- networks ------------------------------------------------------------
  const networks = new Set<string>();
  for (const n of raw.actors.networks) {
    if (networks.has(n.id)) { error("network", n.id, "Duplicate id."); continue; }
    if (!/^#[0-9a-fA-F]{6}$/.test(n.color)) error("network", n.id, `Colour "${n.color}" must be #rrggbb.`);
    else networks.add(n.id);
  }

  // --- actors --------------------------------------------------------------
  const actors = new Map<string, Actor>();
  for (const a of raw.actors.actors) {
    const id = a.id || "(no id)";
    if (actors.has(a.id)) { error("actor", id, "Duplicate id."); continue; }
    if (!a.name) error("actor", id, "Missing name.");
    if (!networks.has(a.network)) error("actor", id, `Unknown network "${a.network}".`);
    if (!a.sources?.length) warn("actor", id, "Summary has no source.");
    checkRefs(a.sources, "actor", id);

    if (a.ended) {
      if (!parseFuzzyDate(a.ended)) error("actor", id, `Ended date "${a.ended}" is not a valid date.`);
      if (!a.endedSource) error("actor", id, "Ended date has no source.");
      else checkRefs([a.endedSource], "actor", id);
    }

    for (const n of a.names ?? []) {
      if (!parseFuzzyDate(n.from)) error("actor", id, `Name "${n.name}" has an invalid date.`);
      if (!n.source) error("actor", id, `Name "${n.name}" has no source.`);
      else checkRefs([n.source], "actor", id);
    }

    if (!a.keyframes?.length) warn("actor", id, "No keyframes, so this actor never appears on the map.");

    const ended = a.ended ? parseFuzzyDate(a.ended) : null;
    for (const k of a.keyframes ?? []) {
      const at = parseFuzzyDate(k.date);
      const where = `keyframe ${k.date}: `;
      if (!at) { error("actor", id, `${where}invalid date.`); continue; }
      if (!k.source) error("actor", id, `${where}no source.`);
      else checkRefs([k.source], "actor", id, where);

      if (!k.hidden) {
        if (k.lat === undefined || k.lon === undefined) {
          error("actor", id, `${where}needs lat and lon, or hidden: true.`);
        } else if (k.lat < -90 || k.lat > 90 || k.lon < -180 || k.lon > 180) {
          error("actor", id, `${where}coordinates out of range (${k.lat}, ${k.lon}).`);
        }
        if (!k.place) error("actor", id, `${where}missing place name.`);
      }
      if (ended && at.earliest > ended.latest) error("actor", id, `${where}after the actor ended.`);
      if (k.confidence === "low") warn("actor", id, `${where}low confidence.`);
    }

    if (!failed.has(`actor:${id}`)) actors.set(a.id, a);
  }

  // --- relationships -------------------------------------------------------
  const seenLinks = new Set<string>();
  for (const r of raw.relationships) {
    const id = r.id || "(no id)";
    if (seenLinks.has(r.id)) { error("relationship", id, "Duplicate id."); continue; }
    seenLinks.add(r.id);

    for (const end of [r.from, r.to]) {
      if (!actors.has(end)) error("relationship", id, `Unknown or invalid actor "${end}".`);
    }
    if (r.from === r.to) error("relationship", id, "An actor cannot link to itself.");
    if (!RELATIONSHIP_TYPES[r.type]) error("relationship", id, `Unknown type "${r.type}".`);
    if (!r.claim) error("relationship", id, "Missing claim.");

    const start = parseFuzzyDate(r.start);
    if (!start) error("relationship", id, `Invalid start date "${r.start}".`);
    const end = r.end ? parseFuzzyDate(r.end) : null;
    if (r.end && !end) error("relationship", id, `Invalid end date "${r.end}".`);
    if (start && end && end.latest < start.earliest) error("relationship", id, "Ends before it starts.");

    if (start) {
      for (const actorId of [r.from, r.to]) {
        const actor = actors.get(actorId);
        const actorEnd = actor?.ended ? parseFuzzyDate(actor.ended) : null;
        if (actorEnd && start.earliest > actorEnd.latest) {
          error("relationship", id, `Starts after "${actorId}" ended.`);
        }
      }
    }
    checkSourced(r.sources, r.evidence, "relationship", id);
    for (const end of [r.from, r.to]) {
      if (actors.get(end)?.livingUnconvicted && EVIDENCE_ORDER[r.evidence] > EVIDENCE_ORDER.official) {
        error(
          "relationship",
          id,
          `"${end}" is living and never convicted, so this link needs court or official evidence, not "${r.evidence}".`,
        );
      }
    }
  }

  // --- designations --------------------------------------------------------
  for (const d of raw.designations) {
    const id = `${d.actor}/${d.regime}/${d.date}`;
    if (!actors.has(d.actor)) error("designation", id, `Unknown or invalid actor "${d.actor}".`);
    if (!d.authority) error("designation", id, "Missing authority.");
    if (!d.regime) error("designation", id, "Missing regime.");
    const made = parseFuzzyDate(d.date);
    if (!made) error("designation", id, `Invalid date "${d.date}".`);
    const revoked = d.revoked ? parseFuzzyDate(d.revoked) : null;
    if (made && revoked && revoked.earliest < made.earliest) error("designation", id, "Revoked before it was made.");
    checkSourced(d.sources, "official", "designation", id);
  }

  // --- events --------------------------------------------------------------
  const seenEvents = new Set<string>();
  for (const e of raw.events) {
    const id = e.id || "(no id)";
    if (seenEvents.has(e.id)) { error("event", id, "Duplicate id."); continue; }
    seenEvents.add(e.id);
    if (!e.title) error("event", id, "Missing title.");
    if (!parseFuzzyDate(e.date)) error("event", id, `Invalid date "${e.date}".`);
    if (e.lat < -90 || e.lat > 90 || e.lon < -180 || e.lon > 180) {
      error("event", id, `Coordinates out of range (${e.lat}, ${e.lon}). GeoJSON order is [lon, lat].`);
    }
    if (e.fatalities !== undefined && e.fatalities < 0) error("event", id, "Negative fatalities.");
    for (const actorId of [...(e.perpetrators ?? []), ...(e.targets ?? []), ...(e.people ?? [])]) {
      if (!actors.has(actorId)) error("event", id, `Unknown or invalid actor "${actorId}".`);
    }
    checkSourced(e.sources, e.evidence, "event", id);
    for (const actorId of [...(e.perpetrators ?? []), ...(e.people ?? [])]) {
      if (actors.get(actorId)?.livingUnconvicted && EVIDENCE_ORDER[e.evidence] > EVIDENCE_ORDER.official) {
        error(
          "event",
          id,
          `"${actorId}" is living and never convicted, so naming them here needs court or official evidence, not "${e.evidence}".`,
        );
      }
    }
  }

  // --- chronicles ----------------------------------------------------------
  for (const c of raw.chronicles) {
    const id = c.importedFrom || "(no id)";
    if (!sources.has(c.source)) {
      error("chronicle", id, `Unknown source "${c.source}". Add the compilation to sources.json.`);
    }
    const unlinked = c.entries.filter((e) => !e.links.length).length;
    if (unlinked) warn("chronicle", id, `${unlinked} of ${c.entries.length} entries cite no link of their own.`);
  }

  // --- unused sources usually mean a typo in an id somewhere ---------------
  const used = new Set<string>();
  const add = (refs?: SourceRef[]) => refs?.forEach((r) => used.add(r.id));
  for (const a of raw.actors.actors) {
    add(a.sources);
    a.keyframes?.forEach((k) => k.source && used.add(k.source.id));
    a.names?.forEach((n) => n.source && used.add(n.source.id));
    if (a.endedSource) used.add(a.endedSource.id);
  }
  raw.relationships.forEach((r) => add(r.sources));
  raw.designations.forEach((d) => add(d.sources));
  raw.events.forEach((e) => add(e.sources));
  raw.chronicles.forEach((c) => used.add(c.source));
  for (const id of sources.keys()) {
    if (!used.has(id)) warn("source", id, "Not referenced by anything.");
  }

  return {
    issues,
    failed,
    errors: issues.filter((i) => i.severity === "error").length,
    warnings: issues.filter((i) => i.severity === "warning").length,
  };
}

export function reportToText(report: Report): string {
  const order = { error: 0, warning: 1 };
  const lines = [...report.issues]
    .sort((a, b) => order[a.severity] - order[b.severity] || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
    .map((i) => `${i.severity === "error" ? "ERROR" : "warn "}  ${i.kind.padEnd(12)} ${i.id.padEnd(34)} ${i.message}`);
  lines.push(`${report.errors} error(s), ${report.warnings} warning(s). Records with errors are not loaded.`);
  return lines.join("\n");
}

export { EVIDENCE_ORDER };
