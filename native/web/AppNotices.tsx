import { useState, type RefObject } from "react";
import { X } from "lucide-react";

// esbuild supplies the same reviewed documents shipped in the repository.
declare const AGENTROOM_PRIVACY: string;
declare const AGENTROOM_LICENSE: string;
declare const AGENTROOM_NOTICES: string;
const documents = [
  ["데이터 처리", AGENTROOM_PRIVACY],
  ["이용 조건", AGENTROOM_LICENSE],
  ["제3자 고지", AGENTROOM_NOTICES],
] as const;

export function AppNotices({
  dialog,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
}) {
  const [section, setSection] = useState(0);
  const active = documents[section];
  const close = () => dialog.current?.close();
  return (
    <dialog
      className="pr-dialog pr-legal"
      aria-labelledby="noticeTitle"
      ref={dialog}
      onClose={() => setSection(0)}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="pr-dialogIn">
        <div className="pr-title">
          <h2 id="noticeTitle">AgentRoom Community 1.7.0</h2>
          <button className="icon" onClick={close} aria-label="고지 닫기">
            <X />
          </button>
        </div>
        <div className="pr-legalTabs" role="group" aria-label="안내 문서">
          {documents.map(([title], i) => (
            <button
              type="button"
              key={title}
              aria-pressed={i === section}
              onClick={() => setSection(i)}
            >
              {title}
            </button>
          ))}
        </div>
        <section
          key={section}
          className="pr-legalText"
          tabIndex={0}
          aria-label={active[0]}
          lang={section === 2 ? "en" : "ko"}
        >
          {section === 0
            ? active[1]
                .split(/\n\n+/)
                .map((part, i) =>
                  part.startsWith("#") ? (
                    <h3 key={i}>{part.replace(/^#+ /, "")}</h3>
                  ) : (
                    <p key={i}>{part}</p>
                  ),
                )
            : active[1]}
        </section>
      </div>
    </dialog>
  );
}
