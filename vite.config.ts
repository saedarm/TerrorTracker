import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

export default defineConfig({
  base: "./",
  define: {
    __DATA_VERSION__: JSON.stringify(pkg.version),
    __BUILT__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  build: { target: "es2022", assetsInlineLimit: 0 },
});
