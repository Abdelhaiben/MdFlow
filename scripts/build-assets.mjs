import { copyFile, mkdir } from "node:fs/promises";

const directory = new URL("../app/web/vendor/", import.meta.url);
const dependencies = new URL("../node_modules/", import.meta.url);
await mkdir(directory, { recursive: true });
await Promise.all([
  ["build/pdf.min.mjs", "pdf.min.mjs"],
  ["build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["LICENSE", "pdfjs-LICENSE.txt"],
].map(([file, output]) => copyFile(new URL(`pdfjs-dist/${file}`, dependencies), new URL(output, directory))));
await Promise.all(["diff", "fflate"].map(name => copyFile(new URL(`${name}/LICENSE`, dependencies), new URL(`${name}-LICENSE.txt`, directory))));
await Promise.all([
  ["files/dm-sans-latin-wght-normal.woff2", "dm-sans-latin.woff2"],
  ["LICENSE", "dm-sans-OFL.txt"],
].map(([file, output]) => copyFile(new URL(`@fontsource-variable/dm-sans/${file}`, dependencies), new URL(output, directory))));
