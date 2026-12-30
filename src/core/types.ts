/** How a fact was established. Lower is stronger, so a filter is `evidence <= floor`. */
export type Evidence = "adjudicated" | "official" | "dataset" | "reported";

export const EVIDENCE_ORDER: Record<Evidence, number> = {
  adjudicated: 1,
  official: 2,
  dataset: 3,
  reported: 4,
};

export const EVIDENCE_LABEL: Record<Evidence, string> = {
  adjudicated: "Established in court",
  official: "Official",
  dataset: "Dataset attribution",
  reported: "Press-reported",
};

export type SourceType =
  | "judgment"
  | "prosecution"
  | "designation"
  | "government"
  | "inquiry"
  | "dataset"
  | "press"
  | "analysis";

export type LocationPrecision = "exact" | "city" | "admin1" | "country";

export const PRECISION_LABEL: Record<LocationPrecision, string> = {
  exact: "exact location",
  city: "city-level",
  admin1: "province-level",
  country: "country only, pinned to the capital",
};

export type Confidence = "high" | "medium" | "low";
export type ActorKind = "person" | "organization";
export type Movement = "step" | "linear";
export type EventType = "attack" | "plot" | "counterTerrorism" | "judicial";

export const EVENT_LABEL: Record<EventType, string> = {
  attack: "Attack",
  plot: "Plot, failed or thwarted",
  counterTerrorism: "Counterterrorism action",
  judicial: "Judicial action",
};

export interface Source {
  id: string;
  title: string;
  publisher: string;
  date?: string;
  type: SourceType;
  url?: string;
  mirror?: string;
  citation?: string;
}

export interface SourceRef {
  id: string;
  locator?: string;
}

export interface Network {
  id: string;
  name: string;
  color: string;
}

export interface Keyframe {
  date: string;
  /**
   * Which simultaneous presence this position belongs to. Organisations are in several
   * places at once — Wagner in Mali, the Central African Republic and Sudan — and one
   * point per actor would assert a single base the sources never claim. Keyframes sharing
   * a theatre form one track; omitting it means the actor's main track.
   */
  theatre?: string;
  lat?: number;
  lon?: number;
  place?: string;
  precision?: LocationPrecision;
  /** The sources lose track of them here, so they leave the map rather than being guessed at. */
  hidden?: boolean;
  note?: string;
  source?: SourceRef;
  confidence?: Confidence;
}

export interface ActorName {
  from: string;
  name: string;
  source?: SourceRef;
}

export interface Actor {
  id: string;
  /**
   * Living and never convicted. Such an actor may only carry adjudicated or official
   * claims: a press-reported allegation about a named living person is a liability,
   * not a sourcing question, and the validator rejects it.
   */
  livingUnconvicted?: boolean;
  kind: ActorKind;
  name: string;
  network: string;
  aliases?: string[];
  wikidata?: string;
  summary: string;
  sources?: SourceRef[];
  ended?: string;
  endedSource?: SourceRef;
  names?: ActorName[];
  movement?: Movement;
  keyframes: Keyframe[];
}

export interface Relationship {
  id: string;
  from: string;
  to: string;
  type: string;
  start: string;
  end?: string;
  evidence: Evidence;
  claim: string;
  sources: SourceRef[];
}

export const RELATIONSHIP_TYPES: Record<string, string> = {
  leader_of: "leader of",
  member_of: "member of",
  officer_of: "officer of",
  affiliate_of: "affiliate of",
  trained_with: "trained with",
  conducted_surveillance_for: "conducted surveillance for",
  directed: "directed",
  communicated_with: "communicated with",
  supported_by: "supported by",
  hosted: "gave safe haven to",
  succeeded_by: "succeeded by",
};

export interface Designation {
  actor: string;
  authority: string;
  regime: string;
  date: string;
  revoked?: string;
  note?: string;
  sources: SourceRef[];
}

export interface EventRecord {
  id: string;
  title: string;
  type: EventType;
  date: string;
  endDate?: string;
  place: string;
  precision?: LocationPrecision;
  perpetrators?: string[];
  targets?: string[];
  people?: string[];
  fatalities?: number;
  evidence: Evidence;
  summary: string;
  sources: SourceRef[];
  milestone?: boolean;
  lon: number;
  lat: number;
}

export interface ChronicleEntry {
  date: string;
  label: string;
  text: string;
  links: { text: string; url: string }[];
  sourceId: string;
}

export interface ActorsFile {
  networks: Network[];
  actors: Actor[];
}

export interface ChronicleFile {
  source: string;
  importedFrom: string;
  entries: Omit<ChronicleEntry, "sourceId">[];
}
