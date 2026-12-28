import { memo } from "react";
import { Copy } from "lucide-react";
import { Avatar } from "@/components/Art";
import { builtIn } from "@/constants/defaults";

export const faces = {
  dot: builtIn(0, ""),
  gemini: builtIn(1, ""),
  muse: builtIn(2, ""),
};
type AI = keyof typeof faces;
export type Entry = {
  from: AI | "me";
  id: string;
  text: string;
  at: string;
  targets: AI[];
  pending: AI[];
  replyTo?: string;
};

type CopyMessage = (value: string) => void;
type RowProps = {
  message: Entry;
  quotedText?: string;
  onCopy: CopyMessage;
};

const label = (agent: AI) => faces[agent].name;
const time = new Intl.DateTimeFormat("ko-KR", {
  hour: "numeric",
  minute: "2-digit",
});

function sameAgents(a: AI[], b: AI[]) {
  return a === b || (a.length === b.length && a.every((v, i) => v === b[i]));
}

// Each full snapshot may contain new objects for otherwise unchanged rows.
function sameRow(previous: RowProps, next: RowProps) {
  const a = previous.message;
  const b = next.message;
  return (
    previous.onCopy === next.onCopy &&
    previous.quotedText === next.quotedText &&
    (a === b ||
      (a.id === b.id &&
        a.from === b.from &&
        a.at === b.at &&
        a.text === b.text &&
        a.replyTo === b.replyTo &&
        sameAgents(a.targets, b.targets) &&
        sameAgents(a.pending, b.pending)))
  );
}

const MessageRow = memo(function MessageRow({
  message: m,
  quotedText,
  onCopy,
}: RowProps) {
  const mine = m.from === "me";
  const at = new Date(m.at);
  return (
    <article className={"pr-entry " + (mine ? "pr-mine" : "")}>
      {m.from !== "me" && <Avatar agent={faces[m.from]} size={38} />}
      <div>
        <div className="pr-meta">
          <b>
            {m.from === "me"
              ? m.targets.map((a) => "@" + label(a)).join(" ")
              : label(m.from)}
          </b>
          <time dateTime={m.at}>
            {Number.isNaN(at.getTime()) ? at.toString() : time.format(at)}
          </time>
        </div>
        <div className="pr-bubble">
          {quotedText !== undefined && (
            <div className="pr-quote">{quotedText.slice(0, 120)}</div>
          )}
          {m.text}
        </div>
        <div className="pr-entryFoot">
          <button
            className="icon"
            aria-label="내용 복사"
            onClick={() => onCopy(m.text)}
          >
            <Copy />
          </button>
          {!!m.pending.length && (
            <span>{m.pending.map(label).join(" · ")} 답장 대기</span>
          )}
        </div>
      </div>
    </article>
  );
}, sameRow);

export const PairMessages = memo(function PairMessages({
  messages,
  onCopy,
}: {
  messages: Entry[];
  onCopy: CopyMessage;
}) {
  const byId = new Map<string, string>();
  for (const message of messages) byId.set(message.id, message.text);
  return (
    <div className="pr-stream">
      {messages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          quotedText={message.replyTo ? byId.get(message.replyTo) : undefined}
          onCopy={onCopy}
        />
      ))}
    </div>
  );
});
