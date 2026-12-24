/**
 * Phones take photos of 5 to 10 MB. Send a copy that still reads well: it uploads quickly on mobile
 * data, saves room in the database, and leaves out what the camera adds (such as the place it was taken).
 */
export async function smaller(file, longestSide) {
  const photo = file.type === "image/jpeg"; // always copied: only a copy is free of the camera's data
  if (!photo && !(/^image\/(png|webp)$/.test(file.type) && file.size >= 300e3)) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, longestSide / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * k);
    canvas.height = Math.round(picture.height * k);
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#fff"; // JPEG has no transparency
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (!blob || (blob.size >= file.size && !photo)) return file;
    return new File([blob], `${file.name.replace(/\.\w+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file; // a picture this browser cannot read: the server decides
  }
}
