import type { ShapeRenderLayer, TextRenderLayer } from "@reel/protocol";

export interface RasterizedTexture {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [parseInt(value.slice(0, 2), 16) / 255, parseInt(value.slice(2, 4), 16) / 255, parseInt(value.slice(4, 6), 16) / 255];
}

export function fontString(layer: Pick<TextRenderLayer, "style">): string {
  const { weight, sizePx, fontId } = layer.style;
  const family = /^[\w \-]+$/.test(fontId) ? `"${fontId}", Arial, sans-serif` : "Arial, sans-serif";
  return `${weight} ${sizePx}px ${family}`;
}

/** Rasterizes text/shape layers to a transparent project-pixel texture. */
export function rasterizeTextLayer(layer: TextRenderLayer): RasterizedTexture {
  const { style, text } = layer;
  const measureCanvas = new OffscreenCanvas(8, 8);
  const measure = measureCanvas.getContext("2d");
  if (!measure) throw new Error("2D canvas is unavailable for text rasterization");
  measure.font = fontString(layer);
  const lines = text.length === 0 ? [" "] : text.split(/\r?\n/);
  const lineHeight = Math.ceil(style.sizePx * 1.18);
  const widths = lines.map((line) => measure.measureText(line).width);
  const strokeOverflow = style.strokeColor ? style.strokeWidthPx : 0;
  const pad = Math.ceil(style.backgroundPaddingPx + strokeOverflow + 4);
  const width = Math.max(2, Math.ceil(Math.max(...widths) + pad * 2));
  const height = Math.max(2, Math.ceil(lines.length * lineHeight + pad * 2));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable for text rasterization");
  // Keep very large styled text within GPU texture limits.
  if (width > 4096 || height > 4096) throw new Error("Text layer raster exceeds 4096 px; reduce font size or shorten text");
  if (style.backgroundColor) {
    ctx.fillStyle = style.backgroundColor;
    const radius = Math.min(style.backgroundPaddingPx, width / 2, height / 2);
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, radius);
    ctx.fill();
  }
  ctx.font = fontString(layer);
  ctx.textBaseline = "middle";
  ctx.textAlign = style.align;
  const x = style.align === "left" ? pad : style.align === "right" ? width - pad : width / 2;
  ctx.lineJoin = "round";
  lines.forEach((line, i) => {
    const y = pad + lineHeight * (i + 0.5);
    if (style.strokeColor && style.strokeWidthPx > 0) {
      ctx.strokeStyle = style.strokeColor;
      ctx.lineWidth = style.strokeWidthPx * 2;
      ctx.strokeText(line, x, y);
    }
    ctx.fillStyle = style.color;
    ctx.fillText(line, x, y);
  });
  return { canvas, width, height };
}

export function rasterizeShapeLayer(layer: ShapeRenderLayer): RasterizedTexture {
  const width = Math.max(2, Math.round(layer.width * 1080));
  const height = Math.max(2, Math.round(layer.height * 1920));
  if (width > 4096 || height > 4096) throw new Error("Shape raster exceeds texture limits");
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable for shape rasterization");
  ctx.fillStyle = layer.fill;
  ctx.beginPath();
  if (layer.shape === "ellipse") ctx.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  else ctx.roundRect(0, 0, width, height, Math.min(width, height) * layer.cornerRadius);
  ctx.fill();
  return { canvas, width, height };
}
