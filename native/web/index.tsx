import "./compat";
import { createRoot } from "react-dom/client";
import { NativeApp } from "./PairRoom";
import { useChat, ui } from "@/store/useChatStore";
import { call } from "./bridge";
import { deviceRequest } from "./store";

window.agentRoomDevice = { call, request: deviceRequest };
window.agentRoomBack = () => {
  const s = useChat.getState();
  if (s.modal) {
    s.open();
    return true;
  }
  if (s.drawer) {
    ui({ drawer: null });
    return true;
  }
  return false;
};
document.addEventListener(
  "click",
  (event) => {
    const target =
      event.target instanceof Element ? event.target.closest("a") : null;
    if (!target) return;
    event.preventDefault();
    if (target.protocol === "https:" && target.origin !== location.origin)
      void call("external", { url: target.href }).catch(() =>
        useChat.getState().toast("브라우저에서 링크를 열 수 없어요."),
      );
  },
  true,
);
createRoot(document.getElementById("root")!).render(<NativeApp />);
