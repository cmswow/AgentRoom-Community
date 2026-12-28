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

export function analyzeMentions(content: string, agents: Agent[]) {
  const handles = readHandles(content);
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
