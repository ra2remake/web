import type { Pixels } from '@ra2remake/view/apps/render/textures.js'

// Keep only one CPU representation per sprite. GL can upload the decoded
// RGBA immediately. A Canvas blit (including a fallback mid-pass) converts
// it once, after which the same browser handle can serve either backend.
export type Bitmap = HTMLCanvasElement | SpriteImage
export class SpriteImage {
  readonly width: number
  readonly height: number
  pixels: Pixels | undefined
  private image: HTMLCanvasElement | ImageBitmap | undefined
  constructor(
    pixels: Pixels,
    private readonly convert: (pixels: Pixels) => HTMLCanvasElement | ImageBitmap,
  ) {
    this.width = pixels.width
    this.height = pixels.height
    this.pixels = pixels
  }
  canvas() {
    if (!this.image) {
      this.image = this.convert(this.pixels!)
      this.pixels = undefined
    }
    return this.image
  }
  close() {
    if (this.image && !(this.image instanceof HTMLCanvasElement)) this.image.close()
    this.image = this.pixels = undefined
  }
}

export function surfaceOf(source: Bitmap) {
  return source instanceof SpriteImage ? source.canvas() : source
}
