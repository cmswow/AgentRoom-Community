import type { Agent, Room } from "@/types/chat";
import { analyzeMentions } from "./mentionParser";

export function routeAgents(
  content: string,
  agents: Agent[],
  room: Room,
): Agent[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const participants = room.participant_ids
    .map((id) => byId.get(id))
    .filter((agent): agent is Agent => Boolean(agent));
  const { hasMentions, mentionedIds } = analyzeMentions(content, participants);

  // An explicitly addressed but unknown agent must never trigger a paid broadcast.
  if (hasMentions)
    return participants.filter((agent) => mentionedIds.includes(agent.id));
  if (room.unmentioned_policy === "all") return participants;
  if (room.unmentioned_policy === "last-responder") {
    const last = participants.find(
      (agent) => agent.id === room.last_responder_id,
    );
    if (last) return [last];
  }
  return participants.slice(0, 1);
}
