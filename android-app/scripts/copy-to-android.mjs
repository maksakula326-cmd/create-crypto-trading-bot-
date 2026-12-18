import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(dirname, "../dist");
const assetsDir = path.resolve(dirname, "../../android/app/src/main/assets/web");

if (!existsSync(distDir)) {
  console.error("Сначала выполните npm run build (каталог dist не найден).");
  process.exit(1);
}

rmSync(assetsDir, { recursive: true, force: true });
mkdirSync(assetsDir, { recursive: true });
cpSync(distDir, assetsDir, { recursive: true });

console.log(`Веб-интерфейс скопирован в ${assetsDir}`);
