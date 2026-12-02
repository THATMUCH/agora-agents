// Ce que les tests (et d'autres programmes) peuvent utiliser du salon local.
export { startServer, DEFAULT_PORT } from "./server.js";
export { DocDb } from "./db.js";
export { Forbidden, readForUi, writeForUi } from "./uiApi.js";
export { Settings } from "./settings.js";
export { cleanSettings } from "./providers.js";
export { complete } from "../../functions/src/ai.js";
export { Sessions, claudeKind, readableError, SERVER as SESSION_SERVER } from "./sessions.js";
export { startTunnel, findProgram } from "./tunnel.js";
export { Guide, asksForAgent, parseAi } from "./guide.js";
export { applySharedChange, emptyBoard, writeNote } from "../../functions/src/sharedBoard.js";
export { Terminal, TERMINAL_LIMITS } from "./terminal.js";
export { ExtraPath, MAX_EXTRA_PATH_DIRS } from "./extraPath.js";
export { checkCommand, commandEnv, extraPathDir, folderWithin, outputForBot, safeOutput, sanitizePath, escapeCommandText } from "./terminalRules.js";
export { ARM_MS, isFromPanel, PanelController } from "./panelLogic.js";
export { commandFeatureEnabled, mayRunStatus, safeJsonStringify } from "../../functions/src/terminalSecurity.js";
export { logLine } from "./botCommands.js";
export { commandLogLine } from "../../src/data/commandLog.js";
