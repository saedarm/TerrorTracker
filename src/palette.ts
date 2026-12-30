import type { EventType } from "./core/types";

/**
 * Lithographic inks rather than screen colours: this reads as a printed plate, and the
 * hues stay distinguishable against pale paper and at the size of a 6px dot.
 */
export const NETWORK_INK: Record<string, string> = {
  aq: "#9A5B1E",
  isis: "#6B3F6E",
  iran: "#1C6B64",
  taliban: "#5C6B22",
  let: "#9C3A2E",
  russia: "#3C5A78",
  none: "#6E7272",
};

export const EVENT_INK: Record<EventType, string> = {
  attack: "#A32D22",
  plot: "#B07A16",
  counterTerrorism: "#2D5C86",
  judicial: "#6A4C86",
};
