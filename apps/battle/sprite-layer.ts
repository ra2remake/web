import { StampList } from '@ra2remake/view/apps/render/stamps.js'
import { Accelerator } from './accelerator.js'
import { surfaceOf, type SpriteImage, type Bitmap } from './bitmap.js'

// The main canvas stays authoritative. Preserve exact depth order across
// sprite runs, vector effects and text. Queued bitmaps remain usable for
// Canvas replay even if they leave the texture LRU during a run.
export class SpriteLayer {
  private accelerator: Pick<Accelerator, 'draw' | 'close'> | null | undefined
  private readonly commands = new StampList<Bitmap>()
  private readonly retired: SpriteImage[] = []
  private target: CanvasRenderingContext2D | undefined
  private passes = 0
  private omitted = 0
  private active = false
  constructor(
    readonly mode: 'auto' | 'canvas' | 'webgl' = 'auto',
    private readonly open: () => Pick<Accelerator, 'draw' | 'close'> | undefined = Accelerator.open,
  ) {}
  static from(name: string | null) {
    return new SpriteLayer(name === 'canvas' || name === 'webgl' ? name : 'auto')
  }
  get accelerated() {
    return this.passes > 0
  }
  begin(ctx: CanvasRenderingContext2D, actors: number) {
    this.passes = 0
    // The extra composite costs more than direct Canvas draws in small
    // views. Hysteresis avoids changing paths repeatedly during a pan.
    const { width, height } = ctx.canvas
    if (
      this.mode === 'canvas' ||
      (this.mode === 'auto' && actors < (this.active ? 32 : 40)) ||
      !width ||
      !height ||
      width * height > 9 * 1024 * 1024
    ) {
      this.active = false
      if (this.commands.size) this.commands.finish()
      return
    }
    if (this.accelerator === undefined) {
      try {
        this.accelerator = this.open() ?? null
      } catch {
        this.accelerator = null
      }
    }
    if (!this.accelerator) return
    this.active = true
    this.target = ctx
    return this
  }
  blit(image: Bitmap, x: number, y: number, w = image.width, h = image.height) {
    this.commands.add(image, x, y, w, h, this.target!.globalAlpha)
  }
  // The renderer threshold uses the original batch size. Culling a
  // neighbouring sprite must not change the filtering of a visible one.
  culled() {
    this.omitted++
  }
  retire(source: SpriteImage) {
    this.retired.push(source)
  }
  private release() {
    for (const image of this.retired) image.close()
    this.retired.length = 0
  }
  flush() {
    const ctx = this.target
    if (!ctx) return
    this.commands.finish()
    const size = this.commands.size + this.omitted
    this.omitted = 0
    if (!this.commands.size) return
    if (this.accelerator && this.passes < 3 && (this.mode === 'webgl' || size >= 96)) {
      try {
        this.accelerator.draw(ctx, this.commands)
        this.passes++
        this.release()
        return
      } catch {
        this.disable()
      }
    }
    const alpha = ctx.globalAlpha
    this.commands.paint((source, x, y, w, h, a) => {
      if (ctx.globalAlpha !== a) ctx.globalAlpha = a
      ctx.drawImage(surfaceOf(source), x, y, w, h)
    })
    ctx.globalAlpha = alpha
    this.release()
  }
  end() {
    try {
      this.flush()
    } finally {
      if (!this.accelerator) this.commands.finish()
      this.release()
      this.target = undefined
    }
  }
  private disable() {
    const backend = this.accelerator
    this.accelerator = null
    try {
      backend?.close()
    } catch {
      /* Context destruction is best effort on a failed device. */
    }
  }
  close() {
    this.commands.finish()
    this.disable()
    this.release()
    this.target = undefined
  }
}
