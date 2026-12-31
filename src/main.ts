import { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";

import { store, tour } from "./data";
import { DAY, formatDay, fuzzy, toDayIso } from "./core/fuzzydate";
import {
  activeLinks,
  composition,
  window as dateWindow,
  findActor,
  nameOn,
  neighbourhood,
  positionAt,
  positionsAt,
  primaryPosition,
  STALE_DAYS,
  type Link,
  type TimedEvent,
} from "./core/store";
import { EVIDENCE_ORDER, type Evidence } from "./core/types";
import {
  createMap,
  inkFor,
  setEvents,
  setLinks,
  setTrack,
  styleFor,
  type Basemap,
  type EventShape,
  type LinkShape,
} from "./map";
import { actorPanel, chroniclePanel, compositionPanel, eventList, eventPanel, esc } from "./panel";
import { Timeline } from "./timeline";
import { reportToText } from "./core/validate";

type Selection = { kind: "actor" | "event"; id: string } | null;

interface State {
  at: number;
  floor: Evidence;
  windowDays: number;
  includeEnded: boolean;
  basemap: Basemap;
  showNotes: boolean;
  selection: Selection;
  /** Index into the tour's stops, or null when not on the tour. */
  stop: number | null;
}

const REGIONS: Record<string, [number, number, number, number]> = {
  region: [-20, -12, 78, 46],
  "middle-east": [25, 12, 63, 42],
  africa: [-18, -12, 52, 37],
  "south-asia": [60, 5, 90, 38],
  europe: [-10, 35, 32, 60],
  americas: [-125, 10, -60, 50],
};

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;

const state: State = {
  at: Date.UTC(2009, 11, 25),
  floor: "reported",
  windowDays: 365,
  includeEnded: false,
  basemap: "detail",
  showNotes: true,
  selection: null,
  stop: null,
};

// --- URL state ---------------------------------------------------------------

function readHash(): void {
  const p = new URLSearchParams(location.hash.slice(1));
  const date = p.get("d");
  if (date) {
    const parsed = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isNaN(parsed)) state.at = parsed;
  }
  const floor = p.get("e") as Evidence | null;
  if (floor && floor in EVIDENCE_ORDER) state.floor = floor;
  const win = p.get("w");
  if (win !== null && !Number.isNaN(Number(win))) state.windowDays = Number(win);
  state.includeEnded = p.get("h") === "1";
  const ground = p.get("b");
  if (ground === "plate" || ground === "detail") state.basemap = ground;
  state.showNotes = p.get("n") !== "0";
  const stop = p.get("t");
  if (stop !== null && Number.isInteger(Number(stop))) {
    state.stop = Math.min(tour.stops.length - 1, Math.max(0, Number(stop)));
  }
  const sel = p.get("s");
  if (sel) {
    const [kind, id] = sel.split(":");
    if ((kind === "actor" || kind === "event") && id) state.selection = { kind, id };
  }
}

function writeHash(): void {
  const p = new URLSearchParams({
    d: toDayIso(state.at),
    e: state.floor,
    w: String(state.windowDays),
    h: state.includeEnded ? "1" : "0",
    n: state.showNotes ? "1" : "0",
    b: state.basemap,
  });
  if (state.selection) p.set("s", `${state.selection.kind}:${state.selection.id}`);
  if (state.stop !== null) p.set("t", String(state.stop));
  history.replaceState(null, "", `#${p.toString()}`);
}

// --- markers -----------------------------------------------------------------

const markers = new Map<string, { marker: Marker; el: HTMLButtonElement }>();

function makeMarker(key: string, actorId: string, map: MapLibreMap): { marker: Marker; el: HTMLButtonElement } {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "actor";
  el.innerHTML = `<span class="glyph"></span><span class="name"></span>`;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    select({ kind: "actor", id: actorId });
  });
  const marker = new Marker({ element: el, anchor: "left" }).setLngLat([0, 0]).addTo(map);
  const entry = { marker, el };
  markers.set(key, entry);
  return entry;
}

// --- render ------------------------------------------------------------------

let map: MapLibreMap;
let timeline: Timeline;

function render(): void {
  const { at } = state;
  const links = activeLinks(store.links, at, state.floor, state.includeEnded);
  const selectedActor = state.selection?.kind === "actor" ? state.selection.id : null;
  const focus = selectedActor && store.actors.has(selectedActor)
    ? neighbourhood(selectedActor, links)
    : null;

  // Actors and their labels, as DOM markers so the type is real type. An organisation in
  // several theatres at once gets a marker in each.
  const placed = new Map<string, [number, number]>();
  const seen = new Set<string>();
  for (const actor of store.actors.values()) {
    for (const pos of positionsAt(actor, at)) {
      if (pos.ended && !state.includeEnded) continue;
      const key = pos.theatre ? `${actor.id}@${pos.theatre}` : actor.id;
      seen.add(key);

      const entry = markers.get(key) ?? makeMarker(key, actor.id, map);
      entry.marker.setLngLat([pos.lon, pos.lat]);
      const stale = !pos.ended && pos.age > STALE_DAYS;
      const name = nameOn(actor, at);
      entry.el.className = [
        "actor",
        actor.kind,
        pos.ended ? "is-ended" : "",
        stale ? "is-stale" : "",
        focus && !focus.has(actor.id) ? "is-dim" : "",
        actor.id === selectedActor ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      entry.el.style.setProperty("--ink", inkFor(actor.network));
      entry.el.querySelector(".name")!.textContent = pos.ended
        ? `${name} (${actor.kind === "person" ? "d." : "ended"} ${fuzzy(actor.ended!).iso.slice(0, 4)})`
        : stale
          ? `${name} (as of ${fuzzy(pos.keyframe.date).iso.slice(0, 4)})`
          : name;
      entry.el.title = pos.theatre ? `${name} — ${pos.theatre}` : (pos.keyframe.place ?? name);
    }
    // Links anchor to one position per actor, so a multi-theatre group does not sprout
    // a copy of every edge it has.
    const primary = primaryPosition(actor, at);
    if (primary && (!primary.ended || state.includeEnded)) placed.set(actor.id, [primary.lon, primary.lat]);
  }
  for (const [key, entry] of markers) {
    if (!seen.has(key)) {
      entry.marker.remove();
      markers.delete(key);
    }
  }

  // Links, drawn only where both ends have a documented position.
  const shapes: LinkShape[] = [];
  for (const l of links) {
    const from = placed.get(l.from);
    const to = placed.get(l.to);
    if (!from || !to) continue;
    if (Math.abs(from[0] - to[0]) < 0.01 && Math.abs(from[1] - to[1]) < 0.01) continue;
    shapes.push({
      id: l.id,
      evidence: l.evidence,
      from,
      to,
      past: at > l.effectiveEnd,
      dim: Boolean(focus && !(focus.has(l.from) && focus.has(l.to))),
    });
  }
  setLinks(map, shapes);

  // Events inside the lookback window.
  const from = state.windowDays > 0 ? at - state.windowDays * DAY : store.minDate;
  const floor = EVIDENCE_ORDER[state.floor];
  const visibleEvents = dateWindow(store.events, from, at).filter(
    (e) => EVIDENCE_ORDER[e.evidence] <= floor,
  );
  const selectedEvent = state.selection?.kind === "event" ? state.selection.id : null;
  setEvents(
    map,
    visibleEvents.map<EventShape>((e) => ({
      id: e.id,
      type: e.type,
      lon: e.lon,
      lat: e.lat,
      fatalities: e.fatalities,
      selected: e.id === selectedEvent,
      dim: Boolean(
        focus && ![...(e.perpetrators ?? []), ...(e.targets ?? []), ...(e.people ?? [])].some((id) => focus.has(id)),
      ),
    })),
  );

  // The selected actor's documented track, broken wherever the record goes quiet.
  if (selectedActor && store.actors.has(selectedActor)) {
    const actor = store.actors.get(selectedActor)!;
    const runs: [number, number][][] = [];
    const stops: { lon: number; lat: number; future: boolean }[] = [];
    let run: [number, number][] = [];
    for (const k of actor.keyframes) {
      if (k.hidden || k.lat === undefined || k.lon === undefined) {
        if (run.length > 1) runs.push(run);
        run = [];
        continue;
      }
      run.push([k.lon, k.lat]);
      stops.push({ lon: k.lon, lat: k.lat, future: fuzzy(k.date).earliest > at });
    }
    if (run.length > 1) runs.push(run);
    setTrack(map, { ink: inkFor(actor.network), runs, stops });
  } else {
    setTrack(map, null);
  }

  renderPanel(links, visibleEvents);
  renderReadout(links.length, placed.size, visibleEvents.length);
  timeline.update(at, state.windowDays);
  renderTour();
  writeHash();
}

function renderReadout(linkCount: number, actorCount: number, eventCount: number): void {
  $("#date").textContent = formatDay(state.at);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  $("#counts").textContent = [
    plural(actorCount, "person or group", "people and groups"),
    plural(linkCount, "link", "links"),
    plural(eventCount, "event", "events"),
  ].join(" · ");
}

function renderPanel(links: Link[], visibleEvents: TimedEvent[]): void {
  const detail = $("#detail");
  const sel = state.selection;

  if (sel?.kind === "actor" && store.actors.has(sel.id)) {
    detail.innerHTML = actorPanel(store, store.actors.get(sel.id)!, state.at, links);
    detail.hidden = false;
  } else if (sel?.kind === "event") {
    const e = store.events.find((x) => x.id === sel.id);
    detail.innerHTML = e ? eventPanel(store, e, state.at) : "";
    detail.hidden = !e;
  } else {
    detail.innerHTML = "";
    detail.hidden = true;
  }
  $("#clear").hidden = detail.hidden;

  // The list is for reading, so it is capped; the map still draws them all.
  $("#events").innerHTML = eventList(store, [...visibleEvents].reverse().slice(0, 60), state.at, visibleEvents.length);

  const notesSection = $("#notes-section");
  notesSection.hidden = !state.showNotes;
  if (state.showNotes) {
    const from = state.windowDays > 0 ? state.at - state.windowDays * DAY : store.minDate;
    const inWindow = dateWindow(store.chronicle, from, state.at);
    $("#notes").innerHTML = chroniclePanel(store, inWindow.slice(-20).reverse(), inWindow.length);
  }
}

function select(selection: Selection): void {
  state.selection = selection;
  render();
  if (window.matchMedia("(max-width: 900px)").matches && selection) {
    $("#panel").scrollTop = 0;
    document.body.classList.add("panel-open");
  }
}

// --- guided tour -------------------------------------------------------------

function goToStop(index: number): void {
  const stop = tour.stops[index];
  if (!stop) return;
  stopPlayback();
  state.stop = index;
  state.at = Math.min(store.maxDate, Math.max(store.minDate, fuzzy(stop.date).earliest));

  if (stop.select) {
    const [kind, id] = stop.select.split(":");
    state.selection = (kind === "actor" || kind === "event") && id ? { kind, id } : null;
  } else {
    state.selection = null;
  }

  const box = stop.view ? REGIONS[stop.view] : undefined;
  if (box) map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 48, duration: 650 });
  render();
}

function leaveTour(): void {
  state.stop = null;
  render();
}

function renderTour(): void {
  const strip = $("#tour");
  const index = state.stop;
  document.body.classList.toggle("tour-on", index !== null);
  if (index === null) {
    strip.hidden = true;
    return;
  }
  const stop = tour.stops[index];
  if (!stop) {
    strip.hidden = true;
    return;
  }
  strip.hidden = false;
  $("#tour-say").textContent = stop.say;
  $("#tour-count").textContent = `${index + 1} of ${tour.stops.length}`;
  $<HTMLButtonElement>("#tour-back").disabled = index === 0;
  $<HTMLButtonElement>("#tour-next").textContent = index === tour.stops.length - 1 ? "Finish" : "Next";
}

// --- playback ----------------------------------------------------------------

let playing = false;
let raf = 0;
let lastFrame = 0;
let perSecond = 365 * DAY;

function tick(now: number): void {
  if (!playing) return;
  const delta = lastFrame ? (now - lastFrame) / 1000 : 0;
  lastFrame = now;
  const next = state.at + delta * perSecond;
  if (next >= store.maxDate) {
    state.at = store.maxDate;
    stopPlayback();
    render();
    return;
  }
  state.at = next;
  render();
  raf = requestAnimationFrame(tick);
}

function play(): void {
  if (state.at >= store.maxDate) state.at = store.minDate;
  playing = true;
  lastFrame = 0;
  $("#play").textContent = "Pause";
  $("#play").setAttribute("aria-pressed", "true");
  raf = requestAnimationFrame(tick);
}

function stopPlayback(): void {
  playing = false;
  cancelAnimationFrame(raf);
  $("#play").textContent = "Play";
  $("#play").setAttribute("aria-pressed", "false");
}

/**
 * Swap the ground under the data. setStyle throws away every source and layer, so the
 * new style carries empty copies of ours and render() refills them once it is in place.
 * The layer click handlers live on the map, not the style, and survive untouched.
 */
async function setBasemap(which: Basemap): Promise<void> {
  state.basemap = which;
  const next = await styleFor(which);
  map.setStyle(next);
  map.once("styledata", () => render());
}

// --- boot --------------------------------------------------------------------

function boot(): void {
  readHash();
  state.at = Math.min(store.maxDate, Math.max(store.minDate, state.at));

  map = createMap($("#map"));
  timeline = new Timeline($("#ribbon"), store.minDate, store.maxDate, (at) => {
    stopPlayback();
    state.stop = null;
    state.at = at;
    render();
  });
  timeline.setData(store.events, store.chronicle);

  map.on("click", "events", (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") select({ kind: "event", id });
  });
  map.on("mouseenter", "events", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "events", () => (map.getCanvas().style.cursor = ""));
  map.on("click", (e) => {
    if (!map.queryRenderedFeatures(e.point, { layers: ["events"] }).length) select(null);
  });

  // Jump buttons for the milestones, in date order.
  $("#milestones").innerHTML = store.events
    .filter((e) => e.milestone)
    .map(
      (e) =>
        `<button class="chip" data-at="${e.at.earliest}" title="${esc(e.summary)}">${new Date(
          e.at.earliest,
        ).getUTCFullYear()} ${esc(e.title.replace(/,.*$/, ""))}</button>`,
    )
    .join("");

  document.body.addEventListener("click", (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-select],[data-at]");
    if (!target) return;
    if (target.dataset.at) {
      stopPlayback();
      state.stop = null;
      state.at = Number(target.dataset.at);
      render();
      return;
    }
    const [kind, id] = target.dataset.select!.split(":");
    if ((kind === "actor" || kind === "event") && id) select({ kind, id });
  });

  $("#tour-start").addEventListener("click", () => goToStop(0));
  $("#tour-back").addEventListener("click", () => state.stop !== null && goToStop(state.stop - 1));
  $("#tour-next").addEventListener("click", () => {
    if (state.stop === null) return;
    if (state.stop === tour.stops.length - 1) leaveTour();
    else goToStop(state.stop + 1);
  });
  $("#tour-exit").addEventListener("click", leaveTour);

  $("#clear").addEventListener("click", () => {
    document.body.classList.remove("panel-open");
    select(null);
  });
  $("#play").addEventListener("click", () => (playing ? stopPlayback() : play()));
  $<HTMLSelectElement>("#speed").addEventListener("change", (e) => {
    perSecond = Number((e.target as HTMLSelectElement).value) * DAY;
  });
  $<HTMLSelectElement>("#evidence").addEventListener("change", (e) => {
    state.floor = (e.target as HTMLSelectElement).value as Evidence;
    render();
  });
  $<HTMLSelectElement>("#window").addEventListener("change", (e) => {
    state.windowDays = Number((e.target as HTMLSelectElement).value);
    render();
  });
  $<HTMLInputElement>("#ended").addEventListener("change", (e) => {
    state.includeEnded = (e.target as HTMLInputElement).checked;
    render();
  });
  $<HTMLInputElement>("#show-notes").addEventListener("change", (e) => {
    state.showNotes = (e.target as HTMLInputElement).checked;
    render();
  });
  $<HTMLSelectElement>("#basemap").addEventListener("change", (e) => {
    void setBasemap((e.target as HTMLSelectElement).value as Basemap);
  });
  $<HTMLSelectElement>("#region").addEventListener("change", (e) => {
    const box = REGIONS[(e.target as HTMLSelectElement).value];
    if (box) map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 40, duration: 700 });
  });

  const search = $<HTMLInputElement>("#search");
  $("#names").innerHTML = [...store.actors.values()]
    .map((a) => `<option value="${esc(a.name)}"></option>`)
    .join("");
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const actor = findActor(store.actors.values(), search.value);
    $("#search-status").textContent = actor ? "" : `No person or group matches “${search.value}”.`;
    if (!actor) return;
    stopPlayback();
    state.stop = null;
    if (!positionAt(actor, state.at)) {
      const first = actor.keyframes.find((k) => !k.hidden);
      if (first) state.at = Math.max(store.minDate, fuzzy(first.date).earliest);
    }
    const pos = positionAt(actor, state.at);
    if (pos) map.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(map.getZoom(), 3.2), duration: 700 });
    select({ kind: "actor", id: actor.id });
  });

  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === "Escape") {
      if (state.stop !== null) leaveTour();
      else select(null);
    }
    if (state.stop !== null && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      goToStop(state.stop + (e.key === "ArrowRight" ? 1 : -1));
    }
    if (e.key === " ") {
      e.preventDefault();
      playing ? stopPlayback() : play();
    }
  });

  // Set the controls from whatever the URL asked for.
  $<HTMLSelectElement>("#evidence").value = state.floor;
  $<HTMLSelectElement>("#window").value = String(state.windowDays);
  $<HTMLInputElement>("#ended").checked = state.includeEnded;
  $<HTMLInputElement>("#show-notes").checked = state.showNotes;
  $<HTMLSelectElement>("#basemap").value = state.basemap;

  const { errors, warnings } = store.report;
  $("#data-check").textContent =
    errors || warnings
      ? `Data check: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`
      : "Data check: no problems";
  $("#data-check-detail").textContent = reportToText(store.report);
  $("#composition-detail").innerHTML = compositionPanel(composition(store));
  $("#stamp").textContent = `Data version ${__DATA_VERSION__}, built ${__BUILT__}`;

  // A shared tour link carries its stop, so restore the whole stop — date, selection and
  // viewport — not just the narration. Waits for load so fitBounds has a sized map.
  const start = () => {
    if (state.stop !== null) goToStop(state.stop);
    else render();
    // The map opens on the plate, which needs no network, then fetches the detailed
    // ground behind it. A slow or failed fetch costs nothing: the plate stays up.
    if (state.basemap === "detail") void setBasemap("detail");
  };
  map.on("load", start);
  render();
}

boot();
