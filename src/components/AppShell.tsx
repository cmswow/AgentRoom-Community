"use client";
import { useEffect, useState, useRef } from "react";
import { MotionConfig, AnimatePresence, motion } from "motion/react";
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  KeyRound,
  MessagesSquare,
  MessageCircle,
  MessageCircleMore,
  PanelLeft,
  PanelRight,
  Plus,
  Settings2,
  UsersRound,
  X,
  Menu,
  Waypoints,
  UserRound,
  Columns2,
  Download,
  Trash2,
} from "lucide-react";
import {
  useChat,
  ui,
  request,
  members,
  err,
  providerState,
} from "@/store/useChatStore";
import type { Room, Message, Bootstrap } from "@/types/chat";
import { Avatar, Brand } from "./Art";
import { Composer, Thread } from "./Chat";
import { Modals } from "./Modals";
import { getDevice } from "@/lib/device";
import { providers } from "@/constants/defaults";

function useUpdates(theme?: string) {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme:dark)");
    const apply = () =>
      (document.documentElement.dataset.theme =
        theme && theme !== "system" ? theme : media.matches ? "dark" : "light");
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

}

function Sidebar({ data }: { data: Bootstrap }) {
  const { active, select, open, busy } = useChat();
  return (
    <aside className="sidebar">
      <div className="sideTop">
        <Brand />
        <button
          className="icon mobile"
          aria-label="메뉴 닫기"
          onClick={() => ui({ drawer: null })}
        >
          <X />
        </button>
      </div>
      <div className="sideScroll">
        <section>
          <div className="sectionHead">
            <h2>채팅방</h2>
            <button
              className="icon"
              disabled={busy}
              title="새 채팅방"
              aria-label="새 채팅방"
              onClick={() => open("new")}
            >
              <Plus />
            </button>
          </div>
          {data.rooms.map((r) => (
            <button
              key={r.id}
              className={
                "navRow roomLink " + (active === r.id ? "selected" : "")
              }
              aria-current={active === r.id ? "page" : undefined}
              disabled={busy && active !== r.id}
              onClick={() => select(r.id)}
            >
              {r.response_mode === "sequential" ? (
                <MessagesSquare />
              ) : (
                <MessageCircleMore />
              )}
              <span className="truncate">{r.name}</span>
            </button>
          ))}
          {!data.rooms.length && (
            <button className="navRow" onClick={() => open("new")}>
              <Plus />
              채팅방 만들기
            </button>
          )}
        </section>
        <section>
          <div className="sectionHead">
            <h2>에이전트</h2>
            <button
              className="icon"
              disabled={busy}
              title="에이전트 추가"
              aria-label="에이전트 추가"
              onClick={() => open("agent")}
            >
              <Plus />
            </button>
          </div>
          {data.agents.map((a) => {
            const status = providerState(a, data);
            return (
              <button
                key={a.id}
                className="navRow agentLink"
                onClick={() =>
                  status === "미연결" && a.is_built_in
                    ? open(
                        "keys",
                        undefined,
                        a.provider_type as import("@/types/chat").KeyProvider,
                      )
                    : open("agent", a)
                }
              >
                <Avatar agent={a} size={34} />
                <span className="truncate">
                  {a.name}
                  <small>{providers[a.provider_type]}</small>
                </span>
                <span className={"led s" + status}>
                  <i />
                  {status}
                </span>
              </button>
            );
          })}
        </section>
      </div>
      <div className="sideBottom">
        {data.user.device && (
          <button
            className="navRow"
            disabled={busy}
            onClick={() => {
              ui({ drawer: null });
              window.dispatchEvent(
                new CustomEvent("agentroom-mode", { detail: false }),
              );
            }}
          >
            <UsersRound />
            페어링 단톡방
          </button>
        )}
        <button className="navRow" onClick={() => open("keys")}>
          <KeyRound />
          API 키 설정
        </button>
        {!data.user.device && (
          <button className="navRow" onClick={() => open("mcp")}>
            <Waypoints />
            MCP 커넥터
          </button>
        )}
        <div className="userBar">
          <button className="navRow" onClick={() => open("settings")}>
            <span className="userIcon">
              <UserRound size={17} />
            </span>
            <span className="truncate">{data.user.email}</span>
            <Settings2 className="ml-auto" size={18} />
          </button>
        </div>
      </div>
    </aside>
  );
}
function Header({
  room,
  collapsed,
  toggle,
}: {
  room: Room;
  collapsed: boolean;
  toggle: () => void;
}) {
  const { drawer, mutate, busy, toast } = useChat();
  const [menu, setMenu] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!wrapper.current?.contains(e.target as Node)) setMenu(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  const relay = room.response_mode === "sequential";
  return (
    <header className="top">
      <button
        className="icon mobile"
        aria-label="메뉴 열기"
        onClick={() => ui({ drawer: "left" })}
      >
        <Menu />
      </button>
      <button
        className="icon desktop"
        aria-label={collapsed ? "사이드바 열기" : "사이드바 접기"}
        onClick={toggle}
      >
        <PanelLeft />
      </button>
      <span className="vline desktop" />
      <h1 className="truncate">{room.name}</h1>
      <span className="count">
        <UsersRound size={15} />
        {room.participant_ids.length}
      </span>
      <div
        className="modeMenu"
        ref={wrapper}
        onKeyDown={(e) => {
          if (e.key === "Escape") setMenu(false);
        }}
      >
        <button
          className="modeBtn"
          aria-expanded={menu}
          disabled={busy}
          onClick={() => setMenu(!menu)}
        >
          {relay ? <ArrowDownWideNarrow /> : <Columns2 />}
          <span>
            {relay ? "순차" : "동시"}
            <span className="wide"> 답변</span>
          </span>
          <ChevronDown size={14} />
        </button>
        {menu && (
          <div className="pop" role="group" aria-label="답변 모드">
            {(["parallel", "sequential"] as const).map((m) => (
              <button
                key={m}
                onClick={() => {
                  setMenu(false);
                  void mutate("rooms/" + room.id, "PATCH", {
                    response_mode: m,
                  }).catch((e) => toast(err(e)));
                }}
              >
                <span>
                  {m === "parallel" ? "동시 답변" : "순차 토론"}
                  <small>
                    {m === "parallel"
                      ? "각자 동시에 답해요"
                      : "앞선 답변을 읽고 이어서 답해요"}
                  </small>
                </span>
                {m === room.response_mode && <Check size={17} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <span className="vline" />
      <button
        className={"icon " + (drawer === "right" ? "active" : "")}
        title="방 정보"
        aria-label="방 정보"
        onClick={() => ui({ drawer: drawer === "right" ? null : "right" })}
      >
        <PanelRight />
      </button>
    </header>
  );
}

async function backup(room: Room, data: Bootstrap) {
  let all: Message[] = [],
    before = "";
  for (;;) {
    const page = await request<Message[]>(
      "rooms/" +
        room.id +
        "/messages?limit=200" +
        (before ? "&before=" + encodeURIComponent(before) : ""),
    );
    all = [...page, ...all];
    if (page.length < 200) break;
    before = page[0].created_at;
  }
  const file = new Blob(
    [
      JSON.stringify(
        {
          room,
          participants: members(room, data.agents).map(
            ({ id, name, handle }) => ({ id, name, handle }),
          ),
          messages: all,
        },
        null,
        2,
      ),
    ],
    { type: "application/json" },
  );
  const device = getDevice();
  if (device) {
    await device.call("export", {
      filename: room.name + ".json",
      value: await file.text(),
    });
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = room.name + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
function RoomInfo({ room, data }: { room: Room; data: Bootstrap }) {
  const { mutate, toast, busy } = useChat();
  const [pending, setPending] = useState(false);
  const path = "rooms/" + room.id;
  const act = async (fn: () => Promise<void>) => {
    setPending(true);
    try {
      await fn();
    } catch (e) {
      toast(err(e));
    } finally {
      setPending(false);
    }
  };
  const save = (patch: Partial<Room>) =>
    act(() => mutate(path, "PATCH", patch));
  return (
    <aside className="info">
      <div className="sectionHead">
        <h2>방 정보</h2>
        <button
          className="icon"
          onClick={() => ui({ drawer: null })}
          aria-label="방 정보 닫기"
        >
          <X />
        </button>
      </div>
      <fieldset className="stack" disabled={pending || busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = String(new FormData(e.currentTarget).get("name")).trim();
            if (n && n !== room.name) void save({ name: n });
          }}
        >
          <label>
            채팅방 이름
            <div className="inline">
              <input
                key={room.name}
                name="name"
                defaultValue={room.name}
                maxLength={60}
                required
              />
              <button className="outlineBtn" aria-label="이름 저장">
                <Check size={16} />
              </button>
            </div>
          </label>
        </form>
        <label>
          답변 방식
          <select
            value={room.response_mode}
            onChange={(e) =>
              void save({
                response_mode: e.target.value as Room["response_mode"],
              })
            }
          >
            <option value="parallel">동시 답변</option>
            <option value="sequential">순차 토론</option>
          </select>
        </label>
        <label>
          멘션이 없을 때
          <select
            value={room.unmentioned_policy}
            onChange={(e) =>
              void save({
                unmentioned_policy: e.target
                  .value as Room["unmentioned_policy"],
              })
            }
          >
            <option value="all">모두 답변</option>
            <option value="first">첫 번째 에이전트만</option>
            <option value="last-responder">마지막 응답자만</option>
          </select>
        </label>
        <section>
          <h3>참여 에이전트</h3>
          {[
            ...members(room, data.agents),
            ...data.agents.filter((a) => !room.participant_ids.includes(a.id)),
          ].map((a) => {
            const included = room.participant_ids.includes(a.id);
            return (
              <div className="person" key={a.id}>
                <Avatar agent={a} />
                <span className="truncate">{a.name}</span>
                <button
                  className="tinyBtn"
                  disabled={included && room.participant_ids.length === 1}
                  onClick={() =>
                    void act(() =>
                      mutate(
                        path + "/participants",
                        included ? "DELETE" : "POST",
                        { agentId: a.id },
                      ),
                    )
                  }
                >
                  {included ? "제외" : "초대"}
                </button>
              </div>
            );
          })}
        </section>
        <section className="actions">
          <button onClick={() => void act(() => backup(room, data))}>
            <Download />
            JSON 백업
          </button>
          <button
            onClick={() =>
              confirm("이 방의 대화를 모두 지울까요? 되돌릴 수 없어요.") &&
              void act(() => mutate(path + "/messages", "DELETE"))
            }
          >
            <MessageCircle />
            대화 비우기
          </button>
          <button
            className="danger"
            onClick={() =>
              confirm("채팅방과 모든 대화를 삭제할까요? 되돌릴 수 없어요.") &&
              void act(async () => {
                await mutate(path, "DELETE");
                ui({ drawer: null });
              })
            }
          >
            <Trash2 />
            채팅방 삭제
          </button>
        </section>
      </fieldset>
    </aside>
  );
}

export function AppShell() {
  const { data, load, active, drawer, open, notice, error, modal } = useChat();
  const [collapsed, setCollapsed] = useState(false);
  const room = data?.rooms.find((r) => r.id === active);
  useUpdates(data?.settings.theme);
  useEffect(() => {
    void load();
    if (!getDevice() && "serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !useChat.getState().modal) ui({ drawer: null });
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [load]);
  if (!data)
    return (
      <div className="login">
        <div className="stack items-center">
          <Brand />
          {error ? (
            <>
              <p>{error}</p>
              <button className="primary" onClick={() => void load()}>
                다시 연결
              </button>
            </>
          ) : (
            <p>대화를 불러오는 중…</p>
          )}
        </div>
      </div>
    );
  return (
    <MotionConfig reducedMotion="user">
      <div
        className={"shell " + (collapsed ? "collapsed " : "") + (drawer || "")}
      >
        {drawer && (
          <button
            className="shade"
            aria-label="패널 닫기"
            onClick={() => ui({ drawer: null })}
          />
        )}
        <Sidebar data={data} />
        <main className="chat">
          {room ? (
            <>
              <Header
                key={"top" + active}
                room={room}
                collapsed={collapsed}
                toggle={() => setCollapsed(!collapsed)}
              />
              <Thread key={room.id} room={room} data={data} />
              <Composer key={"input" + room.id} room={room} data={data} />
            </>
          ) : (
            <div className="empty">
              <button className="primary" onClick={() => open("new")}>
                <Plus />새 채팅방 만들기
              </button>
            </div>
          )}
        </main>
        <AnimatePresence>
          {drawer === "right" && room && (
            <motion.div
              key="info"
              className="infoWrap"
              initial={{ x: 24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 24, opacity: 0 }}
              transition={{ duration: 0.16 }}
            >
              <RoomInfo key={room.id} room={room} data={data} />
            </motion.div>
          )}
        </AnimatePresence>
        {modal && <Modals key={modal} modal={modal} data={data} />}
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
