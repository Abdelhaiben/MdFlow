const limit = 5 * 1024 * 1024;

export async function readLocalImage(file) {
  if (!file?.size || file.size > limit) throw new Error("Choose a PNG or JPEG image up to 5 MB.");
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new Error("Choose a valid PNG or JPEG image.");

  const type = png ? "image/png" : "image/jpeg";
  const blob = new Blob([file], { type });
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error("This image could not be opened.");
  }
  const tooLarge = bitmap.width * bitmap.height > 40_000_000;
  bitmap.close();
  if (tooLarge) throw new Error("Choose an image up to 40 megapixels.");

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ uri: reader.result, extension: png ? "png" : "jpg" });
    reader.onerror = () => reject(new Error("This image could not be read."));
    reader.readAsDataURL(blob);
  });
}
