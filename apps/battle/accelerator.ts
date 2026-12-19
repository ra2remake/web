import { SpritePage, QuadBuffer, attributes } from '@ra2remake/view/apps/render/atlas.js'
import type { StampList } from '@ra2remake/view/apps/render/stamps.js'

import { SpriteImage, surfaceOf, type Bitmap } from './bitmap.js'
const vertex = (edge: number) => `#version 300 es
precision highp float;
layout(location=0) in vec4 dest;
layout(location=1) in vec4 source;
layout(location=2) in float opacity;
uniform vec4 camera;
out vec2 uv;
flat out vec4 limits;
flat out float alpha;
void main(){
  vec2 corner=vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 position=dest.xy+corner*dest.zw;
  gl_Position=vec4(camera.xy*position+camera.zw,0.,1.);
  uv=(source.xy+corner*source.zw)/${edge}.0;
  limits=vec4(source.xy+.5,source.xy+source.zw-.5)/${edge}.0;
  alpha=opacity;
}`
const fragment = `#version 300 es
precision highp float;
uniform sampler2D sheet;
in vec2 uv;
flat in vec4 limits;
flat in float alpha;
out vec4 color;
void main(){
  // Clamping within each sprite avoids sampling a neighbouring tile.
  color=texture(sheet,clamp(uv,limits.xy,limits.zw))*alpha;
}`

function program(gl: WebGL2RenderingContext, edge: number) {
  const p = gl.createProgram()!
  for (const [kind, src] of [
    [gl.VERTEX_SHADER, vertex(edge)],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    gl.attachShader(p, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(p) ?? 'Sprite shader unavailable')
  gl.useProgram(p)
  return gl.getUniformLocation(p, 'camera')!
}

// A private transparent surface, composited only after the whole pass
// succeeds. No shader or graphics handle is visible to the match or MODs.
export class Accelerator {
  private readonly page: SpritePage<Bitmap>
  private readonly instances = new QuadBuffer(8192)
  private readonly camera: WebGLUniformLocation
  private smooth = true
  private ready = false
  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
  ) {
    // A single 36 MiB page accommodates mixed palettes and animation
    // frames. Smaller devices keep the same shelf replacement policy.
    const edge = Math.min(3072, gl.getParameter(gl.MAX_TEXTURE_SIZE))
    if (!Number.isInteger(edge) || edge < 1) throw Error('No sprite texture support')
    this.page = new SpritePage<Bitmap>(edge)
    this.camera = program(gl, edge)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, edge, edge)
    this.filter(true)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, this.instances.data.byteLength, gl.STREAM_DRAW)
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i < 2 ? 4 : 1, gl.FLOAT, false, attributes * 4, i * 16)
      gl.vertexAttribDivisor(i, 1)
    }
    this.check()
  }
  static open() {
    const canvas = document.createElement('canvas')
    let gl: WebGL2RenderingContext | null = null
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        failIfMajorPerformanceCaveat: true,
      })
      if (gl) return new Accelerator(canvas, gl)
    } catch {
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
    return undefined
  }
  private filter(smooth: boolean) {
    this.smooth = smooth
    const gl = this.gl,
      value = smooth ? gl.LINEAR : gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, value)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, value)
  }
  private check() {
    if (this.gl.isContextLost() || this.gl.getError() !== this.gl.NO_ERROR)
      throw Error('Sprite surface unavailable')
  }
  private readonly upload = (image: Bitmap, x: number, y: number) => {
    const gl = this.gl
    if (image instanceof SpriteImage && image.pixels)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        x,
        y,
        image.width,
        image.height,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image.pixels.data,
      )
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, surfaceOf(image))
  }
  private readonly submit = () => {
    const { gl, instances } = this
    if (!instances.count) return
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances.data, 0, instances.count * attributes)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instances.count)
    instances.count = 0
  }
  private readonly add = (image: Bitmap, x: number, y: number, w: number, h: number, opacity: number) => {
    const uv = this.page.place(image, this.upload, this.submit)
    if (!uv) throw Error('Sprite outside atlas size')
    if (this.instances.push(uv, x, y, w, h, opacity)) this.submit()
  }
  draw(ctx: CanvasRenderingContext2D, commands: StampList<Bitmap>) {
    const { gl, canvas } = this
    const { width, height } = ctx.canvas
    if (!this.ready || canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
        throw Error('Unsupported battlefield size')
      gl.viewport(0, 0, width, height)
      this.ready = false
    }
    const { a, b, c, d, e, f } = ctx.getTransform()
    if (b || c) throw Error('Expected axis-aligned camera')
    if (this.smooth !== ctx.imageSmoothingEnabled) this.filter(ctx.imageSmoothingEnabled)
    gl.uniform4f(
      this.camera,
      (2 * a) / width,
      (-2 * d) / height,
      (2 * e) / width - 1,
      1 - (2 * f) / height,
    )
    gl.clear(gl.COLOR_BUFFER_BIT)
    commands.paint(this.add)
    this.submit()
    // A synchronous error query for every group stalls the graphics
    // pipeline. Check initialization/resize once, then watch context loss.
    if (!this.ready) {
      this.check()
      this.ready = true
    } else if (gl.isContextLost()) throw Error('Lost sprite surface')
    ctx.save()
    try {
      ctx.resetTransform()
      ctx.globalAlpha = 1
      ctx.drawImage(canvas, 0, 0)
    } finally {
      ctx.restore()
    }
  }
  close() {
    if (!this.gl.isContextLost()) this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
