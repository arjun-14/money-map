// Cuts the recorded demo into its steps, speeds each one up to fit its spoken line, and joins them.
// Run after `RECORD=1 npm run demo`.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, "..", "results", "demo");
const out = path.join(here, "..", "..", "..", "docs", "media", "money-map-demo.mp4");
const PAUSE = 0.7; // silence after each line

const { video, steps } = JSON.parse(readFileSync(path.join(work, "timeline.json"), "utf8"));
const ffmpeg = (args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
const duration = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));

const parts = steps.map(({ id, start, end }) => {
  const voice = path.join(work, `${id}.aiff`);
  const length = duration(voice) + PAUSE;
  // A step longer than its line is played faster; a shorter one holds its last frame.
  const speed = Math.max(1, (end - start) / length);
  const part = path.join(work, `${id}.mp4`);
  ffmpeg([
    "-ss", String(start), "-t", String(end - start), "-i", video,
    "-i", voice,
    "-filter_complex",
    `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30,tpad=stop_mode=clone:stop_duration=${length},format=yuv420p[v];[1:a]apad,aresample=48000[a]`,
    "-map", "[v]", "-map", "[a]", "-t", String(length),
    "-c:v", "libx264", "-crf", "22", "-c:a", "aac", "-ac", "2", part,
  ]);
  console.log(`${id}: ${(end - start).toFixed(0)} s shown in ${length.toFixed(1)} s (${speed.toFixed(1)}x)`);
  return part;
});

mkdirSync(path.dirname(out), { recursive: true });
const list = path.join(work, "parts.txt");
writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n"));
ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
console.log(`${out}: ${duration(out).toFixed(0)} s`);
