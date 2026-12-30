import { fuzzy, parseFuzzyDate, type FuzzyDate } from "./fuzzydate";
import { validate, type RawData, type Report } from "./validate";
import {
  EVIDENCE_ORDER,
  type Actor,
  type ChronicleEntry,
  type Designation,
  type Evidence,
  type EventRecord,
  type Keyframe,
  type Network,
  type Relationship,
  type Source,
  type SourceType,
} from "./types";

export interface Link extends Relationship {
  startAt: FuzzyDate;
  /** The documented end, or when either actor ended, whichever comes first. */
  effectiveEnd: number;
}

export interface TimedEvent extends EventRecord {
  at: FuzzyDate;
}

export interface TimedChronicle extends ChronicleEntry {
  at: FuzzyDate;
}

export interface Store {
  networks: Network[];
  networkById: Map<string, Network>;
  actors: Map<string, Actor>;
  links: Link[];
  designations: Designation[];
  sources: Map<string, Source>;
  events: TimedEvent[];
  chronicle: TimedChronicle[];
  report: Report;
  minDate: number;
  maxDate: number;
}

export function buildStore(raw: RawData): Store {
  const report = validate(raw);
  const ok = (kind: string, id: string) => !report.failed.has(`${kind}:${id}`);

  const networks = raw.actors.networks;
  const actors = new Map<string, Actor>();
  for (const a of raw.actors.actors) {
    if (!ok("actor", a.id)) continue;
    a.keyframes = [...(a.keyframes ?? [])].sort(
      (x, y) => fuzzy(x.date).earliest - fuzzy(y.date).earliest,
    );
    actors.set(a.id, a);
  }

  const endOf = (id: string): number | null => {
    const ended = actors.get(id)?.ended;
    const parsed = ended ? parseFuzzyDate(ended) : null;
    return parsed ? parsed.latest : null;
  };

  const links: Link[] = raw.relationships
    .filter((r) => ok("relationship", r.id))
    .map((r) => {
      const candidates = [endOf(r.from), endOf(r.to), r.end ? fuzzy(r.end).latest : null].filter(
        (v): v is number => v !== null,
      );
      return {
        ...r,
        startAt: fuzzy(r.start),
        effectiveEnd: candidates.length ? Math.min(...candidates) : Number.POSITIVE_INFINITY,
      };
    });

  const events: TimedEvent[] = raw.events
    .filter((e) => ok("event", e.id))
    .map((e) => ({ ...e, at: fuzzy(e.date) }))
    .sort((a, b) => a.at.earliest - b.at.earliest);

  const chronicle: TimedChronicle[] = raw.chronicles
    .filter((c) => ok("chronicle", c.importedFrom))
    .flatMap((c) => c.entries.map((e) => ({ ...e, sourceId: c.source, at: fuzzy(e.date) })))
    .sort((a, b) => a.at.earliest - b.at.earliest);

  const designations = raw.designations
    .filter((d) => ok("designation", `${d.actor}/${d.regime}/${d.date}`))
    .sort((a, b) => fuzzy(a.date).earliest - fuzzy(b.date).earliest);

  const sources = new Map(raw.sources.filter((s) => ok("source", s.id)).map((s) => [s.id, s]));

  const stamps = [
    ...[...actors.values()].flatMap((a) => a.keyframes.map((k) => fuzzy(k.date).earliest)),
    ...links.map((l) => l.startAt.earliest),
    ...events.map((e) => e.at.earliest),
  ];
  const today = Date.now();

  return {
    networks,
    networkById: new Map(networks.map((n) => [n.id, n])),
    actors,
    links,
    designations,
    sources,
    events,
    chronicle,
    report,
    minDate: stamps.length ? Math.min(...stamps) : today,
    maxDate: Math.max(today, ...(stamps.length ? [Math.max(...stamps)] : [today])),
  };
}

/**
 * What the dataset actually rests on, counted rather than asserted. The map's coverage is
 * the coverage of its sources, and a reader deserves to see the shape of that before
 * drawing conclusions from an empty region.
 */
export interface Composition {
  byType: { type: SourceType; count: number }[];
  byPublisher: { publisher: string; count: number }[];
  total: number;
  events: number;
  eventsWithFatalities: number;
  recordedDeaths: number;
}

export function composition(store: Store): Composition {
  const types = new Map<SourceType, number>();
  const publishers = new Map<string, number>();
  for (const s of store.sources.values()) {
    types.set(s.type, (types.get(s.type) ?? 0) + 1);
    publishers.set(s.publisher, (publishers.get(s.publisher) ?? 0) + 1);
  }
  const withFatalities = store.events.filter((e) => e.fatalities !== undefined);
  return {
    byType: [...types].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
    byPublisher: [...publishers]
      .map(([publisher, count]) => ({ publisher, count }))
      .sort((a, b) => b.count - a.count || a.publisher.localeCompare(b.publisher)),
    total: store.sources.size,
    events: store.events.length,
    eventsWithFatalities: withFatalities.length,
    recordedDeaths: withFatalities.reduce((sum, e) => sum + (e.fatalities ?? 0), 0),
  };
}

// --- positions ---------------------------------------------------------------

export interface Position {
  lat: number;
  lon: number;
  keyframe: Keyframe;
  ended: boolean;
  /** Days since the position was documented. The map fades anything long stale. */
  age: number;
  /** "" for the actor's main track, otherwise the named simultaneous presence. */
  theatre: string;
}

export const STALE_DAYS = 730;

/** Every theatre this actor has keyframes for, main track first. */
export function theatresOf(actor: Actor): string[] {
  const names = [...new Set(actor.keyframes.map((k) => k.theatre ?? ""))];
  return names.sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
}

/**
 * Where an actor was on a date, within one theatre. People stay at their last documented
 * location rather than gliding between keyframes, and a hidden keyframe takes them off the
 * map entirely: both beat inventing a position the sources never gave.
 */
export function positionAt(actor: Actor, at: number, theatre = ""): Position | null {
  const frames = actor.keyframes.filter((k) => (k.theatre ?? "") === theatre);
  let found: Keyframe | undefined;
  let foundAt = 0;
  for (const k of frames) {
    const t = fuzzy(k.date).earliest;
    if (t > at) break;
    found = k;
    foundAt = t;
  }
  if (!found || found.hidden || found.lat === undefined || found.lon === undefined) return null;

  const endedAt = actor.ended ? fuzzy(actor.ended).latest : null;
  const ended = endedAt !== null && at > endedAt;

  if (actor.movement === "linear" && !ended) {
    const next = frames.find((k) => fuzzy(k.date).earliest > at);
    if (next && !next.hidden && next.lat !== undefined && next.lon !== undefined) {
      const span = fuzzy(next.date).earliest - foundAt;
      if (span > 0) {
        const t = (at - foundAt) / span;
        return {
          lat: found.lat + (next.lat - found.lat) * t,
          lon: found.lon + (next.lon - found.lon) * t,
          keyframe: t < 0.5 ? found : next,
          ended: false,
          age: 0,
          theatre,
        };
      }
    }
  }

  return {
    lat: found.lat,
    lon: found.lon,
    keyframe: found,
    ended,
    age: (at - foundAt) / 86_400_000,
    theatre,
  };
}

/** Every place the actor is on a date. One entry for a person; several for a group in several theatres. */
export function positionsAt(actor: Actor, at: number): Position[] {
  return theatresOf(actor)
    .map((t) => positionAt(actor, at, t))
    .filter((p): p is Position => p !== null);
}

/** The position links anchor to: the main track if it has one, otherwise the first theatre. */
export function primaryPosition(actor: Actor, at: number): Position | null {
  return positionAt(actor, at) ?? positionsAt(actor, at)[0] ?? null;
}

/**
 * Index of the first item dated at or after `ms`, by binary search. The slider asks for a
 * window on every frame, and a UCDP import puts six figures of events in that list, so the
 * scan this replaces would cost millions of comparisons a second.
 */
function lowerBound<T extends { at: FuzzyDate }>(sorted: readonly T[], ms: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.at.earliest < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The slice of a date-sorted list falling within [from, to]. Allocates nothing per frame. */
export function window<T extends { at: FuzzyDate }>(
  sorted: readonly T[],
  from: number,
  to: number,
): readonly T[] {
  if (to < from) return [];
  const start = lowerBound(sorted, from);
  const end = lowerBound(sorted, to + 1);
  return end > start ? sorted.slice(start, end) : [];
}

// --- network -----------------------------------------------------------------

export function activeLinks(
  links: Link[],
  at: number,
  floor: Evidence,
  includeEnded: boolean,
): Link[] {
  const max = EVIDENCE_ORDER[floor];
  return links.filter(
    (l) =>
      EVIDENCE_ORDER[l.evidence] <= max &&
      l.startAt.earliest <= at &&
      (includeEnded || at <= l.effectiveEnd),
  );
}

/** Everything within `hops` links of an actor, treating links as undirected. */
export function neighbourhood(root: string, links: Link[], hops = 2): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const l of links) {
    (adjacency.get(l.from) ?? adjacency.set(l.from, []).get(l.from)!).push(l.to);
    (adjacency.get(l.to) ?? adjacency.set(l.to, []).get(l.to)!).push(l.from);
  }
  const seen = new Set([root]);
  let frontier = [root];
  for (let depth = 0; depth < hops && frontier.length; depth++) {
    const next: string[] = [];
    for (const node of frontier) {
      for (const n of adjacency.get(node) ?? []) if (!seen.has(n)) { seen.add(n); next.push(n); }
    }
    frontier = next;
  }
  return seen;
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f'’`]/g, "").toLowerCase().trim();

export function allNames(a: Actor): string[] {
  return [...new Set([a.name, ...(a.aliases ?? []), ...(a.names ?? []).map((n) => n.name)])];
}

export function findActor(actors: Iterable<Actor>, query: string): Actor | null {
  const q = fold(query);
  if (!q) return null;
  const list = [...actors];
  return (
    list.find((a) => allNames(a).some((n) => fold(n) === q)) ??
    list.find((a) => allNames(a).some((n) => fold(n).includes(q))) ??
    null
  );
}

/** The name an organization used on a date: JTJ, then AQI, then ISI, then ISIS. */
export function nameOn(a: Actor, at: number): string {
  let name = a.name;
  for (const n of [...(a.names ?? [])].sort((x, y) => fuzzy(x.from).earliest - fuzzy(y.from).earliest)) {
    if (fuzzy(n.from).earliest <= at) name = n.name;
  }
  return name;
}

export function designationsFor(store: Store, actorId: string): Designation[] {
  return store.designations.filter((d) => d.actor === actorId);
}

export function inForce(d: Designation, at: number): boolean {
  const made = fuzzy(d.date);
  const revoked = d.revoked ? fuzzy(d.revoked) : null;
  return made.earliest <= at && (!revoked || at < revoked.earliest);
}
