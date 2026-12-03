// Reads narration.json aloud with Deepgram, for the backup video. Only those lines are sent to the service.
// Needs DEEPGRAM_API_KEY in .env. `DEEPGRAM_VOICE=aura-2-apollo-en` picks another of its voices.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "results", "demo", "voice");
const env = path.join(here, "..", "..", "..", ".env");
if (existsSync(env)) process.loadEnvFile(env);

const key = process.env.DEEPGRAM_API_KEY;
if (!key) throw new Error("Add DEEPGRAM_API_KEY to .env first.");
const voice = process.env.DEEPGRAM_VOICE || "aura-2-thalia-en";

const lines = Object.entries(JSON.parse(readFileSync(path.join(here, "narration.json"), "utf8")));
mkdirSync(out, { recursive: true });
for (const [id, text] of lines) {
  const res = await fetch(`https://api.deepgram.com/v1/speak?model=${voice}&encoding=mp3`, {
    method: "POST",
    headers: { authorization: `Token ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Deepgram answered ${res.status}: ${await res.text()}`);
  writeFileSync(path.join(out, `${id}.mp3`), Buffer.from(await res.arrayBuffer()));
  console.log(`${id}: spoken by ${voice}`);
}
