// Checks GitHub Releases from a packaged app and, on Windows and Linux, swaps the
// unpacked folder only after the user agrees. Unsigned macOS opens the release page.
import { app, dialog, shell, type BrowserWindow, type IpcMain, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from "electron";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  APPLY_UPDATE_PS1,
  APPLY_UPDATE_SH,
  CHECK_INTERVAL_MS,
  INITIAL_CHECK_DELAY_MS,
  canCheck,
  createUpdateWorkspace,
  currentPrompt,
  describeUpdate,
  devPrompt,
  downloadReleaseFile,
  extractArchive,
  inspectUpdate,
  installDirectory,
  installFailedPrompt,
  integrityPrompt,
  isReleasePage,
  offlinePrompt,
  packagedExecutableName,
  parseUpdatePreference,
  placeStagedApp,
  planFileContents,
  removeRealDirectory,
  removeUpdateWorkspace,
  restartPrompt,
  serializeUpdatePreference,
  shouldAutoCheck,
  workspaceChild,
  writeExclusiveFile,
} from "../updates.mjs";

const PREFERENCE = "update-check.json";

let getWindow: () => BrowserWindow | null = () => null;
let busy = false;
let announced: string | null = null;
let scheduled = false;

function runtime() {
  const defaultApp = "defaultApp" in process && (process as { defaultApp?: boolean }).defaultApp === true;
  return { packaged: app.isPackaged, defaultApp };
}

function preferenceFile() {
  return join(app.getPath("userData"), PREFERENCE);
}

function readEnabled() {
  try {
    return parseUpdatePreference(readFileSync(preferenceFile(), "utf8")).enabled;
  } catch {
    return true;
  }
}

function writable(dir: string | null): dir is string {
  if (!dir) return false;
  try {
    accessSync(dir, constants.W_OK);
    accessSync(dirname(dir), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function liveWindow() {
  const window = getWindow();
  return window && !window.isDestroyed() ? window : null;
}

function clearProgress() {
  try {
    liveWindow()?.setProgressBar(-1);
  } catch {
    // The window can close while a download is still finishing.
  }
}

async function ask(prompt: { message: string; detail?: string; confirm: string; dismiss: string }) {
  const options = {
    type: "info" as const,
    buttons: [prompt.confirm, prompt.dismiss],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: "Mise à jour",
    message: prompt.message,
    detail: prompt.detail,
  };
  const parent = liveWindow();
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return result.response === 0;
}

async function showMessage(message: string) {
  const options = { type: "info" as const, buttons: ["OK"], title: "Mise à jour", message, noLink: true };
  const parent = liveWindow();
  if (parent) await dialog.showMessageBox(parent, options);
  else await dialog.showMessageBox(options);
}

async function openPage(url: string | null) {
  if (!url || !isReleasePage(url)) return;
  try {
    await shell.openExternal(url);
  } catch (error) {
    console.error("Mise à jour :", error instanceof Error ? error.message : error);
  }
}

function launchHelper(workspace: string, installDir: string, stagedDir: string, backupDir: string) {
  const executableName = packagedExecutableName(process.platform);
  if (!executableName) throw new Error("executable");
  const windows = process.platform === "win32";
  const plan = workspaceChild(workspace, "plan");
  const script = workspaceChild(workspace, windows ? "apply.ps1" : "apply.sh");
  writeExclusiveFile(plan, planFileContents({ pid: process.pid, installDir, stagedDir, backupDir, executableName }), 0o600);
  writeExclusiveFile(script, windows ? APPLY_UPDATE_PS1 : APPLY_UPDATE_SH, 0o700);
  const child = windows
    ? spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, plan], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      })
    : spawn("/bin/sh", [script, plan], { detached: true, stdio: "ignore" });
  child.unref();
}

async function stageUpdate(
  workspace: string,
  info: { tag: string; fileName: string; sha512: string; size: number; version: string },
  installDir: string,
  window: BrowserWindow | null,
) {
  const executableName = packagedExecutableName(process.platform);
  if (!executableName) throw new Error("executable");
  const extracted = workspaceChild(workspace, "staging");
  mkdirSync(extracted);
  const archive = workspaceChild(workspace, info.fileName);
  await downloadReleaseFile({
    tag: info.tag,
    fileName: info.fileName,
    sha512: info.sha512,
    size: info.size,
    dest: archive,
    fetch: globalThis.fetch,
    onProgress: ({ received, total }) => {
      try {
        window?.setProgressBar(total > 0 ? received / total : 0);
      } catch {
        // The window can close during the download.
      }
    },
  });
  extractArchive({ archive, destDir: extracted, platform: process.platform });
  return placeStagedApp({ extractedRoot: extracted, installDir, executableName });
}

async function checkForUpdate({ interactive }: { interactive: boolean }) {
  const flags = runtime();
  if (!canCheck(flags)) {
    if (interactive) await showMessage(devPrompt().message);
    return;
  }
  if (!interactive && !shouldAutoCheck({ ...flags, enabled: readEnabled() })) return;
  if (busy) return;
  busy = true;
  let pageUrl: string | null = null;
  let engaged = false;
  let workspace: string | null = null;
  let stagedDir: string | null = null;
  let handedOff = false;
  try {
    const info = await inspectUpdate({
      platform: process.platform,
      arch: process.arch,
      currentVersion: app.getVersion(),
      fetch: globalThis.fetch,
    });
    if (info.state === "unavailable") {
      if (interactive) await showMessage(offlinePrompt().message);
      return;
    }
    if (info.state === "current") {
      if (interactive) await showMessage(currentPrompt(app.getVersion()).message);
      return;
    }
    pageUrl = info.pageUrl;
    if (!interactive && announced === info.version) return;
    const installDir = installDirectory(process.execPath, process.platform);
    const reason = info.delivery.mode === "link" ? info.delivery.reason : writable(installDir) ? "install" : "not-writable";
    announced = info.version;
    if (!(await ask(describeUpdate({ current: app.getVersion(), next: info.version, reason })))) return;
    engaged = true;
    if (reason !== "install" || !installDir) {
      await openPage(pageUrl);
      return;
    }
    workspace = createUpdateWorkspace(app.getPath("userData"));
    const staged = await stageUpdate(workspace, info, installDir, liveWindow());
    stagedDir = staged.stagedDir;
    if (await ask(restartPrompt(info.version))) {
      launchHelper(workspace, installDir, staged.stagedDir, staged.backupDir);
      handedOff = true;
      app.quit();
    }
  } catch (error) {
    announced = null;
    if (!interactive && !engaged) return;
    if (error instanceof Error && error.message === "integrity") {
      if (await ask(integrityPrompt())) await openPage(pageUrl);
      return;
    }
    if (pageUrl) {
      if (await ask(installFailedPrompt())) await openPage(pageUrl);
      return;
    }
    await showMessage(offlinePrompt().message);
  } finally {
    clearProgress();
    if (!handedOff && stagedDir) {
      try {
        removeRealDirectory(stagedDir);
      } catch (error) {
        console.error("Mise à jour :", error instanceof Error ? error.message : error);
      }
    }
    if (!handedOff && workspace) {
      try {
        removeUpdateWorkspace(workspace);
      } catch (error) {
        console.error("Mise à jour :", error instanceof Error ? error.message : error);
      }
    }
    busy = false;
  }
}

export function bindUpdaterIpc(ipc: IpcMain, isSettings: (event: IpcMainInvokeEvent) => boolean): void {
  ipc.handle("updates:get", (event) => {
    if (!isSettings(event)) throw new Error("Accès refusé.");
    return { enabled: readEnabled(), packaged: canCheck(runtime()) };
  });
  ipc.handle("updates:set", (event, enabled: unknown) => {
    if (!isSettings(event)) throw new Error("Accès refusé.");
    if (typeof enabled !== "boolean") throw new Error("Réglage invalide.");
    const file = preferenceFile();
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, serializeUpdatePreference(enabled), { mode: 0o600 });
    rmSync(file, { force: true });
    renameSync(temporary, file);
    return { enabled, packaged: canCheck(runtime()) };
  });
}

export function startUpdater(window: () => BrowserWindow | null): void {
  getWindow = window;
  if (scheduled || !canCheck(runtime())) return;
  scheduled = true;
  setTimeout(() => void checkForUpdate({ interactive: false }), INITIAL_CHECK_DELAY_MS).unref();
  setInterval(() => void checkForUpdate({ interactive: false }), CHECK_INTERVAL_MS).unref();
}

export function updateMenuItem(): MenuItemConstructorOptions {
  return { label: "Vérifier les mises à jour…", click: () => void checkForUpdate({ interactive: true }) };
}
