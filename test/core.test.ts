import { describe, expect, it } from "vitest";
import { formatFuzzy, fuzzy, parseFuzzyDate } from "../src/core/fuzzydate";
import {
  activeLinks,
  buildStore,
  findActor,
  nameOn,
  neighbourhood,
  positionAt,
  positionsAt,
  primaryPosition,
  theatresOf,
  type Link,
} from "../src/core/store";
import type { Actor, Relationship } from "../src/core/types";

const at = (iso: string) => fuzzy(iso).earliest;

describe("fuzzy dates", () => {
  it("keeps the precision the source had", () => {
    expect(parseFuzzyDate("2006")?.precision).toBe("year");
    expect(parseFuzzyDate("2006-02")?.precision).toBe("month");
    expect(parseFuzzyDate("2006-02-14")?.precision).toBe("day");
  });

  it("places a year at 1 January but ends it on 31 December", () => {
    const d = fuzzy("2006");
    expect(new Date(d.earliest).toISOString().slice(0, 10)).toBe("2006-01-01");
    expect(new Date(d.latest).toISOString().slice(0, 10)).toBe("2006-12-31");
  });

  it("ends a month on its real last day, leap years included", () => {
    expect(new Date(fuzzy("2016-02").latest).toISOString().slice(0, 10)).toBe("2016-02-29");
    expect(new Date(fuzzy("2017-02").latest).toISOString().slice(0, 10)).toBe("2017-02-28");
  });

  it("rejects dates that do not exist, and junk", () => {
    for (const bad of ["2017-02-29", "2006-13", "2006-00-10", "", "yesterday", "06-02-14", "2006/02/14"]) {
      expect(parseFuzzyDate(bad)).toBeNull();
    }
  });

  it("displays only what is known", () => {
    expect(formatFuzzy(fuzzy("2006"))).toBe("2006");
    expect(formatFuzzy(fuzzy("2008-11"))).toBe("November 2008");
    expect(formatFuzzy(fuzzy("2011-05-02"))).toBe("2 May 2011");
  });
});

const actor = (over: Partial<Actor> = {}): Actor => ({
  id: "a",
  kind: "person",
  name: "A",
  network: "n",
  summary: "",
  keyframes: [],
  ...over,
});

describe("positions", () => {
  const wanderer = actor({
    keyframes: [
      { date: "1991", lat: 15.5, lon: 32.6, place: "Khartoum" },
      { date: "1996-05", lat: 34.4, lon: 70.5, place: "Jalalabad" },
      { date: "2002", hidden: true },
      { date: "2011-05-02", lat: 34.17, lon: 73.22, place: "Abbottabad" },
    ],
    ended: "2011-05-02",
  });

  it("is nowhere before the first keyframe", () => {
    expect(positionAt(wanderer, at("1990"))).toBeNull();
  });

  it("stays put instead of gliding between keyframes", () => {
    const p = positionAt(wanderer, at("1994"));
    expect(p?.keyframe.place).toBe("Khartoum");
    expect(p?.lat).toBe(15.5);
  });

  it("leaves the map where the sources lose track", () => {
    expect(positionAt(wanderer, at("2005"))).toBeNull();
    expect(positionAt(wanderer, at("2010-12-31"))).toBeNull();
  });

  it("reports age so the map can fade a stale position", () => {
    expect(positionAt(wanderer, at("2001"))!.age).toBeCloseTo(1706, 0);
  });

  it("marks an actor ended only after the date they ended", () => {
    expect(positionAt(wanderer, at("2011-05-02"))!.ended).toBe(false);
    expect(positionAt(wanderer, at("2012"))!.ended).toBe(true);
  });

  it("interpolates only when movement is linear", () => {
    const marching = actor({
      movement: "linear",
      keyframes: [
        { date: "2000-01-01", lat: 0, lon: 0, place: "start" },
        { date: "2000-01-11", lat: 10, lon: 20, place: "end" },
      ],
    });
    const p = positionAt(marching, at("2000-01-06"));
    expect(p?.lat).toBeCloseTo(5, 5);
    expect(p?.lon).toBeCloseTo(10, 5);
    // halfway, the nearer keyframe is the one it reports
    expect(p?.keyframe.place).toBe("end");
    expect(positionAt(marching, at("2000-01-03"))?.keyframe.place).toBe("start");
  });
});

describe("theatres", () => {
  const group = actor({
    kind: "organization",
    keyframes: [
      { date: "2021", lat: 12.6, lon: -8, place: "Mali" },
      { date: "2025-06-06", hidden: true },
      { theatre: "Sudan", date: "2023-05-25", lat: 15.5, lon: 32.6, place: "Sudan" },
      { theatre: "CAR", date: "2023-01-26", lat: 4.4, lon: 18.6, place: "CAR" },
    ],
  });

  it("lists the main track first", () => {
    expect(theatresOf(group)).toEqual(["", "CAR", "Sudan"]);
  });

  it("holds several places at once", () => {
    const places = positionsAt(group, at("2024")).map((p) => p.keyframe.place);
    expect(places.sort()).toEqual(["CAR", "Mali", "Sudan"]);
  });

  it("drops only the theatre that ended", () => {
    const places = positionsAt(group, at("2025-07")).map((p) => p.keyframe.place);
    expect(places.sort()).toEqual(["CAR", "Sudan"]);
  });

  it("anchors links to one position, not one per theatre", () => {
    expect(primaryPosition(group, at("2024"))?.keyframe.place).toBe("Mali");
    // once the main track goes quiet, the first remaining theatre takes over
    expect(primaryPosition(group, at("2025-07"))?.keyframe.place).toBe("CAR");
  });
});

const link = (over: Partial<Link> = {}): Link => ({
  id: "l",
  from: "a",
  to: "b",
  type: "member_of",
  start: "2000",
  evidence: "official",
  claim: "",
  sources: [],
  startAt: fuzzy(over.start ?? "2000"),
  effectiveEnd: Number.POSITIVE_INFINITY,
  ...over,
});

describe("active links", () => {
  const links = [
    link({ id: "court", evidence: "adjudicated" }),
    link({ id: "press", evidence: "reported" }),
    link({ id: "over", evidence: "official", effectiveEnd: at("2005") }),
  ];

  it("honours the evidence floor", () => {
    expect(activeLinks(links, at("2010"), "adjudicated", false).map((l) => l.id)).toEqual(["court"]);
    expect(activeLinks(links, at("2010"), "reported", false).map((l) => l.id)).toEqual(["court", "press"]);
  });

  it("hides a link that has ended unless history is asked for", () => {
    expect(activeLinks(links, at("2010"), "reported", false).map((l) => l.id)).not.toContain("over");
    expect(activeLinks(links, at("2010"), "reported", true).map((l) => l.id)).toContain("over");
  });

  it("does not show a link before it starts, even in history mode", () => {
    expect(activeLinks(links, at("1999"), "reported", true)).toHaveLength(0);
  });
});

describe("neighbourhood", () => {
  const web = [
    link({ id: "1", from: "a", to: "b" }),
    link({ id: "2", from: "b", to: "c" }),
    link({ id: "3", from: "c", to: "d" }),
  ];

  it("reaches two hops and stops", () => {
    expect([...neighbourhood("a", web, 2)].sort()).toEqual(["a", "b", "c"]);
  });

  it("treats links as undirected", () => {
    expect([...neighbourhood("d", web, 1)].sort()).toEqual(["c", "d"]);
  });
});

describe("search", () => {
  const people = [
    actor({ id: "awlaki", name: "Anwar al-Awlaki", aliases: ["Anwar al-Aulaqi"] }),
    actor({
      id: "isis",
      name: "Islamic State",
      names: [
        { from: "2004-12", name: "al-Qaida in Iraq" },
        { from: "2006-10", name: "Islamic State of Iraq" },
      ],
    }),
  ];

  it("matches an alternative spelling", () => {
    expect(findActor(people, "Aulaqi")?.id).toBe("awlaki");
  });

  it("ignores accents and apostrophes", () => {
    expect(findActor(people, "al-Qaida in Iraq")?.id).toBe("isis");
    expect(findActor(people, "al-Qa'ida in Iraq")?.id).toBe("isis");
  });

  it("finds a name the group used only in the past", () => {
    expect(findActor(people, "Islamic State of Iraq")?.id).toBe("isis");
  });

  it("returns the name in use on a date", () => {
    const isis = people[1]!;
    expect(nameOn(isis, at("2005"))).toBe("al-Qaida in Iraq");
    expect(nameOn(isis, at("2008"))).toBe("Islamic State of Iraq");
    expect(nameOn(isis, at("1999"))).toBe("Islamic State");
  });
});

describe("store", () => {
  it("closes a link when one of its actors ends, even with no end date", () => {
    const store = buildStore({
      actors: {
        networks: [{ id: "n", name: "N", color: "#112233" }],
        actors: [
          actor({ id: "a", network: "n", ended: "2011-05-02", endedSource: { id: "s" }, keyframes: [] }),
          actor({ id: "b", network: "n" }),
        ],
      },
      relationships: [
        {
          id: "l",
          from: "a",
          to: "b",
          type: "member_of",
          start: "2000",
          evidence: "official",
          claim: "c",
          sources: [{ id: "s" }],
        } as Relationship,
      ],
      designations: [],
      sources: [
        { id: "s", title: "T", publisher: "P", type: "government", url: "https://example.gov/x" },
      ],
      events: [],
      chronicles: [],
    });
    expect(store.report.errors).toBe(0);
    const [edge] = store.links;
    expect(edge!.effectiveEnd).toBe(fuzzy("2011-05-02").latest);
    expect(activeLinks(store.links, at("2012"), "reported", false)).toHaveLength(0);
  });
});
