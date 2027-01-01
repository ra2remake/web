import type { SpriteLayer } from './sprite-layer.js'
import { SpriteImage, surfaceOf, type Bitmap } from './bitmap.js'
import type { Pixels } from '@ra2remake/view/apps/render/textures.js'
import { SpriteBank, colors } from '@ra2remake/view/apps/render/textures.js'
import { overlaps } from '@ra2remake/view/apps/render/isometric.js'
import type { MapLighting } from '@ra2remake/view/apps/bridge.js'
export { colors }
export class Textures extends SpriteBank<CanvasRenderingContext2D, Bitmap> {
  private readonly output: { layer: SpriteLayer | undefined }
  set layer(value: SpriteLayer | undefined) {
    this.output.layer = value
  }
  flush() {
    this.output.layer?.flush()
  }
  // A local rotation cannot be queued in a world-axis batch. Finish
  // earlier sprites with the original camera and draw this one directly.
  rotated(c: CanvasRenderingContext2D, key: string, x: number, y: number, angle: number, owner: number) {
    const layer = this.output.layer
    const bounds = this.clip
    layer?.flush()
    c.save()
    try {
      this.layer = this.clip = undefined
      c.translate(x, y)
      c.rotate(angle)
      return this.draw(c, key, 0, 0, owner)
    } finally {
      c.restore()
      this.clip = bounds
      this.layer = layer
    }
  }
  // Air shadows and the submerged tint share a few fixed colours.
  // These ellipses must stay between their neighbouring sprite commands.
  private readonly discs = new Map<string, HTMLCanvasElement>()
  ellipse(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string) {
    if (this.clip && !overlaps(this.clip, x - rx, y - ry, rx * 2, ry * 2))
      return this.output.layer?.culled()
    if (!this.output.layer) {
      c.save()
      c.fillStyle = color
      c.beginPath()
      c.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
      c.fill()
      c.restore()
      return
    }
    let image = this.discs.get(color)
    if (!image) {
      image = document.createElement('canvas')
      image.width = image.height = 96
      const target = image.getContext('2d')!
      target.fillStyle = color
      target.beginPath()
      target.arc(48, 48, 48, 0, 2 * Math.PI)
      target.fill()
      this.discs.set(color, image)
    }
    this.output.layer.blit(image, x - rx, y - ry, 2 * rx, 2 * ry)
  }
  // Trails have a local, axis-aligned transform. Resolve it before
  // queuing so all commands use just the battlefield camera.
  scaled(
    c: CanvasRenderingContext2D,
    key: string,
    x: number,
    y: number,
    tick: number,
    sx: number,
    sy: number,
  ) {
    const id = this.frame(key, tick),
      item = this.index.frames[id]
    if (!item) return
    const left = x + item[2] * sx,
      top = y + item[3] * sy,
      w = item[0] * sx,
      h = item[1] * sy
    if (this.clip && !overlaps(this.clip, left, top, w, h)) return this.output.layer?.culled()
    const image = super.image(id)
    if (!image) return
    if (this.output.layer) this.output.layer.blit(image, left, top, w, h)
    else c.drawImage(surfaceOf(image), left, top, w, h)
  }
  override image(key: string, owner = 0, elevation = 1) {
    const image = super.image(key, owner, elevation)
    if (!image) return
    const source = surfaceOf(image)
    if (source instanceof HTMLCanvasElement) return source
    const canvas = document.createElement('canvas')
    canvas.width = source.width
    canvas.height = source.height
    canvas.getContext('2d')!.drawImage(source, 0, 0)
    return canvas
  }
  private readonly pointers = new Map<string, string>()
  private readonly transfer: Map<number, OffscreenCanvas>
  override clear() {
    super.clear()
    this.transfer.clear()
    this.discs.clear()
    this.pointers.clear()
  }
  constructor(blob: ArrayBuffer, teams: readonly string[] = colors, lighting?: MapLighting) {
    let bitmaps =
      typeof OffscreenCanvas === 'function' && 'transferToImageBitmap' in OffscreenCanvas.prototype
    const output: { layer: SpriteLayer | undefined } = { layer: undefined }
    const transfer = new Map<number, OffscreenCanvas>()
    const convert = ({ width, height, data }: Pixels) => {
      const pixels = new ImageData(data, width, height)
      if (bitmaps) {
        try {
          // Source-only canvases receive RGBA and immediately transfer their
          // backing store. Reuse contexts for recurring small animation sizes.
          const key = width * 65536 + height
          const small = width * height <= 16384
          let canvas = small ? transfer.get(key) : undefined
          if (!canvas) {
            canvas = new OffscreenCanvas(width, height)
            if (small) {
              if (transfer.size >= 48) transfer.delete(transfer.keys().next().value!)
              transfer.set(key, canvas)
            }
          }
          // With many coloured variations, uploading each short-lived
          // transfer surface to a GPU costs more than a software copy.
          // Small libraries benefit from keeping the default backend.
          const draw = canvas.getContext('2d', { willReadFrequently: this.residentFrames >= 4096 })
          if (draw) {
            draw.putImageData(pixels, 0, 0)
            return canvas.transferToImageBitmap()
          }
        } catch {
          // Some hosts expose the API but cannot transfer the surface.
        }
        transfer.clear()
        bitmaps = false
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d')!.putImageData(pixels, 0, 0)
      return canvas
    }
    super(
      blob,
      {
        upload(image) {
          return new SpriteImage(image, convert)
        },
        blit(ctx, image, x, y) {
          if (output.layer) output.layer.blit(image, x, y)
          else ctx.drawImage(surfaceOf(image), x, y)
        },
        culled() {
          output.layer?.culled()
        },
        release(source) {
          if (source instanceof HTMLCanvasElement) return
          if (output.layer) output.layer.retire(source)
          else source.close()
        },
      },
      teams,
      lighting,
      { pixels: 16 * 1024 * 1024, entries: 8192 },
    )
    this.output = output
    this.transfer = transfer
  }
  cursor(name: string, tick = 0) {
    const key = this.frame('pointer:' + name, tick)
    const cached = this.pointers.get(key)
    if (cached) return cached
    const frame = this.index.frames[key],
      img = this.image(key)
    if (!frame || !img) return
    const x = name === 'arrow' ? 0 : Math.max(0, Math.min(img.width - 1, -frame[2]))
    const y = name === 'arrow' ? 0 : Math.max(0, Math.min(img.height - 1, -frame[3]))
    const css = 'url("' + img.toDataURL() + '") ' + x + ' ' + y + ', auto'
    this.pointers.set(key, css)
    return css
  }
  icon(type: string) {
    const img = this.image('icon:' + type)
    if (!img) return
    const copy = document.createElement('canvas')
    copy.width = img.width
    // Stock 60×48 cameos include a caption in the installed game's language.
    // Use only the portrait area. The view renders a live caption below.
    copy.height = img.width === 60 && img.height === 48 ? 37 : img.height
    copy.getContext('2d')!.drawImage(img, 0, 0)
    return copy
  }
}
