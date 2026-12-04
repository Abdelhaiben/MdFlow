import { copyFile, mkdir } from "node:fs/promises";

const directory = new URL("./vendor/", import.meta.url);
await mkdir(directory, { recursive: true });
await Promise.all([
  ["build/pdf.min.mjs", "pdf.min.mjs"],
  ["build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["LICENSE", "pdfjs-LICENSE.txt"],
].map(([file, output]) => copyFile(new URL(`./node_modules/pdfjs-dist/${file}`, import.meta.url), new URL(output, directory))));
await Promise.all(["diff", "fflate"].map(name => copyFile(new URL(`./node_modules/${name}/LICENSE`, import.meta.url), new URL(`${name}-LICENSE.txt`, directory))));
await Promise.all([
  ["files/dm-sans-latin-wght-normal.woff2", "dm-sans-latin.woff2"],
  ["LICENSE", "dm-sans-OFL.txt"],
].map(([file, output]) => copyFile(new URL(`./node_modules/@fontsource-variable/dm-sans/${file}`, import.meta.url), new URL(output, directory))));
