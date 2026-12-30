import { formatFuzzy, fuzzy } from "./core/fuzzydate";
import {
  activeLinks,
  type Composition,
  allNames,
  designationsFor,
  inForce,
  nameOn,
  positionsAt,
  STALE_DAYS,
  type Link,
  type Store,
  type TimedChronicle,
  type TimedEvent,
} from "./core/store";
import {
  EVENT_LABEL,
  EVIDENCE_LABEL,
  PRECISION_LABEL,
  RELATIONSHIP_TYPES,
  type Actor,
  type SourceRef,
} from "./core/types";

export const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function sourceList(store: Store, refs: SourceRef[] | undefined): string {
  const items = (refs ?? [])
    .map((ref) => {
      const s = store.sources.get(ref.id);
      if (!s) return "";
      const date = s.date ? ` ${formatFuzzy(fuzzy(s.date))}` : "";
      const locator = ref.locator ? `<span class="locator">${esc(ref.locator)}</span>` : "";
      const label = `<span class="pub">${esc(s.publisher)}</span>${esc(s.title)}<span class="when">${esc(date)}</span>`;
      const body = s.url ?? s.mirror
        ? `<a href="${esc((s.url ?? s.mirror)!)}" target="_blank" rel="noopener">${label}</a>`
        : `${label}<span class="cite">${esc(s.citation ?? "")}</span>`;
      return `<li>${body}${locator}</li>`;
    })
    .filter(Boolean)
    .join("");
  return items ? `<ul class="sources">${items}</ul>` : "";
}

function linkRow(store: Store, l: Link, at: number): string {
  const from = store.actors.get(l.from);
  const to = store.actors.get(l.to);
  if (!from || !to) return "";
  const span = l.end
    ? `${formatFuzzy(l.startAt)} to ${formatFuzzy(fuzzy(l.end))}`
    : `from ${formatFuzzy(l.startAt)}, no documented end`;
  return `
    <div class="record">
      <p class="record-head">
        <button class="linkish" data-select="actor:${esc(from.id)}">${esc(nameOn(from, at))}</button>
        <span class="verb">${esc(RELATIONSHIP_TYPES[l.type] ?? l.type)}</span>
        <button class="linkish" data-select="actor:${esc(to.id)}">${esc(nameOn(to, at))}</button>
      </p>
      <p class="meta"><span class="grade grade-${l.evidence}">${esc(EVIDENCE_LABEL[l.evidence])}</span>${esc(span)}</p>
      <p class="claim">${esc(l.claim)}</p>
      ${sourceList(store, l.sources)}
    </div>`;
}

export function actorPanel(store: Store, actor: Actor, at: number, visible: Link[]): string {
  const kind = actor.kind === "person" ? "Person" : "Organisation";
  const ended = actor.ended
    ? `, ${actor.kind === "person" ? "died" : "ended"} ${formatFuzzy(fuzzy(actor.ended))}`
    : "";
  const renamed = nameOn(actor, at) !== actor.name ? `. Later known as ${actor.name}` : "";

  // An organisation can be in several places at once, so "Where" is a list, not a place.
  const positions = positionsAt(actor, at);
  const where = positions.length === 0
    ? `<p class="absent">No documented location on this date.</p>`
    : positions
        .map((position) => {
          const stale = !position.ended && position.age > STALE_DAYS;
          const bits = [
            `documented ${formatFuzzy(fuzzy(position.keyframe.date))}`,
            PRECISION_LABEL[position.keyframe.precision ?? "city"],
            `${position.keyframe.confidence ?? "medium"} confidence`,
          ];
          return `
            ${position.theatre ? `<p class="theatre">${esc(position.theatre)}</p>` : ""}
            <p class="place">${esc(position.keyframe.place ?? "")}</p>
            <p class="meta">${esc(bits.join(" · "))}</p>
            ${stale ? `<p class="caution">Nothing more recent is documented.</p>` : ""}
            ${position.keyframe.note ? `<p class="claim">${esc(position.keyframe.note)}</p>` : ""}
            ${sourceList(store, position.keyframe.source ? [position.keyframe.source] : [])}`;
        })
        .join(`<hr class="rule" />`);

  const mine = visible.filter((l) => l.from === actor.id || l.to === actor.id);
  const hiddenCount =
    store.links.filter((l) => (l.from === actor.id || l.to === actor.id) && l.startAt.earliest <= at).length -
    store.links.filter(
      (l) => (l.from === actor.id || l.to === actor.id) && l.startAt.earliest <= at && visible.includes(l),
    ).length;

  const designations = designationsFor(store, actor.id)
    .map((d) => {
      const made = fuzzy(d.date);
      const status =
        made.earliest > at ? "not yet made on this date" : inForce(d, at) ? "in force" : "revoked";
      const revoked = d.revoked ? `, revoked ${formatFuzzy(fuzzy(d.revoked))}` : "";
      return `
        <div class="record">
          <p class="record-head">${esc(d.regime)}</p>
          <p class="meta">${esc(`${d.authority} · ${formatFuzzy(made)}${revoked} · ${status}`)}</p>
          ${d.note ? `<p class="claim">${esc(d.note)}</p>` : ""}
          ${sourceList(store, d.sources)}
        </div>`;
    })
    .join("");

  const otherNames = allNames(actor).filter((n) => n !== nameOn(actor, at));

  return `
    <header class="panel-head">
      <h2>${esc(nameOn(actor, at))}</h2>
      <p class="meta">${esc(kind + ended)}${esc(renamed)}</p>
    </header>
    <p class="summary">${esc(actor.summary)}</p>
    <section><h3>${positions.length > 1 ? "Where, by theatre" : "Where"}</h3>${where}</section>
    <section>
      <h3>Links on this date</h3>
      ${mine.length ? mine.map((l) => linkRow(store, l, at)).join("") : `<p class="absent">None documented.</p>`}
      ${hiddenCount > 0 ? `<p class="meta">${hiddenCount} more below the evidence filter.</p>` : ""}
    </section>
    ${designations ? `<section><h3>Designations</h3>${designations}</section>` : ""}
    ${otherNames.length ? `<section><h3>Also written as</h3><p class="claim">${esc(otherNames.join(", "))}</p></section>` : ""}
    <section><h3>Sources for the summary</h3>${sourceList(store, actor.sources) || `<p class="absent">None recorded.</p>`}</section>`;
}

export function eventPanel(store: Store, e: TimedEvent, at: number): string {
  const when = e.endDate
    ? `${formatFuzzy(e.at)} to ${formatFuzzy(fuzzy(e.endDate))}`
    : formatFuzzy(e.at);
  const involved = [
    ...(e.perpetrators ?? []).map((id) => [id, "attributed"] as const),
    ...(e.targets ?? []).map((id) => [id, "targeted"] as const),
    ...(e.people ?? []).map((id) => [id, ""] as const),
  ]
    .map(([id, role]) => {
      const a = store.actors.get(id);
      if (!a) return "";
      const suffix = role ? ` <span class="role">${esc(role)}</span>` : "";
      return `<li><button class="linkish" data-select="actor:${esc(id)}">${esc(nameOn(a, at))}</button>${suffix}</li>`;
    })
    .filter(Boolean)
    .join("");

  return `
    <header class="panel-head">
      <h2>${esc(e.title)}</h2>
      <p class="meta">${esc(`${EVENT_LABEL[e.type]} · ${when}`)}</p>
    </header>
    <p class="summary">${esc(e.summary)}</p>
    <section>
      <h3>Details</h3>
      <p class="place">${esc(e.place)}</p>
      <p class="meta">${esc(`${PRECISION_LABEL[e.precision ?? "city"]} · attribution: ${EVIDENCE_LABEL[e.evidence].toLowerCase()}`)}</p>
      <p class="claim">${
        e.fatalities === undefined
          ? "Fatalities: none recorded, because the cited sources give no single figure."
          : `Fatalities: ${esc(e.fatalities.toLocaleString("en-GB"))}`
      }</p>
    </section>
    ${involved ? `<section><h3>Involved</h3><ul class="people">${involved}</ul></section>` : ""}
    <section><h3>Sources</h3>${sourceList(store, e.sources)}</section>`;
}

export function chroniclePanel(store: Store, rows: TimedChronicle[], total: number): string {
  if (!rows.length) return `<p class="absent">No notes in this window.</p>`;
  const credits = [...new Set(rows.map((r) => r.sourceId))]
    .map((id) => {
      const s = store.sources.get(id);
      return s ? `${s.publisher}, “${s.title}”` : id;
    })
    .join("; ");

  const items = rows
    .map((r) => {
      const label = /\d{4}/.test(r.label) ? r.label : `${r.label}, ${new Date(r.at.earliest).getUTCFullYear()}`;
      const links = r.links
        .map((l) => {
          let host = l.url;
          try {
            host = new URL(l.url).host.replace(/^www\./, "");
          } catch {
            /* keep the raw string */
          }
          return `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(host)}</a>`;
        })
        .join("");
      return `
        <li>
          <p class="note-date">${esc(label)}</p>
          <p class="claim">${esc(r.text)}</p>
          ${links ? `<p class="note-links">${links}</p>` : ""}
        </li>`;
    })
    .join("");

  return `
    <p class="meta">${esc(`From ${credits}. Context only: not plotted, and not counted as verified.`)}</p>
    <ol class="notes">${items}</ol>
    ${total > rows.length ? `<p class="meta">${total - rows.length} earlier notes in this window are not shown.</p>` : ""}`;
}

/**
 * What the map is made of. A reader looking at an empty Sahel needs to know whether that
 * means peace or means nobody here has read a source about it, and the only honest way to
 * answer is to show the shape of the sources.
 */
export function compositionPanel(c: Composition): string {
  const top = c.byPublisher.slice(0, 5);
  const typeLine = c.byType
    .map((t) => `${t.count} ${t.type}${t.count === 1 ? "" : t.type.endsWith("s") ? "" : "s"}`)
    .join(", ");
  const official = c.byType
    .filter((t) => ["judgment", "prosecution", "designation", "government", "inquiry"].includes(t.type))
    .reduce((n, t) => n + t.count, 0);
  const share = Math.round((official / Math.max(1, c.total)) * 100);

  return `
    <p class="claim">
      ${esc(
        `${c.total} sources: ${typeLine}. ${share}% are government or court documents, most of them American, ` +
          `because those are the records that are published, indexed and free to read.`,
      )}
    </p>
    <p class="claim">
      ${esc(
        `That shapes what you see. The map plots ${c.events} events; ${c.eventsWithFatalities} record a death toll, ` +
          `totalling ${c.recordedDeaths.toLocaleString("en-GB")} deaths. The real toll of these groups runs to ` +
          `hundreds of thousands, overwhelmingly in Iraq, Afghanistan, Nigeria, Somalia, Syria and Pakistan. ` +
          `An empty region here means nobody has sourced it yet.`,
      )}
    </p>
    <p class="meta">Most-cited: ${esc(top.map((p) => `${p.publisher} (${p.count})`).join(", "))}</p>`;
}

export function eventList(
  store: Store,
  events: TimedEvent[],
  at: number,
  total = events.length,
): string {
  if (!events.length) {
    return `<p class="absent">Nothing in this window. Widen it, or move the timeline.</p>`;
  }
  const more =
    total > events.length
      ? `<p class="meta">Showing the ${events.length} most recent of ${total.toLocaleString("en-GB")} in this window.</p>`
      : "";
  return `${more}<ul class="event-list">${events
    .map((e) => {
      const who = (e.perpetrators ?? [])
        .map((id) => {
          const a = store.actors.get(id);
          return a ? nameOn(a, at) : "";
        })
        .filter(Boolean)
        .join(", ");
      return `
        <li>
          <button class="row" data-select="event:${esc(e.id)}">
            <span class="dot dot-${e.type}"></span>
            <span class="row-body">
              <span class="row-title">${esc(e.title)}</span>
              <span class="meta">${esc([formatFuzzy(e.at), e.place, who].filter(Boolean).join(" · "))}</span>
            </span>
          </button>
        </li>`;
    })
    .join("")}</ul>`;
}

export { activeLinks };
