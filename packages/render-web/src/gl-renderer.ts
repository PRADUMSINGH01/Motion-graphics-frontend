import type { Effect, RenderLayer, RenderPlan, Transform } from "@reel/protocol";
import { hexToRgb, type RasterizedTexture } from "./text-raster.js";

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_opacity;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_grayscale;
in vec2 v_uv;
out vec4 out_color;
void main() {
  vec4 c = texture(u_texture, v_uv);
  c.rgb *= (1.0 + u_brightness);
  c.rgb = (c.rgb - 0.5) * (1.0 + u_contrast) + 0.5;
  float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  c.rgb = mix(vec3(luma), c.rgb, 1.0 + u_saturation);
  c.rgb = mix(c.rgb, vec3(luma), clamp(u_grayscale, 0.0, 1.0));
  c *= u_opacity;
  out_color = clamp(c, 0.0, 1.0);
}`;

export type TextureSource = VideoFrame | ImageBitmap | OffscreenCanvas | HTMLCanvasElement | ImageData;

export interface TextureRecord {
  texture: WebGLTexture;
  width: number;
  height: number;
  kind: "video" | "image" | "text" | "shape";
}

export class GlError extends Error {
  constructor(message: string) { super(message); this.name = "GlError"; }
}

/**
 * WebGL2 layer compositor. An instance and every WebGLTexture it owns belong
 * to one worker/context and are never transferred to another thread.
 */
export class GlCompositor {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private vao: WebGLVertexArrayObject;
  private uniforms: Record<string, WebGLUniformLocation | null>;
  private textures = new Map<string, TextureRecord>();
  readonly width: number;
  readonly height: number;

  constructor(readonly canvas: OffscreenCanvas | HTMLCanvasElement, readonly linearLight = false) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" }) as WebGL2RenderingContext | null;
    if (!gl) throw new GlError("WebGL2 is unavailable");
    this.gl = gl;
    this.width = canvas.width;
    this.height = canvas.height;
    const program = this.compile(VERTEX_SHADER, FRAGMENT_SHADER);
    this.program = program;
    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    if (!buffer || !vao) throw new GlError("Could not allocate WebGL geometry");
    this.buffer = buffer;
    this.vao = vao;
    this.uniforms = {
      u_texture: gl.getUniformLocation(program, "u_texture"),
      u_opacity: gl.getUniformLocation(program, "u_opacity"),
      u_brightness: gl.getUniformLocation(program, "u_brightness"),
      u_contrast: gl.getUniformLocation(program, "u_contrast"),
      u_saturation: gl.getUniformLocation(program, "u_saturation"),
      u_grayscale: gl.getUniformLocation(program, "u_grayscale"),
    };
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  private compile(vsSource: string, fsSource: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) throw new GlError("Could not create WebGL shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new GlError(`WebGL shader compile failed: ${log ?? "unknown error"}`);
      }
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    if (!program) throw new GlError("Could not create WebGL program");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "a_pos");
    gl.bindAttribLocation(program, 1, "a_uv");
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new GlError(`WebGL program link failed: ${gl.getProgramInfoLog(program) ?? "unknown"}`);
    return program;
  }

  isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  /** Uploads or updates a texture. `source` pixels are treated as sRGB-encoded RGBA. */
  upload(key: string, source: TextureSource, width: number, height: number, kind: TextureRecord["kind"]): TextureRecord {
    const gl = this.gl;
    let record = this.textures.get(key);
    if (!record) {
      const texture = gl.createTexture();
      if (!texture) throw new GlError("Could not allocate WebGL texture");
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      record = { texture, width, height, kind };
      this.textures.set(key, record);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, kind === "text" || kind === "shape" || kind === "image");
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    }
    gl.bindTexture(gl.TEXTURE_2D, record.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, kind === "text" || kind === "shape" || kind === "image");
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    if (source instanceof ImageData) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    record.width = width;
    record.height = height;
    return record;
  }

  getTexture(key: string): TextureRecord | undefined {
    return this.textures.get(key);
  }

  deleteTexture(key: string): void {
    const record = this.textures.get(key);
    if (record) { this.gl.deleteTexture(record.texture); this.textures.delete(key); }
  }

  clearTextures(): void {
    for (const key of [...this.textures.keys()]) this.deleteTexture(key);
  }

  private effect(effects: readonly Effect[], type: Effect["type"]): number {
    return effects.find((e) => e.type === type)?.value ?? 0;
  }

  private drawQuad(record: TextureRecord, baseW: number, baseH: number, transform: Transform, opacity: number, effects: readonly Effect[], crop?: { left: number; top: number; right: number; bottom: number }): void {
    const gl = this.gl;
    const w = baseW * transform.scaleX;
    const h = baseH * transform.scaleY;
    const theta = (transform.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const cx = transform.x * this.width;
    const cy = transform.y * this.height;
    const local: Array<[number, number, number, number]> = [
      [-w / 2, h / 2, 0, 0],
      [w / 2, h / 2, 1, 0],
      [w / 2, -h / 2, 1, 1],
      [-w / 2, -h / 2, 0, 1],
    ];
    const left = crop?.left ?? 0;
    const right = crop?.right ?? 0;
    const top = crop?.top ?? 0;
    const bottom = crop?.bottom ?? 0;
    const u0 = left;
    const u1 = 1 - right;
    const v0 = bottom;
    const v1 = 1 - top;
    const uv: Array<[number, number]> = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const verts: number[] = [];
    const push = (i: number) => {
      const [lx, ly] = local[i]!;
      const px = cx + lx * cos - ly * sin;
      const py = cy + lx * sin + ly * cos;
      verts.push((px / this.width) * 2 - 1, 1 - (py / this.height) * 2, uv[i]![0], uv[i]![1]);
    };
    for (const i of [0, 1, 2, 0, 2, 3]) push(i);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, record.texture);
    gl.uniform1i(this.uniforms.u_texture ?? null, 0);
    gl.uniform1f(this.uniforms.u_opacity ?? null, opacity);
    gl.uniform1f(this.uniforms.u_brightness ?? null, this.effect(effects, "brightness"));
    gl.uniform1f(this.uniforms.u_contrast ?? null, this.effect(effects, "contrast"));
    gl.uniform1f(this.uniforms.u_saturation ?? null, this.effect(effects, "saturation"));
    gl.uniform1f(this.uniforms.u_grayscale ?? null, this.effect(effects, "grayscale"));
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /**
   * Paints one evaluated frame. The caller must have uploaded the current
   * video frame under `video:{clipId}`, images under `image:{assetId}`, and
   * text/shape textures under `layer:{clipId}`.
   */
  render(plan: RenderPlan): void {
    const gl = this.gl;
    if (gl.isContextLost()) throw new GlError("WebGL context lost");
    gl.viewport(0, 0, this.width, this.height);
    const [r, g, b] = hexToRgb(plan.canvas.background);
    gl.clearColor(r, g, b, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    for (const layer of plan.layers) {
      if (layer.opacity <= 0) continue;
      if (layer.kind === "video") {
        const record = this.textures.get(`video:${layer.clipId}`);
        if (!record) throw new GlError(`No decoded texture for video clip ${layer.clipId} at frame ${layer.sourceFrame}`);
        const crop = layer.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
        const effW = record.width * (1 - crop.left - crop.right);
        const effH = record.height * (1 - crop.top - crop.bottom);
        const cover = Math.max(this.width / effW, this.height / effH);
        const contain = Math.min(this.width / effW, this.height / effH);
        const fit = layer.fit === "cover" ? cover : contain;
        this.drawQuad(record, effW * fit, effH * fit, layer.transform, layer.opacity, layer.effects, crop);
      } else if (layer.kind === "image") {
        const record = this.textures.get(`image:${layer.assetId}`);
        if (!record) throw new GlError(`No decoded texture for image asset ${layer.assetId}`);
        const fit = layer.fit === "cover" ? Math.max(this.width / record.width, this.height / record.height) : Math.min(this.width / record.width, this.height / record.height);
        this.drawQuad(record, record.width * fit, record.height * fit, layer.transform, layer.opacity, layer.effects);
      } else {
        const record = this.textures.get(`layer:${layer.clipId}`);
        if (!record) throw new GlError(`No rasterized texture for ${layer.kind} clip ${layer.clipId}`);
        // Vector layers are rasterized in project pixels (1080x1920) and scaled
        // uniformly to the current preview/export/draft render target.
        this.drawQuad(record, record.width * (this.width / 1080), record.height * (this.height / 1920), layer.transform, layer.opacity, []);
      }
    }
    gl.bindVertexArray(null);
    gl.flush();
  }

  /** Explicitly upload a rasterized vector layer before render(). */
  uploadRaster(clipId: string, raster: RasterizedTexture, kind: "text" | "shape"): TextureRecord {
    return this.upload(`layer:${clipId}`, raster.canvas, raster.width, raster.height, kind);
  }

  destroy(): void {
    this.clearTextures();
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteProgram(this.program);
  }
}

export function isLayerVisible(layer: RenderLayer): boolean {
  return layer.opacity > 0;
}
