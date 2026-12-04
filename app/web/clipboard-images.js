const pictureType = /^image\/(?:jpeg|png)$/i;
const embedded = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/i;
const reference = /!\[((?:\\.|[^\]\\\n])*)\]\(\s*(?:<([^>\n]*)>|([^)\s]+))(?:\s+"[^"\n]*")?\s*\)/g;
const fileLimit = 5 * 1024 * 1024;

function embeddedFile(source) {
  if (!source || source.length > Math.ceil(fileLimit / 3) * 4 + 32) return null;
  const match = embedded.exec(source);
  if (!match) return null;
  try {
    const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
    const type = match[1].toLowerCase();
    return new File([bytes], "pasted-image." + (type === "image/png" ? "png" : "jpg"), { type });
  } catch {
    return null;
  }
}

export function clipboardPictures(data) {
  const html = data.getData("text/html");
  const template = document.createElement("template");
  if (html) template.innerHTML = html;
  const files = Array.from(data.files).filter(file => pictureType.test(file.type));
  const entries = [];
  const nodes = Array.from(template.content.querySelectorAll("img"));
  const embeddedFiles = nodes.map(image => embeddedFile(image.getAttribute("src")));
  const pairFiles = files.length === nodes.length - embeddedFiles.filter(Boolean).length;
  for (const [index, image] of nodes.entries()) {
    const src = image.getAttribute("src") || "";
    const alt = (image.getAttribute("alt") || "").replace(/\s+/g, " ").slice(0, 160);
    const file = embeddedFiles[index] || (pairFiles ? files.shift() : null);
    entries.push({ file, alt, src: /^https?:\/\//i.test(src) ? src : "" });
  }
  for (const file of files) entries.push({ file, alt: "", src: "" });
  return entries;
}

export function insertPictureReferences(text, pictures) {
  const used = new Set();
  const updated = text.replace(reference, (whole, escapedAlt, quoted, unquoted) => {
    const source = quoted ?? unquoted ?? "";
    const alt = escapedAlt.replace(/\\(.)/g, "$1");
    const index = pictures.findIndex((picture, index) => !used.has(index) && (
      picture.src && picture.src === source || picture.file && picture.alt && picture.alt === alt
    ));
    if (index === -1) return whole;
    used.add(index);
    const picture = pictures[index];
    if (!picture.file) return whole;
    return "![" + escapedAlt + "](" + picture.target + ")";
  });
  const extra = pictures.flatMap((picture, index) => {
    if (used.has(index)) return [];
    const alt = (picture.alt || "Pasted image").replace(/[\\[\]]/g, "\\$&");
    const target = !picture.file && picture.src
      ? "<" + picture.src.replace(/[<>\s]/g, encodeURIComponent) + ">" : picture.target;
    return ["![" + alt + "](" + target + ")"];
  });
  return updated + (extra.length ? (updated ? "\n\n" : "") + extra.join("\n\n") : "");
}
