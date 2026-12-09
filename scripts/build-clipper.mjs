import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

const output = "dist/MdFlow-Web-Clipper";
await mkdir(output, { recursive: true });
await Promise.all(["manifest.json", "worker.js", "capture.js", "popup.html", "popup.css"]
  .map(file => copyFile("integrations/clipper/" + file, output + "/" + file)));
await copyFile("app/web/icon.svg", output + "/icon.svg");
await copyFile("docs/THIRD_PARTY_NOTICES.txt", output + "/THIRD_PARTY_NOTICES.txt");
await build({ entryPoints: ["integrations/clipper/popup.js"], bundle: true, format: "iife",
  target: "chrome109", minify: true, legalComments: "inline", outfile: output + "/popup.bundle.js" });
