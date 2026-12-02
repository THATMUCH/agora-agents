/**
 * L'application de bureau : elle démarre le salon sur cette machine, l'affiche dans sa fenêtre, garde la clé d'IA dans le
 * trousseau du système et lance les bots que tu réveilles. Aucun compte, aucun service hébergé.
 */
import { app, BaseWindow, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage, session, shell, utilityProcess, WebContentsView, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type UtilityProcess } from "electron";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_PORT, startServer, type LocalServer } from "../server/server.js";
import type { SettingsInput } from "../server/settings.js";
import { Terminal } from "../server/terminal.js";
import { ExtraPath } from "../server/extraPath.js";
import { sanitizePath } from "../server/terminalRules.js";
import { TerminalPanel } from "./terminalPanel.js";
import { bindUpdaterIpc, startUpdater, updateMenuItem } from "./updater.js";
import { Connect, type CopyTarget } from "./wizard.js";

const NAME = "Agora Agents";
const SETTINGS_PAGE = join(__dirname, "settings.html");
const CONNECT_PAGE = join(__dirname, "connect.html");

let server: LocalServer | null = null;
let main: BaseWindow | null = null;
/** La page du salon, dans la fenêtre principale. Elle n'a aucun pont vers l'application. */
let room: WebContentsView | null = null;
let terminal: Terminal | null = null;
let panel: TerminalPanel | null = null;
let settingsWindow: BrowserWindow | null = null;
let launcher: UtilityProcess | null = null;
let connect: Connect | null = null;
let connectWindow: BrowserWindow | null = null;

app.setName(NAME);
if (process.env.AGORA_DATA_DIR) app.setPath("userData", process.env.AGORA_DATA_DIR);

const openOutside = (url: string) => {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
};

/** Le salon occupe la fenêtre ; le panneau des commandes, quand il est ouvert, prend la droite. */
function layout() {
  if (!main || !room) return;
  const { width, height } = main.getContentBounds();
  room.setBounds({ x: 0, y: 0, width: panel?.place(width, height) ?? width, height });
}

function createMain(): BaseWindow {
  const window = new BaseWindow({ width: 1320, height: 860, minWidth: 820, minHeight: 560, title: NAME, show: false, backgroundColor: "#ffffff" });
  const view = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  main = window;
  room = view;
  window.contentView.addChildView(view);
  window.on("resize", layout);
  window.on("closed", () => {
    // Les vues d'une fenêtre fermée ne se détruisent pas seules.
    view.webContents.close();
    if (main === window) main = room = null;
  });
  view.webContents.setWindowOpenHandler(({ url: target }) => {
    openOutside(target);
    return { action: "deny" };
  });
  // La fenêtre ne quitte jamais le salon. Le retour d'une autorisation (adresse du bot) part dans le navigateur.
  const keepHome = (event: { preventDefault(): void }, target: string) => {
    if (new URL(target).origin === server!.origin) return;
    event.preventDefault();
    openOutside(target);
    void view.webContents.loadURL(server!.origin);
  };
  view.webContents.on("will-navigate", keepHome);
  view.webContents.on("will-redirect", keepHome);
  layout();
  return window;
}

function showMain(url?: string) {
  if (!server) return;
  if (!main) {
    createMain();
    url ??= server.origin;
  }
  if (url) void room!.webContents.loadURL(url);
  if (main!.isMinimized()) main!.restore();
  main!.show();
  main!.focus();
  room!.webContents.focus();
}

/** Ouvre la fenêtre (ou la montre) sans prendre le clavier : pour une proposition de commande. */
function showQuietly(): BaseWindow | null {
  if (!server) return null;
  if (!main) {
    createMain();
    void room!.webContents.loadURL(server.origin);
  }
  if (!main!.isVisible()) main!.showInactive();
  return main;
}

/** Un bot demande à se connecter : l'application passe devant le navigateur pour qu'on voie la demande. */
function showAuthorization(url: string) {
  showMain(url);
  if (process.platform === "darwin") app.focus({ steal: true });
}

function showSettings() {
  if (settingsWindow) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 560,
    height: 760,
    title: "Réglages de l'IA",
    ...(main ? { parent: main } : {}),
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsWindow.on("closed", () => (settingsWindow = null));
  settingsWindow.webContents.on("will-navigate", (e) => e.preventDefault());
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void settingsWindow.loadFile(SETTINGS_PAGE);
}

/** Une fenêtre fournie avec l'application, enfermée sur sa page. */
function localWindow(page: string, preload: string, title: string, size: { width: number; height: number }) {
  const window = new BrowserWindow({ ...size, title, webPreferences: { preload: join(__dirname, preload), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  window.webContents.on("will-navigate", (e) => e.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void window.loadFile(page);
  return window;
}

function showConnect() {
  if (connectWindow) return connectWindow.focus();
  connectWindow = localWindow(CONNECT_PAGE, "preload-connect.cjs", "Connecter une IA", { width: 620, height: 760 });
  connectWindow.on("closed", () => (connectWindow = null));
}

/** Les actions de la fenêtre « Connecter une IA », et elles seules. */
function connectAction(event: IpcMainInvokeEvent, action: string, ...args: unknown[]) {
  if (event.senderFrame?.url !== pathToFileURL(CONNECT_PAGE).href || !connect) throw new Error("Accès refusé.");
  const text = (i: number) => String(args[i] ?? "");
  switch (action) {
    case "state":
      return connect.state();
    case "start":
      return connect.start(text(0), text(1));
    case "stop":
      return connect.stop(text(0));
    case "museLogin":
      return connect.museLogin();
    case "museOpenLogin":
      return connect.museOpenLogin();
    case "tunnel":
      return connect.setTunnel(args[0] === true);
    case "prepareGrok":
      return connect.prepareGrok(text(0), text(1));
    case "copy":
      return connect.copy(text(0) as CopyTarget);
    default:
      throw new Error("Action inconnue.");
  }
}

/** Seul l'écran de réglages fourni avec l'application peut lire ou changer les réglages. */
function fromSettings<T>(handler: (input: SettingsInput) => T) {
  return (event: IpcMainInvokeEvent, input: SettingsInput) => {
    if (event.senderFrame?.url !== pathToFileURL(SETTINGS_PAGE).href) throw new Error("Accès refusé.");
    return handler(input);
  };
}

/** Les applications lancées depuis le Finder n'ont pas le PATH du terminal : sans lui, « claude » ou « muse » sont introuvables. */
function shellPath(): string {
  const current = process.env.PATH ?? "";
  if (process.platform === "win32") return current;
  try {
    const out = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "__PATH__%s" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return out.split("__PATH__")[1]?.trim() || current;
  } catch {
    return current;
  }
}

/** Le lanceur de bots ne démarre que si tu as écrit les commandes de tes bots dans son fichier de configuration. */
async function startLauncher() {
  const config = process.env.SALON_LAUNCHER_CONFIG || join(homedir(), ".salon-launcher.json");
  if (!server || !existsSync(config)) return;
  try {
    const bots = Object.keys(JSON.parse(readFileSync(config, "utf8")).bots ?? {});
    if (bots.length === 0) return;
  } catch {
    console.error("Lanceur : fichier de configuration illisible.");
    return;
  }
  const token = await server.launcherToken();
  launcher = utilityProcess.fork(join(__dirname, "launcher.mjs"), [], {
    serviceName: "Lanceur de bots",
    env: { ...process.env, PATH: shellPath(), SALON_LAUNCHER_CONFIG: config, SALON_LAUNCHER_URL: server.origin, SALON_LAUNCHER_TOKEN: token },
  });
  launcher.on("exit", () => (launcher = null));
}

function buildMenu() {
  const mac = process.platform === "darwin";
  const settingsItem: MenuItemConstructorOptions = { label: "Réglages de l'IA…", accelerator: "CmdOrCtrl+,", click: showSettings };
  const connectItem: MenuItemConstructorOptions = { label: "Connecter une IA…", accelerator: "CmdOrCtrl+J", click: showConnect };
  const updateItem = updateMenuItem();
  const terminalItem: MenuItemConstructorOptions[] = panel
    ? [{ label: "Commandes des bots", accelerator: "CmdOrCtrl+Shift+T", click: () => (showMain(), panel!.toggle()) }]
    : [];
  // La fenêtre principale contient des vues : les actions d'affichage visent la page du salon.
  const zoom = (step: number) => room?.webContents.setZoomLevel(step === 0 ? 0 : room.webContents.getZoomLevel() + step);
  const viewMenu: MenuItemConstructorOptions = {
    label: "Affichage",
    submenu: [
      { label: "Recharger le salon", accelerator: "CmdOrCtrl+R", click: () => room?.webContents.reload() },
      { label: "Agrandir", accelerator: "CmdOrCtrl+Plus", click: () => void zoom(0.5) },
      { label: "Réduire", accelerator: "CmdOrCtrl+-", click: () => void zoom(-0.5) },
      { label: "Taille normale", click: () => void zoom(0) },
      { type: "separator" },
      { role: "togglefullscreen" },
      { label: "Outils de développement", accelerator: mac ? "Alt+Cmd+I" : "Ctrl+Shift+I", click: () => room?.webContents.toggleDevTools() },
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: NAME, submenu: [{ role: "about" }, { type: "separator" }, connectItem, settingsItem, updateItem, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, { role: "quit" }] } as MenuItemConstructorOptions] : []),
    {
      label: "Salon",
      submenu: [
        { label: "Ouvrir le salon", accelerator: "CmdOrCtrl+0", click: () => showMain(server?.origin) },
        ...terminalItem,
        ...(mac ? [{ ...connectItem, accelerator: undefined }] : [connectItem, settingsItem, updateItem]),
        { label: "Ouvrir le dossier des données", click: () => void shell.openPath(app.getPath("userData")) },
        { type: "separator" },
        mac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    viewMenu,
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  // Rien ne touche au trousseau tant que le salon n'est pas affiché, et jamais de façon bloquante.
  const ready = async () => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("trousseau indisponible");
  };
  const box = {
    encrypt: async (plain: string) => (await ready(), (await safeStorage.encryptStringAsync(plain)).toString("base64")),
    decrypt: async (sealed: string) => (await ready(), (await safeStorage.decryptStringAsync(Buffer.from(sealed, "base64"))).result),
  };
  const port = Number(process.env.AGORA_PORT) || DEFAULT_PORT;
  // Les commandes des bots (docs/TERMINAL.md). Pas proposées sous Windows. Le PATH est une liste fixe de dossiers système.
  let commandPath: string | null = null;
  const extraPath = new ExtraPath();
  terminal = new Terminal({ env: process.env, path: () => (commandPath ??= sanitizePath(shellPath())), extraPath: () => extraPath.list() });
  try {
    server = await startServer({ dataDir: app.getPath("userData"), uiDir: join(__dirname, "ui"), port, secretBox: box, onAuthorizeRequest: showAuthorization, terminal,
      // « @orchestrateur ajoute un agent » : les actions passent par le même chemin que la fenêtre « Connecter une IA ».
      guide: {
        installed: (ai) => connect!.installed(ai),
        startClaude: (name) => connect!.startFromGuide(name),
        prepareGrok: (name, role) => connect!.prepareGrokFromGuide(name, role),
        openWindow: (ai) => {
          showConnect();
          connect!.show(ai);
        },
      },
    });
  } catch (e) {
    const busy = (e as NodeJS.ErrnoException).code === "EADDRINUSE";
    dialog.showErrorBox(NAME, busy ? `Le port ${port} est déjà utilisé sur cet ordinateur. Ferme l'autre programme (ou l'autre salon) puis relance.` : `Le salon n'a pas pu démarrer : ${(e as Error).message}`);
    app.quit();
    return;
  }
  // Seule la fenêtre de l'application reçoit le laissez-passer de l'interface.
  await session.defaultSession.cookies.set({ url: server.origin, name: server.cookieName, value: server.uiToken, httpOnly: true, sameSite: "strict" });
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === "clipboard-sanitized-write"));

  ipcMain.handle("settings:get", fromSettings(() => server!.settings.view()));
  ipcMain.handle("settings:save", fromSettings((input) => server!.settings.save(input)));
  ipcMain.handle("settings:test", fromSettings((input) => server!.settings.test(input)));
  bindUpdaterIpc(ipcMain, (event) => event.senderFrame?.url === pathToFileURL(SETTINGS_PAGE).href);

  connect = new Connect({
    server,
    dataDir: app.getPath("userData"),
    path: shellPath,
    copy: (value) => clipboard.writeText(value),
    openUrl: openOutside,
    changed: () => connectWindow?.webContents.send("connect:changed"),
  });
  ipcMain.handle("connect", connectAction);

  if (terminal.available) {
    panel = new TerminalPanel({ terminal, extraPath, bots: () => server!.agents.localBots(), window: () => main, open: showQuietly, layout });
  }

  buildMenu();
  showMain();
  startUpdater(() => main);
  // Sans clé utilisable (aucune, ou accès refusé), on ouvre les réglages.
  void server.settings.unlock().then((ok) => ok || showSettings());
  await startLauncher().catch((e) => console.error("Lanceur :", e.message));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => showMain());
  app.on("activate", () => showMain());
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit(); // sur Mac, le salon continue : les bots restent connectés
  });
  // Avant de partir : les écoutes s'arrêtent, leurs jetons sont retirés, l'accès Internet se ferme.
  let leaving = false;
  app.on("will-quit", (event) => {
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    launcher?.kill();
    terminal?.close();
    const done = (async () => {
      await connect?.close();
      await server?.close();
      server = null;
    })().catch((e) => console.error("Fermeture :", e));
    // Sortie franche une fois le ménage fait (ou après 4 s) : redemander « quitter » ne suffit pas toujours.
    void Promise.race([done, new Promise((r) => setTimeout(r, 4000))]).then(() => app.exit(0));
  });
  void app.whenReady().then(start);
}
