"use client";

import * as React from "react";

type Trimmed = { src: string; ratio: number };

const trimmedCache = new Map<string, Promise<Trimmed | null>>();

// Treat near-white and transparent pixels as empty space around the logo.
function isEmpty(data: Uint8ClampedArray, index: number) {
  const alpha = data[index + 3];
  if (alpha < 16) return true;
  return data[index] > 244 && data[index + 1] > 244 && data[index + 2] > 244;
}

function trimLogo(src: string): Promise<Trimmed | null> {
  const cached = trimmedCache.get(src);
  if (cached) return cached;
  const job = new Promise<Trimmed | null>((resolve) => {
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onerror = () => resolve(null);
    image.onload = () => {
      try {
        const scale = Math.min(1, 400 / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(null);
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        let top = height, left = width, right = -1, bottom = -1;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            if (isEmpty(data, (y * width + x) * 4)) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
        }
        if (right < left || bottom < top) return resolve(null);
        const pad = 2;
        left = Math.max(0, left - pad); top = Math.max(0, top - pad);
        right = Math.min(width - 1, right + pad); bottom = Math.min(height - 1, bottom + pad);
        // Map the box back to the full-resolution image for a sharp crop.
        const sx = Math.floor(left / scale), sy = Math.floor(top / scale);
        const sw = Math.min(image.naturalWidth - sx, Math.ceil((right - left + 1) / scale));
        const sh = Math.min(image.naturalHeight - sy, Math.ceil((bottom - top + 1) / scale));
        const output = document.createElement("canvas");
        output.width = sw;
        output.height = sh;
        output.getContext("2d")?.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
        resolve({ src: output.toDataURL("image/png"), ratio: sw / sh });
      } catch {
        // A logo served without CORS taints the canvas; show it untrimmed.
        resolve(null);
      }
    };
    image.src = src;
  });
  trimmedCache.set(src, job);
  return job;
}

/**
 * Shows a partner or sponsor logo so every logo reads at the same visual size:
 * empty borders inside the file are trimmed, then each logo gets the same area
 * (wide logos get wider, tall logos taller) within the box set by CSS:
 * --logo-area (px², default 6400) and the box's max width and height.
 */
export function SponsorLogo({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [result, setResult] = React.useState<{ src: string; trimmed: Trimmed | null } | null>(null);
  React.useEffect(() => {
    let active = true;
    void trimLogo(src).then((trimmed) => { if (active) setResult({ src, trimmed }); });
    return () => { active = false; };
  }, [src]);
  const trimmed = result?.src === src ? result.trimmed : null;
  const style = trimmed ? { "--logo-ratio": trimmed.ratio } as React.CSSProperties : undefined;
  // eslint-disable-next-line @next/next/no-img-element -- Trimmed logos are data URLs built in the browser.
  return <img className={`sponsor-logo-fit${className ? ` ${className}` : ""}`} src={trimmed?.src ?? src} alt={alt} style={style} data-trimmed={trimmed ? "true" : "false"} decoding="async" />;
}
