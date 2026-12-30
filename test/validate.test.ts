import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRaw } from "../src/core/load";
import { buildStore } from "../src/core/store";
import { validate, type RawData } from "../src/core/validate";
import type { Evidence, Source, SourceType } from "../src/core/types";

const source = (id: string, type: SourceType, publisher = "P"): Source => ({
  id,
  title: `T ${id}`,
  publisher,
  type,
  url: `https://example.org/${id}`,
});

/** A dataset with one actor and one link, so each test can vary just the sourcing. */
function withLink(evidence: Evidence, sources: Source[], refs = sources.map((s) => ({ id: s.id }))): RawData {
  return {
    actors: {
      networks: [{ id: "n", name: "N", color: "#112233" }],
      actors: [
        { id: "a", kind: "person", name: "A", network: "n", summary: "", sources: refs, keyframes: [] },
        { id: "b", kind: "organization", name: "B", network: "n", summary: "", sources: refs, keyframes: [] },
      ],
    },
    relationships: [
      { id: "l", from: "a", to: "b", type: "member_of", start: "2000", evidence, claim: "c", sources: refs },
    ],
    designations: [],
    sources,
    events: [],
    chronicles: [],
  };
}

const errorsOf = (raw: RawData) =>
  validate(raw)
    .issues.filter((i) => i.severity === "error")
    .map((i) => i.message);

describe("the evidence rule", () => {
  it("accepts a court claim backed by a judgment", () => {
    expect(errorsOf(withLink("adjudicated", [source("j", "judgment")]))).toEqual([]);
  });

  it("rejects a court claim backed only by one newspaper", () => {
    expect(errorsOf(withLink("adjudicated", [source("p", "press")])).join(" ")).toContain("needs a judgment source");
  });

  it("accepts a court claim backed by two independent outlets", () => {
    const two = [source("p1", "press", "Reuters"), source("p2", "press", "AP")];
    expect(errorsOf(withLink("adjudicated", two))).toEqual([]);
  });

  it("rejects two reports from the same publisher", () => {
    const same = [source("p1", "press", "Reuters"), source("p2", "press", "Reuters")];
    expect(errorsOf(withLink("adjudicated", same))).not.toEqual([]);
  });

  it("accepts an official claim backed by a designation", () => {
    expect(errorsOf(withLink("official", [source("d", "designation")]))).toEqual([]);
  });

  it("will not let press reporting stand in for a dataset attribution", () => {
    const two = [source("p1", "press", "Reuters"), source("p2", "press", "AP")];
    expect(errorsOf(withLink("dataset", two)).join(" ")).toContain("needs a dataset source");
  });

  it("rejects a claim with no sources at all", () => {
    expect(errorsOf(withLink("official", [source("x", "government")], [])).join(" ")).toContain("No sources");
  });

  it("rejects a reference to a source that does not exist", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.relationships[0]!.sources = [{ id: "ghost" }];
    expect(errorsOf(raw).join(" ")).toContain('unknown source "ghost"');
  });
});

describe("the living-person rule", () => {
  const living = (evidence: Evidence) => {
    const raw = withLink(evidence, [
      source("p1", "press", "Reuters"),
      source("p2", "press", "AP"),
      source("j", "judgment"),
    ]);
    raw.actors.actors[0]!.livingUnconvicted = true;
    raw.relationships[0]!.sources = evidence === "reported" ? [{ id: "p1" }, { id: "p2" }] : [{ id: "j" }];
    return errorsOf(raw).join(" ");
  };

  it("bars a press-reported claim about a living person who has never been convicted", () => {
    expect(living("reported")).toContain("living and never convicted");
  });

  it("allows a court-established claim about the same person", () => {
    expect(living("adjudicated")).toBe("");
  });
});

describe("structural checks", () => {
  it("catches coordinates that look like they were entered the wrong way round", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.actors.actors[0]!.keyframes = [
      { date: "2000", lat: 120, lon: 45, place: "nowhere", source: { id: "g" } },
    ];
    expect(errorsOf(raw).join(" ")).toContain("out of range");
  });

  it("rejects a keyframe dated after the actor ended", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.actors.actors[0]!.ended = "2001";
    raw.actors.actors[0]!.endedSource = { id: "g" };
    raw.actors.actors[0]!.keyframes = [
      { date: "2005", lat: 1, lon: 1, place: "somewhere", source: { id: "g" } },
    ];
    expect(errorsOf(raw).join(" ")).toContain("after the actor ended");
  });

  it("rejects an unsourced keyframe", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.actors.actors[0]!.keyframes = [{ date: "2000", lat: 1, lon: 1, place: "somewhere" }];
    expect(errorsOf(raw).join(" ")).toContain("no source");
  });

  it("rejects a relationship type outside the controlled vocabulary", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.relationships[0]!.type = "was_friends_with";
    expect(errorsOf(raw).join(" ")).toContain("Unknown type");
  });

  it("rejects an actor linked to itself", () => {
    const raw = withLink("official", [source("g", "government")]);
    raw.relationships[0]!.to = "a";
    expect(errorsOf(raw).join(" ")).toContain("cannot link to itself");
  });
});

describe("the shipped dataset", () => {
  const dir = join(process.cwd(), "src/data");
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  const chronicleDir = join(dir, "chronicle");

  const store = buildStore(
    buildRaw({
      actors: read("actors.json"),
      relationships: read("relationships.json"),
      designations: read("designations.json"),
      sources: read("sources.json"),
      events: read("events.geojson"),
      chronicles: readdirSync(chronicleDir)
        .filter((f) => f.endsWith(".json"))
        .map((name) => ({ name, text: readFileSync(join(chronicleDir, name), "utf8") })),
    }),
  );

  it("has no validation errors", () => {
    const messages = store.report.issues.filter((i) => i.severity === "error").map((i) => `${i.id}: ${i.message}`);
    expect(messages).toEqual([]);
  });

  it("loads every actor, link and event", () => {
    expect(store.actors.size).toBeGreaterThan(20);
    expect(store.links.length).toBeGreaterThan(15);
    expect(store.events.length).toBeGreaterThan(20);
  });

  it("gives every event a source that resolves", () => {
    for (const e of store.events) {
      expect(e.sources.length, e.id).toBeGreaterThan(0);
      for (const ref of e.sources) expect(store.sources.has(ref.id), `${e.id} -> ${ref.id}`).toBe(true);
    }
  });

  it("plots events outside Europe and North America", () => {
    const elsewhere = store.events.filter((e) => e.lon > 20 && e.lat < 40);
    expect(elsewhere.length).toBeGreaterThan(5);
  });
});
