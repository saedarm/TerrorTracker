/**
 * The data files carry `//` comments explaining why each record says what it says.
 * Those comments are part of the sourcing discipline, so they stay in the files and
 * get stripped here instead. String-aware, so the `//` in a URL survives.
 */
export function parseJsonc<T>(text: string, label: string): T {
  let out = "";
  let inString = false;
  let i = 0;

  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];

    if (inString) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      i++;
      continue;
    }

    if (c === '"') {
      inString = true;
      out += c;
      i++;
      continue;
    }

    if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }

    if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
      continue;
    }

    out += c;
    i++;
  }

  // Trailing commas are allowed in the data files too.
  out = out.replace(/,(\s*[}\]])/g, "$1");

  try {
    return JSON.parse(out) as T;
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${(error as Error).message}`);
  }
}
