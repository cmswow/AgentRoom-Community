import type { Agent } from "@/types/chat";

// Scan delimiters and mentions together so a long code block is visited only once.
function readHandles(content: string) {
  const handles = new Set<string>();
  const text = content.normalize("NFC");
  const tokens =
    /(?<!\\)(`+|~{3,})|(?<![\p{L}\p{M}\p{N}_@\\/.+\-])@([\p{L}\p{M}\p{N}_-]+)/gu;
  let code = "";
  for (const match of text.matchAll(tokens)) {
    const [, delimiter, handle] = match;
    if (delimiter) {
      // An unmatched inline backtick is prose. An open fence reaches the end.
      if (
        !code &&
        (delimiter.length >= 3 ||
          text.includes(delimiter, match.index + delimiter.length))
      )
        code = delimiter;
      else if (
        delimiter === code ||
        (code.length >= 3 && delimiter.startsWith(code))
      )
        code = "";
    } else if (!code) {
      handles.add(handle);
    }
  }
  return handles;
}

// Korean attaches particles directly to a name: "@닷은", "@제미니한테", "@뮤즈님이".
const particles =
  /^(?:님|씨)?(?:이?랑|이?나|아|야|이|가|을|를|과|와|의|께|에게|한테)?(?:은|는|도|만)?$/u;

/** Known handles win exactly, then without a trailing particle. Others stay as typed. */
export function mentionedHandles(content: string, known: string[]) {
  const byLength = [...known].sort((a, b) => b.length - a.length);
  return new Set(
    [...readHandles(content)].map((handle) =>
      known.includes(handle)
        ? handle
        : (byLength.find(
            (name) =>
              handle.startsWith(name) &&
              particles.test(handle.slice(name.length)),
          ) ?? handle),
    ),
  );
}

export function analyzeMentions(content: string, agents: Agent[]) {
  const handles = mentionedHandles(content, [
    "전체",
    ...agents.map((agent) => agent.handle),
  ]);
  const isAllMention = handles.has("전체");
  const mentionedIds = agents
    .filter((agent) => isAllMention || handles.has(agent.handle))
    .map((agent) => agent.id);
  return { mentionedIds, isAllMention, hasMentions: handles.size > 0 };
}

export function parseMentions(content: string, agents: Agent[]) {
  const { mentionedIds, isAllMention } = analyzeMentions(content, agents);
  return { mentionedIds, isAllMention };
}
