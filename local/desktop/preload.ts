// Le seul pont entre l'écran de réglages et l'application : lire, enregistrer, essayer. La clé ne revient jamais.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agoraSettings", {
  get: () => ipcRenderer.invoke("settings:get"),
  save: (input: unknown) => ipcRenderer.invoke("settings:save", input),
  test: (input: unknown) => ipcRenderer.invoke("settings:test", input),
  updates: () => ipcRenderer.invoke("updates:get"),
  setUpdates: (enabled: boolean) => ipcRenderer.invoke("updates:set", enabled),
});
