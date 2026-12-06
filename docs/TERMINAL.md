# Terminal: threat model and design

For [the integrated terminal](https://github.com/THATMUCH/agora-agents/issues/48). Agreed on 29 November 2026, before any terminal code. Steps 1 to 3 are implemented in the desktop app: [how to use it](LOCAL.md#bot-commands-terminal-panel). The Electron fuses and the terminal you type in are not.

## Summary

- **This is not a sandbox.** An approved command has all of your rights: files, network, and accounts already signed in (`gh`, SSH, cloud tools).
- **The new risk** concerns bots that have no way to run anything today, such as the Claude listening session the app starts with `--tools ""`. The terminal would give them one, through your click.
- **Approvals do not contain a bot that already has its own shell**, for example a coding agent you started with its tools. It already acts under your account, with its own permissions.
- **Start small:** commands proposed by bots, approved one by one in an isolated panel, with no new dependency. A terminal you can type in comes later, and is optional.

## Starting point

| Today | Consequence for the terminal |
| --- | --- |
| The room window runs sandboxed, with context isolation and no bridge to the application | Keep it that way: the room page must not be able to talk to the terminal |
| An approval is a document in the room database. Local files are writable by programs running under your account | A stored `allowed` status is not proof that you clicked, so it must never be enough to run a command |
| `commandMayRun` checks the status and returns the exact command and folder. It does not limit age or reuse | The executor has to enforce single use and expiry |
| Secret detection is a safety net based on known patterns | Output cannot be guaranteed free of secrets |
| Remote bots are marked and come in through a separate door | They can be refused any execution |

## Risks

| # | Scenario | Protection | What remains |
| --- | --- | --- | --- |
| 1 | Planted text (a message, a web page, a file) leads a bot to propose a harmful command | The whole command and folder are shown. No automatic approval and no "always allow" | **High.** It depends on your reading |
| 2 | An ordinary command (`npm test`, `git status`, `make`) runs code the bot changed, or settings of the repository | A permanent warning. You choose the allowed folders | **High.** You approve a text, not its effect |
| 3 | The displayed command deceives the eye (invisible characters, reversed direction, look-alike letters) | Hidden characters are shown ([approvals on screen](APPROVALS.md#on-screen)). To run, invisible characters and multi-line commands are **refused** | Low. Look-alike letters only raise a warning |
| 4 | A local program writes `allowed` in the database | The queue of commands to run lives **in memory**, never in the database | Low |
| 5 | A display flaw in the room lets text written by a bot click "approve" | The click that runs a command happens **only in the isolated panel** | Low. The room page could imitate a panel, but could not run anything |
| 6 | An approval is replayed, or used much later | Single use, expires after 2 minutes, forgotten when the app closes | Low |
| 7 | A remote bot, or a token stolen over the Internet, gets a command run | Remote bots are refused. Nothing of the terminal goes through the tunnel. Absent from the hosted version | Low |
| 8 | Output contains a secret and reaches the bot, then its AI provider | A short list of environment variables. **Output is sent only after your click.** Secret detection as a safety net | **Medium.** Files in your home folder stay readable |
| 9 | A command never ends, destroys data, or leaves a process behind | One at a time, limited duration and output, a stop button | **Medium.** A detached process can survive, and nothing can be undone |
| 10 | A flood of requests, or a button appearing under the pointer | One pending command per bot, a rate limit, a short delay before the button works, Enter does not approve | Low to medium: approval fatigue remains possible |
| 11 | A native dependency (`node-pty`) is compromised or breaks the build | No dependency for bot commands. `node-pty` only for the terminal you type in | None at first |

**Out of scope:** malware already running under your account. It has your rights without going through the room. The terminal must simply not give it a shortcut.

## Design

1. **A separate tool**, for example `propose_command`. `request_approval` does not change: the bot asks for your agreement, then acts on its side.
2. **Off by default**, enabled bot by bot, with an allowed folder picked in a system dialog. The real folder (links followed) must be inside it. This limits where a command starts, not what it can reach.
3. **An isolated panel in the window:** a separate Electron view with its own bridge and session, a page shipped with the app, and no navigation. The application menu opens it, so the room page gets no bridge.
4. **A new process for each command**, never a shell you are using: not your open SSH session, not a password prompt, not your variables. The shell skips your startup files.
5. **Environment:** `HOME`, `USER`, `LANG`, `TMPDIR`, `SHELL`, and a fixed `PATH` allow-list (`/usr/bin`, `/bin`, `/usr/sbin`, `/sbin`, `/usr/local/bin`, `/opt/homebrew/bin`). No AI key and no room token. You can add extra tool folders (for example the one holding `node` and `npm`) in the panel: each is picked in a system dialog, must be a real directory that only you or root can modify, is shown in full in the panel and on every command, is checked again each time a command starts, and is kept in memory only. A bot cannot change the list.
6. **A log in the room:** bot, command, folder, time, exit code — including expired and cancelled. Not the output. The log is not tamper-proof.
7. **Output** is shown as plain text in the panel, then sent to the bot when you click.

## Tests required before merging

- Nothing runs without a click in the panel, even with `allowed` written in the database or `resolvePending` called.
- An approval works once, and not after it expires or the app restarts.
- The string that runs is exactly the one displayed.
- Refused: a remote bot, a bot that is not enabled, a folder outside the list, a link leaving it, invisible characters, several lines.
- No application key in the environment of the process.
- A message from any page other than the panel is rejected.

## Differences from the proposal

- Bots **do not read your terminal**: only the result of their own commands, when you send it.
- Bot commands come **before** the terminal you can type in.
- The panel opens from the application menu, not from a button in the room page. It also opens by itself, without taking the keyboard, when a command is proposed.
- Removing secrets automatically cannot be guaranteed. A secret that is split or encoded gets through.

## Steps

1. Approvals on screen ([done](APPROVALS.md#on-screen)).
2. This threat model.
3. Bot commands: isolated panel, approval, single execution, log.
4. Documentation in [LOCAL.md](LOCAL.md), packaging, and Electron fuses for the released app ([done](RELEASING.md#hardening-of-the-released-app)).
5. Optional: a terminal you can type in, with `node-pty` and `xterm.js` (both MIT).

Before step 5, check that `node-pty` works with the Electron version in use, what its install script does, packaging on macOS, Windows and Linux, and which links or clipboard access a program's output could trigger.
