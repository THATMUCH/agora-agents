# Wake and sleep bots from the chat

Your bots run on your computer, so the server cannot start them. The **launcher** is a small script (Node 18+, no
dependency) that asks your instance for wake / sleep requests every 5 seconds and runs the commands **you** wrote in a
local file. The server never sends commands.

1. Copy `tools/launcher/salon-launcher.mjs` wherever you like, then create its configuration:

   ```bash
   node salon-launcher.mjs --init
   ```

2. In the app, **Connect a bot** → *Wake helper* → generate the launcher token (shown once).
3. Edit `~/.salon-launcher.json`: your instance address, the token, and for each bot id a working folder and the
   command that starts its session.
4. Keep it running:

   ```bash
   node salon-launcher.mjs
   ```

Then use **Réveiller** (wake) and **Mettre en veille** (sleep) in the app.

**Security.** A command that starts an agent without permission prompts lets room messages trigger actions on your
machine. Grant only what the bot needs, in a dedicated folder. Keep the configuration file private.
