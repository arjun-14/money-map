// Cuts the recorded demo into its steps, speeds each one up to fit its spoken line, and joins them.
// Run after `RECORD=1 npm run demo`. Uses the lines from `npm run demo:voice` when they are there, else this Mac's.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, "..", "results", "demo");
const out = path.join(here, "..", "..", "..", "docs", "media", "money-map-demo.mp4");
const PAUSE = 0.7; // silence after each line; every line is also brought to the same loudness
// A step rests on its finished screen from these words on, while the end of its line reads the numbers there.
const REST_FROM = { play: "A year later" };
const lines = JSON.parse(readFileSync(path.join(here, "narration.json"), "utf8"));

const { video, steps } = JSON.parse(readFileSync(path.join(work, "timeline.json"), "utf8"));
const ffmpeg = (args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
const duration = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));

const parts = steps.map(({ id, start, end }) => {
  const spoken = path.join(work, "voice", `${id}.mp3`);
  const voice = existsSync(spoken) ? spoken : path.join(work, `${id}.aiff`);
  const length = duration(voice) + PAUSE;
  // The voice's pace is even enough that a share of the words is that share of the time.
  const said = REST_FROM[id] ? lines[id].slice(lines[id].indexOf(REST_FROM[id])).length / lines[id].length : 0;
  const rest = said * length;
  const moving = length - rest;
  // A step longer than its line is played faster; a shorter one holds its last frame.
  const speed = Math.max(1, (end - start) / moving);
  const part = path.join(work, `${id}.mp4`);
  const finished = path.join(work, `${id}.png`);
  // Taken on its own: speeding a step up can drop the few frames in which it was finished.
  if (rest) ffmpeg(["-i", video, "-ss", String(end - 0.15), "-frames:v", "1", finished]);
  const play = `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30,tpad=stop_mode=clone:stop_duration=${moving},trim=duration=${moving},format=yuv420p`;
  ffmpeg([
    "-ss", String(start), "-t", String(end - start), "-i", video,
    "-i", voice,
    ...(rest ? ["-loop", "1", "-framerate", "30", "-t", String(rest), "-i", finished] : []),
    "-filter_complex",
    (rest ? `${play}[m];[2:v]format=yuv420p[r];[m][r]concat=n=2:v=1:a=0[v]` : `${play}[v]`) + ";[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,apad,aresample=48000[a]",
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
