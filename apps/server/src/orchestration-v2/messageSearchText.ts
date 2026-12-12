import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import { markdownLinkDestinationScanner } from "@t3tools/shared/markdownLinks";

// A file mention stores `__init__.py` as `[\_\_init\_\_.py](...)`; the index
// holds the label as it reads, so search can find the name as typed. As CommonMark allows, a label
// may hold balanced brackets or nested images, an address balanced or escaped parentheses, or spaces
// inside <...> (as file citations and image embeds write it), and either address may carry a "title".
const decodeLinkLabel = (label: string) =>
  label.replace(
    /\\([!-/:-@[-`{-~])|&#9(1|3);/g,
    (_match, escaped?: string, code?: string) => escaped ?? (code === "1" ? "[" : "]"),
  );

const indexLineBackticks = (text: string, start: number, limit: number) => {
  const runs = new Map<number, number[]>();
  let j = start;
  while (j < limit) {
    j = text.indexOf("`", j);
    if (j === -1 || j >= limit) break;
    let end = j + 1;
    while (end < limit && text[end] === "`") end += 1;
    const len = end - j;
    const list = runs.get(len);
    if (list) list.push(j);
    else runs.set(len, [j]);
    j = end;
  }
  return runs;
};

function plainSearchText(text: string): string {
  if (!text.includes("[")) return text;

  // Resolve inline links and images on raw Markdown with a delimiter stack before decoding
  // escapes, treating matched inline code spans as opaque so nested syntax strips cleanly and
  // decoded labels are never reparsed.
  const tokens: Array<{ text: string; isRaw: boolean }> = [];
  const stack: Array<{ open: "[" | "!["; tokenIndex: number; start: number; active: boolean }> = [];
  const activeLinks: Array<{ active: boolean }> = [];
  const backtickCursors = new Map<number, number>();
  let lineBackticks: Map<number, number[]> | null = null;
  let scanDestination: ReturnType<typeof markdownLinkDestinationScanner> | undefined;
  let nextLf = -2;
  let nextCr = -2;
  let sliceStart = 0;

  const flushRaw = (end: number) => {
    if (end > sliceStart) tokens.push({ text: text.slice(sliceStart, end), isRaw: true });
  };

  const currentLineEnd = (from: number) => {
    if (nextLf === -2 || (nextLf !== -1 && nextLf < from)) {
      nextLf = text.indexOf("\n", from);
    }
    if (nextCr === -2 || (nextCr !== -1 && nextCr < from)) {
      nextCr = text.indexOf("\r", from);
    }
    if (nextLf === -1) return nextCr === -1 ? text.length : nextCr;
    return nextCr === -1 || nextLf < nextCr ? nextLf : nextCr;
  };

  for (let i = 0; i < text.length;) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length && text[i + 1] !== "\n" && text[i + 1] !== "\r") {
      i += 2;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      stack.length = 0;
      activeLinks.length = 0;
      lineBackticks = null;
      backtickCursors.clear();
      i += 1;
      continue;
    }
    if (ch === "`") {
      let openEnd = i + 1;
      while (openEnd < text.length && text[openEnd] === "`") openEnd += 1;
      const ticks = openEnd - i;
      if (lineBackticks === null) {
        lineBackticks = indexLineBackticks(text, openEnd, currentLineEnd(openEnd));
      }
      const positions = lineBackticks.get(ticks);
      let closeStart = -1;
      if (positions !== undefined) {
        let cursor = backtickCursors.get(ticks) ?? 0;
        while (cursor < positions.length && positions[cursor]! < openEnd) cursor += 1;
        if (cursor < positions.length) {
          closeStart = positions[cursor]!;
          cursor += 1;
        }
        backtickCursors.set(ticks, cursor);
      }
      if (closeStart !== -1) {
        const closeEnd = closeStart + ticks;
        flushRaw(i);
        tokens.push({ text: text.slice(i, closeEnd), isRaw: false });
        i = closeEnd;
        sliceStart = i;
        continue;
      }
      i = openEnd;
      continue;
    }
    if (ch === "[" || (ch === "!" && text[i + 1] === "[")) {
      const open = ch === "[" ? "[" : "![";
      flushRaw(i);
      const frame: { open: "[" | "!["; tokenIndex: number; start: number; active: boolean } = {
        open,
        tokenIndex: tokens.length,
        start: i,
        active: true,
      };
      stack.push(frame);
      if (open === "[") activeLinks.push(frame);
      tokens.push({ text: open, isRaw: true });
      i += open.length;
      sliceStart = i;
      continue;
    }
    if (ch === "]" && stack.length > 0) {
      flushRaw(i);
      const frame = stack.pop()!;
      if (frame.open === "[" && frame.active) activeLinks.pop();
      const destination =
        frame.active && text[i + 1] === "("
          ? (scanDestination ??= markdownLinkDestinationScanner(text))(i + 1)
          : null;
      if (
        destination !== null &&
        destination.end <= currentLineEnd(i + 1) &&
        (text[destination.hrefStart] !== "<" ||
          text.slice(destination.hrefStart, destination.hrefEnd) === "<>")
      ) {
        const end = destination.end;
        const source =
          frame.open === "[" &&
          text.slice(frame.start, i) === "[Assistant quote" &&
          text.startsWith("](t3-citation:", i)
            ? text.slice(frame.start, end)
            : null;
        const match = source === null ? undefined : collectAssistantCitations(source)[0];
        const citation = match?.source === source ? match.citation : undefined;
        let resolved = "";
        if (citation !== undefined) {
          resolved =
            citation.comment === undefined
              ? citation.text
              : `${citation.text}\nComment: ${citation.comment}`;
        } else {
          for (let t = frame.tokenIndex + 1; t < tokens.length; t++) {
            const token = tokens[t]!;
            if (token.isRaw) {
              const decoded = decodeLinkLabel(token.text);
              resolved += decoded;
            } else {
              resolved += token.text;
            }
          }
        }
        tokens.length = frame.tokenIndex;
        tokens.push({ text: resolved, isRaw: false });
        if (frame.open === "[") {
          for (const ancestor of activeLinks) ancestor.active = false;
          activeLinks.length = 0;
        }
        i = end;
        sliceStart = i;
        continue;
      }
      tokens.push({ text: "]", isRaw: true });
      i += 1;
      sliceStart = i;
      continue;
    }
    i += 1;
  }

  flushRaw(text.length);
  return tokens.map((token) => token.text).join("");
}

export function indexedSearchText(text: string): string | null {
  const plain = plainSearchText(text);
  return plain === text ? null : plain;
}
