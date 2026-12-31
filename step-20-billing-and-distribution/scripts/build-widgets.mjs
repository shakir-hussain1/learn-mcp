// Bundles each React widget in widgets/<name>/ into a self-contained HTML file
// under src/widgets/dist/<name>.html so the Worker can serve them as ui:// resources.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const WIDGETS = ["orders-table", "sales-chart", "order-form", "task-status", "kpi-card", "plan-usage"];
const outDir = resolve("src/widgets/dist");
mkdirSync(outDir, { recursive: true });

for (const name of WIDGETS) {
  const widgetRoot = resolve("widgets", name);
  const tmpOut = resolve(".widget-tmp", name);
  await build({
    configFile: false,
    root: widgetRoot,
    plugins: [react(), viteSingleFile()],
    build: {
      outDir: tmpOut,
      emptyOutDir: true,
      minify: true,
      assetsInlineLimit: 100_000_000,
    },
    logLevel: "warn",
  });
  renameSync(resolve(tmpOut, "index.html"), resolve(outDir, `${name}.html`));
  console.log(`Built widget: src/widgets/dist/${name}.html`);
}

rmSync(resolve(".widget-tmp"), { recursive: true, force: true });
