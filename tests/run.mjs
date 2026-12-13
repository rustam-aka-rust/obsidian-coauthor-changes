// Прогон тестов без внешних раннеров: собираем TypeScript через esbuild
// (он и так в devDependencies) и импортируем результат в Node.
import { build } from "esbuild";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const outDir = path.resolve("tests/.build");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, "index.test.mjs");

await build({
  entryPoints: ["tests/index.test.ts"],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  logLevel: "warning",
});

const mod = await import(pathToFileURL(outfile).href);
process.exit(await mod.run());
