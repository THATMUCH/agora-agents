import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export interface BridgeView {
  enabled: boolean;
  provider: "telegram";
  chatId: string;
  hasToken: boolean;
  allowlist: string[];
  droppedCount: number;
  notifyApprovals: boolean;
  notifyQuestions: boolean;
  webhookUrl: string;
}

export type BridgeConfigInput = {
  roomId: string;
  botToken?: string;
  chatId: string;
  allowlist: string[];
  notifyApprovals?: boolean;
  notifyQuestions?: boolean;
};

const get = httpsCallable<{ roomId: string }, BridgeView>(functions, "getRoomBridge");
const configure = httpsCallable<BridgeConfigInput, BridgeView>(functions, "configureRoomBridge");
const setEnabled = httpsCallable<{ roomId: string; enabled: boolean }, BridgeView>(functions, "setRoomBridgeEnabled");
const clear = httpsCallable<{ roomId: string }, BridgeView>(functions, "clearRoomBridge");

export async function getRoomBridge(roomId: string): Promise<BridgeView> {
  return (await get({ roomId })).data;
}

export async function configureRoomBridge(input: BridgeConfigInput): Promise<BridgeView> {
  return (await configure(input)).data;
}

export async function setRoomBridgeEnabled(roomId: string, enabled: boolean): Promise<BridgeView> {
  return (await setEnabled({ roomId, enabled })).data;
}

export async function clearRoomBridge(roomId: string): Promise<BridgeView> {
  return (await clear({ roomId })).data;
}
