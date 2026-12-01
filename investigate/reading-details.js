// Magnify the left columns of a 1940 form. The complete original accompanies this detail.
export async function makeAddressDetail(imageUrl, signal) {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return;
  const url = new URL(imageUrl);
  if (url.origin !== "https://nara-1940-census.s3.us-east-2.amazonaws.com" ||
      !url.pathname.startsWith("/population-schedules/")) return;
  let bitmap;
  try {
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch(url, {credentials:"omit",redirect:"error",
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
    if (!response.ok) return;
    bitmap = await createImageBitmap(await response.blob());
    if (bitmap.width < bitmap.height || bitmap.width < 1400) return;
    const x = Math.round(bitmap.width * .015);
    const width = Math.round(bitmap.width * .21);
    // Overlap the two rotated panels to keep names that cross the middle readable.
    const height = Math.round(bitmap.height * .53);
    const secondStart = bitmap.height - height;
    for (const panelWidth of [1536,1152]) {
      const canvas = document.createElement("canvas");
      const panelHeight = Math.round(panelWidth * width / height);
      canvas.width = panelWidth;
      canvas.height = 2 * panelHeight + 6;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingQuality = "high";
      for (const [index,top] of [0,secondStart].entries()) {
        ctx.save();
        ctx.translate(panelWidth,index * (panelHeight + 6));
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(bitmap,x,top,width,height,0,0,panelHeight,panelWidth);
        ctx.restore();
      }
      const jpeg = canvas.toDataURL("image/jpeg",panelWidth === 1536 ? .73 : .57);
      if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length <= 360000) return jpeg;
    }
  } catch {
    // Browsers unable to read the original locally can still send its archive URL.
    signal?.throwIfAborted();
  } finally {
    bitmap?.close();
  }
}
