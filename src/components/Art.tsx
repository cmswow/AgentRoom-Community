import { useId } from "react";
import type { Agent } from "@/types/chat";

export function Brand() {
  return (
    <div className="brand">
      <img src="/icons/brand.svg" width={32} height={32} alt="" />
      AgentRoom
    </div>
  );
}
type Face = "emerald" | "blue" | "violet";
function Mascot({ kind }: { kind: Face }) {
  const key = useId().replace(/[^a-z0-9]/gi, "");
  const [base, edge, ink, cheek] = {
    emerald: ["#92ebbc", "#47c895", "#19463a", "#47b288"],
    blue: ["#98ceff", "#599cf6", "#173956", "#5697ea"],
    violet: ["#d3baff", "#aa86f2", "#493469", "#ab80eb"],
  }[kind];
  const green = kind === "emerald",
    blue = kind === "blue";
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={key} x1=".4" y1=".05" x2=".58" y2="1">
          <stop stopColor={base} />
          <stop offset="1" stopColor={edge} />
        </linearGradient>
      </defs>
      <g fill={"url(#" + key + ")"} stroke={ink} strokeWidth="2.6">
        {green ? (
          <>
            <path d="M51 32Q45 13 30 14Q33 29 51 32Z" fill="#50c889" />
            <path d="M50 31Q51 10 72 9Q69 28 50 31Z" fill="#94eca9" />
            <path d="M8 61Q9 28 50 27Q91 26 92 61Q93 90 51 90Q6 90 8 61Z" />
          </>
        ) : blue ? (
          <path d="M40 15Q50 3 60 15L72 30L89 37Q101 42 94 56L83 70L81 83Q78 96 64 90L50 84L34 90Q20 95 18 80L16 68L6 56Q-1 44 12 37L28 30Z" />
        ) : (
          <path d="M50 18C65 3 84 16 81 35C101 37 102 62 85 68C93 88 67 100 51 86C35 100 10 90 16 70C-3 65-2 41 17 36C11 19 34 4 50 18Z" />
        )}
      </g>
      {green ? (
        <path
          d="M20 49Q24 40 35 38"
          fill="none"
          stroke="white"
          opacity=".68"
          strokeWidth="4"
        />
      ) : blue ? (
        <path d="M42 26L48 19" stroke="white" opacity=".7" strokeWidth="4" />
      ) : (
        <path
          d="M26 31Q26 24 35 23"
          fill="none"
          stroke="white"
          opacity=".68"
          strokeWidth="4"
        />
      )}
      <g
        transform={
          green ? "translate(3 6)" : blue ? "translate(0 0)" : "translate(-3 2)"
        }
      >
        <g fill={cheek} opacity=".9">
          <ellipse cx="26" cy="60" rx="6.5" ry="3.8" />
          <ellipse cx="74" cy="60" rx="6.5" ry="3.8" />
        </g>
        <g fill="#202635">
          <rect x="31" y="44" width="7" height="13" rx="3.5" />
          {green || blue ? (
            <rect x="62" y="44" width="7" height="13" rx="3.5" />
          ) : (
            <path
              d="M69 48L61 52L69 55"
              fill="none"
              stroke="#242032"
              strokeWidth="4"
            />
          )}
        </g>
        {blue ? (
          <path
            d="M43 57Q50 59 57 57C57 69 43 69 43 57Z"
            stroke="#192d42"
            strokeWidth="2"
            fill="#25354b"
          />
        ) : (
          <path
            d="M44 57Q50 65 56 57"
            fill="none"
            stroke="#252634"
            strokeWidth="3.2"
          />
        )}
      </g>
    </g>
  );
}
export function Avatar({ agent, size = 32 }: { agent: Agent; size?: number }) {
  const color = agent.accent_color;
  if (!agent.avatar_emoji && ["emerald", "blue", "violet"].includes(color))
    return (
      <svg aria-hidden width={size} height={size} viewBox="0 0 100 100">
        <Mascot kind={color as Face} />
      </svg>
    );
  return (
    <span
      aria-hidden
      className={"customAvatar " + color}
      style={{ width: size, height: size, fontSize: size * 0.54 }}
    >
      {agent.avatar_emoji || agent.name[0]}
    </span>
  );
}
export function Friends() {
  return (
    <svg className="friends" aria-hidden viewBox="0 0 312 146">
      <g fill="currentColor" opacity=".08">
        <ellipse cx="76" cy="128" rx="40" ry="5" />
        <ellipse cx="155" cy="132" rx="45" ry="5" />
        <ellipse cx="238" cy="128" rx="38" ry="5" />
      </g>
      <g transform="translate(26 35) rotate(-10 50 50)">
        <Mascot kind="emerald" />
      </g>
      <g transform="translate(188 33) rotate(10 50 50)">
        <Mascot kind="violet" />
      </g>
      <g transform="translate(99 28) scale(1.13)">
        <Mascot kind="blue" />
      </g>
      <g fill="#ff7046" transform="rotate(-8 123 20)">
        <path d="M99 17Q99 2 120 2Q141 2 141 17Q141 30 126 31L118 38L117 31Q99 30 99 17" />
        <g fill="white">
          <circle cx="111" cy="17" r="2.6" />
          <circle cx="120" cy="17" r="2.6" />
          <circle cx="129" cy="17" r="2.6" />
        </g>
      </g>
      <g stroke="#f7a926" fill="#ffbf47" strokeWidth="2" strokeLinejoin="round">
        <path d="M33 49Q34 61 44 62Q34 64 33 75Q31 64 21 62Q32 60 33 49" />
        <path d="M281 81Q282 90 291 92Q282 93 281 103Q279 93 271 92Q279 90 281 81" />
      </g>
      <path
        d="M198 32L204 21M207 40L218 33M20 96L13 99"
        fill="none"
        stroke="#ff8967"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="264" cy="33" r="3.6" fill="#83b6f8" />
      <circle cx="63" cy="27" r="3" fill="#b79bf2" />
    </svg>
  );
}
