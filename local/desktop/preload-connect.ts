// Le pont de la fenêtre « Connecter une IA » : quelques actions nommées, aucun jeton ne traverse.
import { contextBridge, ipcRenderer } from "electron";

const call = (action: string, ...args: unknown[]) => ipcRenderer.invoke("connect", action, ...args);

contextBridge.exposeInMainWorld("agoraConnect", {
  call,
  onChange: (listener: () => void) => ipcRenderer.on("connect:changed", () => listener()),
});
