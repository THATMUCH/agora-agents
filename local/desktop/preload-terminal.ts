// Le pont du panneau des commandes, et de lui seul : lire l'état et demander une action sur un identifiant.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agoraTerminal", {
  state: () => ipcRenderer.invoke("terminal:state"),
  act: (action: string, id: string) => ipcRenderer.invoke("terminal:act", action, id),
  hide: () => ipcRenderer.invoke("terminal:hide"),
  onChange: (listener: () => void) => ipcRenderer.on("terminal:changed", () => listener()),
});
