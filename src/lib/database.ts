import type { Agent, Credential, Message, Room, Settings } from "@/types/chat";

// The device API mode only accesses this local, encrypted-store projection.
type KeyStatus = Pick<Credential, "provider">;
type Filter = Record<string, string>;
export interface Database {
  uid: string;
  rooms(): Promise<Room[]>;
  recent(room: string, limit: number, before?: string, doneOnly?: boolean): Message[];
  list(table: "agents"): Promise<Agent[]>;
  list(table: "provider_credentials"): Promise<KeyStatus[]>;
  one(table: "messages", filter: Filter): Promise<Message | undefined>;
  one(table: "owner_settings"): Promise<Settings>;
  update(table: "messages", filter: Filter, changes: Partial<Message>): Promise<Message>;
  update(table: "chat_rooms", filter: Filter, changes: Partial<Room>): Promise<Room>;
  insert(table: "messages", values: Message[]): Promise<void>;
}
