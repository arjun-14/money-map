import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const NARRATION: Record<string, string> = JSON.parse(readFileSync(path.join(__dirname, "narration.json"), "utf8"));

/** Where the demo leaves its recording, timeline and voice. Outside the test output folder, which every run empties. */
export const DEMO_DIR = path.join(__dirname, "..", "results", "demo");

/**
 * How long each line takes to say. A line `npm run demo:voice` has already spoken is measured as it is, so a film
 * is paced to the voice it will carry. The rest are spoken by this Mac, which sends nothing anywhere.
 */
export function speak(voice = process.env.VOICE ?? "Samantha"): Record<string, { file: string; seconds: number }> {
  mkdirSync(DEMO_DIR, { recursive: true });
  return Object.fromEntries(
    Object.entries(NARRATION).map(([id, text]) => {
      const spoken = path.join(DEMO_DIR, "voice", `${id}.mp3`);
      const file = existsSync(spoken) ? spoken : path.join(DEMO_DIR, `${id}.aiff`);
      if (file !== spoken) execFileSync("say", ["-v", voice, "-o", file, text]);
      const seconds = Number(
        execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }),
      );
      return [id, { file, seconds }];
    }),
  );
}
