import { EVENT_INK } from "./palette";
import type { TimedChronicle, TimedEvent } from "./core/store";

const NS = "http://www.w3.org/2000/svg";
const HEIGHT = 62;

const el = <K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

/**
 * The scrubber doubles as a density plot: every event is a tick at its own date, so the
 * shape of the record is visible before you move anything — and the gaps are visible too.
 */
export class Timeline {
  private readonly svg: SVGSVGElement;
  private readonly ticks = document.createElementNS(NS, "g");
  private readonly rules = document.createElementNS(NS, "g");
  private readonly density = document.createElementNS(NS, "path");
  private readonly windowRect: SVGRectElement;
  private readonly playhead: SVGLineElement;
  private readonly handle: SVGPolygonElement;
  private readonly input: HTMLInputElement;
  private width = 900;

  constructor(
    private readonly root: HTMLElement,
    private readonly min: number,
    private readonly max: number,
    private readonly onScrub: (at: number) => void,
  ) {
    this.svg = el("svg", { class: "ribbon", height: HEIGHT, role: "presentation" });
    this.windowRect = el("rect", { class: "ribbon-window", y: 8, height: HEIGHT - 26, x: 0, width: 0 });
    this.playhead = el("line", { class: "ribbon-playhead", y1: 4, y2: HEIGHT - 16, x1: 0, x2: 0 });
    this.handle = el("polygon", { class: "ribbon-handle", points: "0,0 0,0 0,0" });
    this.density.setAttribute("class", "ribbon-density");

    this.svg.append(this.density, this.windowRect, this.rules, this.ticks, this.playhead, this.handle);

    this.input = document.createElement("input");
    this.input.type = "range";
    this.input.className = "ribbon-input";
    this.input.min = String(min);
    this.input.max = String(max);
    this.input.step = String(86_400_000);
    this.input.setAttribute("aria-label", "Date");
    this.input.addEventListener("input", () => this.onScrub(Number(this.input.value)));

    root.append(this.svg, this.input);

    let dragging = false;
    const toDate = (clientX: number) => {
      const box = this.svg.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      return Math.round(this.min + ratio * (this.max - this.min));
    };
    this.svg.addEventListener("pointerdown", (e) => {
      dragging = true;
      this.svg.setPointerCapture(e.pointerId);
      this.onScrub(toDate(e.clientX));
    });
    this.svg.addEventListener("pointermove", (e) => dragging && this.onScrub(toDate(e.clientX)));
    this.svg.addEventListener("pointerup", () => (dragging = false));
    this.svg.addEventListener("pointercancel", () => (dragging = false));

    new ResizeObserver(() => this.measure()).observe(root);
  }

  private x(at: number): number {
    return ((at - this.min) / (this.max - this.min)) * this.width;
  }

  private measure(): void {
    const next = this.root.clientWidth;
    if (!next || next === this.width) return;
    this.width = next;
    this.svg.setAttribute("viewBox", `0 0 ${this.width} ${HEIGHT}`);
    this.drawRules();
    this.layoutTicks();
  }

  private drawRules(): void {
    this.rules.replaceChildren();
    const startYear = new Date(this.min).getUTCFullYear();
    const endYear = new Date(this.max).getUTCFullYear();
    const step = this.width < 640 ? 20 : 10;
    for (let year = Math.ceil(startYear / step) * step; year <= endYear; year += step) {
      const x = this.x(Date.UTC(year, 0, 1));
      this.rules.append(el("line", { class: "ribbon-rule", x1: x, x2: x, y1: 4, y2: HEIGHT - 16 }));
      const label = el("text", { class: "ribbon-year", x: x + 4, y: HEIGHT - 4 });
      label.textContent = String(year);
      this.rules.append(label);
    }
  }

  private tickData: { at: number; ink: string; tall: boolean }[] = [];

  setData(events: TimedEvent[], notes: TimedChronicle[]): void {
    this.tickData = events.map((e) => ({
      at: e.at.earliest,
      ink: EVENT_INK[e.type],
      tall: Boolean(e.milestone),
    }));
    this.noteDates = notes.map((n) => n.at.earliest);
    this.measure();
    this.layoutTicks();
  }

  private noteDates: number[] = [];

  private layoutTicks(): void {
    this.ticks.replaceChildren();
    for (const t of this.tickData) {
      const x = this.x(t.at);
      this.ticks.append(
        el("line", {
          class: "ribbon-tick",
          x1: x,
          x2: x,
          y1: t.tall ? 6 : 14,
          y2: HEIGHT - 16,
          stroke: t.ink,
          "stroke-width": t.tall ? 2 : 1.4,
        }),
      );
    }

    // Faint area behind the ticks showing where the imported notes cluster.
    const buckets = 120;
    const counts = new Array<number>(buckets).fill(0);
    for (const at of this.noteDates) {
      const i = Math.min(buckets - 1, Math.max(0, Math.floor(((at - this.min) / (this.max - this.min)) * buckets)));
      counts[i] = (counts[i] ?? 0) + 1;
    }
    const peak = Math.max(1, ...counts);
    const base = HEIGHT - 16;
    const points = counts.map((c, i) => {
      const x = (i / (buckets - 1)) * this.width;
      const y = base - ((c / peak) * (HEIGHT - 28));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    this.density.setAttribute("d", `M0,${base} L${points.join(" L")} L${this.width},${base} Z`);
  }

  update(at: number, windowDays: number): void {
    const x = this.x(at);
    this.playhead.setAttribute("x1", String(x));
    this.playhead.setAttribute("x2", String(x));
    this.handle.setAttribute("points", `${x - 5},0 ${x + 5},0 ${x},8`);
    const from = windowDays > 0 ? Math.max(this.min, at - windowDays * 86_400_000) : this.min;
    const left = this.x(from);
    this.windowRect.setAttribute("x", String(left));
    this.windowRect.setAttribute("width", String(Math.max(0, x - left)));
    if (document.activeElement !== this.input) this.input.value = String(at);
  }
}
