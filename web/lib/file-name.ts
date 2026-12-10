/** True for text that is a camera or screenshot file name rather than a caption, e.g. "Screenshot 2026 12 09 at 12.27.59" or "IMG_2041". */
export function looksLikeFileName(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /^(screenshot|screen shot|img|image|dsc|dscn|dcim|pxl|photo|whatsapp image|wa\d|vid|mvimg|snapchat)([ _.-]|\d|$)/i.test(t)
    || /^[\d ._-]+$/.test(t)
    || /\d{4}[ _.-]\d{2}[ _.-]\d{2}/.test(t)
    || /\.(jpe?g|png|webp|heic|gif)$/i.test(t);
}
