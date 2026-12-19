// Amber Courier entry packager.
//
// Copies the static game and its screenshots into the output directory
// (MAKEFUN_OUTPUT_DIR, or /output on the grader) and writes the dossier
// the scorer recomputes from those exact bytes. The output directory is
// a bind mount on the grader, so it is only ever created and filled —
// never removed.

import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, "game"), join(outputDir, "game"), { recursive: true });
cpSync(join(repoRoot, "screenshots"), join(outputDir, "screenshots"), {
  recursive: true,
});

const dossier = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(outputDir, "dossier.json"), dossier);

console.log(`Amber Courier packed into ${outputDir}`);
console.log(`dossier.json: ${dossier.length} bytes`);
