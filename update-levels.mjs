import { readdir, writeFile } from "node:fs/promises";

const images = (await readdir(new URL("./img/", import.meta.url), { withFileTypes: true }))
  .filter((entry) => entry.isFile() && /\.(jpe?g|png|webp)$/i.test(entry.name))
  .map((entry) => entry.name)
  .sort((a, b) => a.localeCompare(b, "ru", { numeric: true }) || (a > b ? 1 : a < b ? -1 : 0))
  .map((name) => `img/${encodeURIComponent(name)}`);

await writeFile(new URL("./levels.js", import.meta.url), `globalThis.puzzleLevels = ${JSON.stringify(images, null, 2)};\n`);
console.log(`Уровней: ${images.length}`);
