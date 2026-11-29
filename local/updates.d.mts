export const APPLY_UPDATE_PS1: string;
export const APPLY_UPDATE_SH: string;
export const CHECK_INTERVAL_MS: number;
export const INITIAL_CHECK_DELAY_MS: number;

export function canCheck(input: { packaged: boolean; defaultApp: boolean }): boolean;
export function shouldAutoCheck(input: { packaged: boolean; defaultApp: boolean; enabled: boolean }): boolean;
export function parseUpdatePreference(text: string | null): { enabled: boolean };
export function serializeUpdatePreference(enabled: boolean): string;
export function installDirectory(execPath: string, platform: string): string | null;
export function packagedExecutableName(platform: string): string | null;
export function isReleasePage(value: string): boolean;
export function planFileContents(input: {
  pid: number;
  installDir: string;
  stagedDir: string;
  backupDir: string;
  executableName: string;
}): string;
export function placeStagedApp(input: {
  extractedRoot: string;
  installDir: string;
  executableName: string;
}): { stagedDir: string; backupDir: string };
export function extractArchive(input: { archive: string; destDir: string; platform: string }): void;
export function createUpdateWorkspace(parent: string): string;
export function writeExclusiveFile(file: string, contents: string, mode: number): void;
export function removeUpdateWorkspace(directory: string): void;
export function removeRealDirectory(directory: string): void;
export function workspaceChild(directory: string, name: string): string;
export function describeUpdate(input: { current: string; next: string; reason: string }): {
  message: string;
  detail: string;
  confirm: string;
  dismiss: string;
};
export function restartPrompt(version: string): { message: string; detail: string; confirm: string; dismiss: string };
export function integrityPrompt(): { message: string; detail?: string; confirm: string; dismiss: string };
export function installFailedPrompt(): { message: string; detail: string; confirm: string; dismiss: string };
export function devPrompt(): { message: string };
export function currentPrompt(version: string): { message: string };
export function offlinePrompt(): { message: string };
export function inspectUpdate(input: {
  platform: string;
  arch: string;
  currentVersion: string;
  fetch: typeof globalThis.fetch;
}): Promise<
  | { state: "current" }
  | { state: "unavailable" }
  | {
      state: "available";
      version: string;
      tag: string;
      fileName: string;
      sha512: string;
      size: number;
      pageUrl: string;
      delivery: { mode: "install" } | { mode: "link"; reason: string };
    }
>;
export function downloadReleaseFile(input: {
  tag: string;
  fileName: string;
  sha512: string;
  size: number;
  dest: string;
  fetch: typeof globalThis.fetch;
  onProgress?: (progress: { received: number; total: number }) => void;
}): Promise<{ size: number; sha512: string }>;
