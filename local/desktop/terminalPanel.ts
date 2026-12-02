/**
 * Le panneau des commandes : une vue à part, à droite du salon, avec son propre pont, sa propre session (rien n'est
 * gardé) et une page fournie avec l'application. La page du salon n'a aucun accès à cette vue.
 */
import { app, dialog, ipcMain, session, WebContentsView, type BaseWindow, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isFromPanel, PanelController, type PanelBot } from "../server/panelLogic.js";
import type { ExtraPath } from "../server/extraPath.js";
import type { Terminal } from "../server/terminal.js";

const PAGE = join(__dirname, "terminal.html");
const MAX_WIDTH = 440;
/** La sortie arrive par petits morceaux : la page est prévenue au plus à ce rythme. */
const REFRESH_MS = 150;

export interface TerminalPanelOptions {
  terminal: Terminal;
  extraPath: ExtraPath;
  bots: () => Promise<PanelBot[]>;
  /** La fenêtre principale ; avec `open`, elle est créée ou montrée sans prendre le clavier. */
  window: () => BaseWindow | null;
  open: () => BaseWindow | null;
  /** La place du panneau a changé : la fenêtre redispose ses vues. */
  layout: () => void;
}

export class TerminalPanel {
  private view: WebContentsView | null = null;
  private owner: BaseWindow | null = null;
  private controller: PanelController;
  private refresh: NodeJS.Timeout | null = null;
  private announced = new Set<string>();

  constructor(private options: TerminalPanelOptions) {
    this.controller = new PanelController({
      terminal: options.terminal,
      bots: options.bots,
      extraPath: options.extraPath,
      pickPathFolder: async () => {
        const parent = options.window();
        const request = { title: "Dossier d'outils pour les commandes", message: "Les commandes des bots pourront lancer les programmes de ce dossier (par exemple celui de node ou de npm).", buttonLabel: "Ajouter ce dossier", properties: ["openDirectory" as const] };
        const chosen = parent ? await dialog.showOpenDialog(parent, request) : await dialog.showOpenDialog(request);
        return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
      },
      pickFolder: async (botName) => {
        const parent = options.window();
        const request = { title: `Dossier de travail de ${botName}`, message: `Choisis le dossier où ${botName} peut proposer des commandes.`, buttonLabel: "Autoriser ce dossier", properties: ["openDirectory" as const] };
        const chosen = parent ? await dialog.showOpenDialog(parent, request) : await dialog.showOpenDialog(request);
        return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
      },
    });
    ipcMain.handle("terminal:state", (event) => (this.check(event), this.controller.state()));
    ipcMain.handle("terminal:act", (event, action: unknown, id: unknown) => (this.check(event), this.controller.act(String(action), String(id))));
    ipcMain.handle("terminal:hide", (event) => (this.check(event), this.hide()));
    options.terminal.onChange(() => this.changed());
  }

  private check(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    const sender = { samePanel: !!this.view && event.sender === this.view.webContents, mainFrame: !!frame && frame === event.sender.mainFrame, url: frame?.url ?? "" };
    if (!isFromPanel(sender, pathToFileURL(PAGE).href)) throw new Error("Accès refusé.");
  }

  /** Une nouvelle proposition ouvre le panneau, sans déplacer le clavier. */
  private changed() {
    const fresh = this.options.terminal.list().filter((c) => c.status === "pending" && !this.announced.has(c.id));
    if (fresh.length > 0) {
      fresh.forEach((c) => this.announced.add(c.id));
      this.show();
      app.dock?.bounce();
    }
    this.refresh ??= setTimeout(() => {
      this.refresh = null;
      this.notify();
    }, REFRESH_MS);
  }

  private notify() {
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.send("terminal:changed");
  }

  private create(): WebContentsView {
    const own = session.fromPartition("terminal");
    own.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    const view = new WebContentsView({
      webPreferences: { preload: join(__dirname, "preload-terminal.cjs"), session: own, contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false },
    });
    view.webContents.on("will-navigate", (e) => e.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void view.webContents.loadFile(PAGE);
    return view;
  }

  show() {
    const window = this.options.window() ?? this.options.open();
    if (!window) return;
    if (this.owner !== window) {
      this.view = this.create();
      this.owner = window;
      window.contentView.addChildView(this.view);
      window.once("closed", () => this.closed(window));
      this.controller.hidden();
    }
    this.view!.setVisible(true);
    if (!this.controller.visible) {
      this.controller.shown();
      this.notify();
    }
    this.options.layout();
  }

  hide() {
    this.view?.setVisible(false);
    this.controller.hidden();
    this.options.layout();
  }

  toggle() {
    if (this.controller.visible) this.hide();
    else this.show();
  }

  /** Place le panneau à droite et rend la largeur qui reste au salon. */
  place(width: number, height: number): number {
    if (!this.view || !this.controller.visible) return width;
    const panel = Math.min(MAX_WIDTH, Math.floor(width * 0.45));
    this.view.setBounds({ x: width - panel, y: 0, width: panel, height });
    return width - panel;
  }

  private closed(window: BaseWindow) {
    if (this.owner !== window) return;
    // Les vues d'une fenêtre fermée ne se détruisent pas seules.
    this.view?.webContents.close();
    this.view = null;
    this.owner = null;
    this.controller.hidden();
  }
}
