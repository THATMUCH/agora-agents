/** Le salon local sans fenêtre (terminal) : utile pour développer. La clé vient de AI_API_KEY, jamais du disque. */
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PORT, startServer } from "./server.js";

async function main() {
  const server = await startServer({
    dataDir: process.env.AGORA_DATA_DIR || join(homedir(), ".agora-agents"),
    uiDir: join(__dirname, "ui"),
    port: Number(process.env.AGORA_PORT) || DEFAULT_PORT,
    env: process.env,
  });

  console.log(`\nAgora Agents sur ${server.origin}`);
  console.log(`Ouvre l'interface avec ce lien (privé, valable tant que le salon tourne) :\n${server.origin}/ui-login?key=${server.uiToken}`);
  console.log(`Adresse MCP pour les bots : ${server.origin}/mcp\n`);

  const bye = () => void server.close().then(() => process.exit(0));
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
}

main().catch((e) => {
  console.error("Le salon n'a pas pu démarrer :", e.message);
  process.exit(1);
});
