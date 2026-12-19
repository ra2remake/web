import type { Media } from './media.js'
import type { Options } from './profile.js'
export { preview as play } from './mixer.js'
export class Soundtrack {
  private readonly player = new Audio()
  private allowed = false
  private playlist: string[] = []
  private index = 0
  private current = ''
  private sample: HTMLAudioElement | undefined
  private level = 0
  constructor() {
    const unlock = () => {
      if (this.allowed) return
      this.allowed = true
      this.resume()
    }
    document.addEventListener('pointerdown', unlock, { once: true })
    document.addEventListener('keydown', unlock, { once: true })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.player.pause()
        this.sample?.pause()
      } else this.resume()
    })
    this.player.onended = () => {
      this.index = (this.index + 1) % Math.max(this.playlist.length, 1)
      this.resume()
    }
  }
  private list(media: Media, settings: Options, menu: boolean) {
    const names = media.tracks
    const theme = media.yr ? 'optionx.wav' : 'ra2-opt.wav'
    const chosen = names.includes(settings.track)
      ? [settings.track]
      : menu && names.includes(theme)
        ? [theme]
        : names.filter((t) => t !== 'ra2-opt.wav' && t !== 'optionx.wav')
    const first = media.yr ? 'drok.wav' : 'hm2.wav'
    if (chosen.includes(first)) chosen.unshift(...chosen.splice(chosen.indexOf(first), 1))
    return (chosen.length ? chosen : names).map((id) => media.url('music', id))
  }
  apply(media: Media, settings: Options, menu: boolean) {
    const tracks = this.list(media, settings, menu)
    if (tracks.join('|') !== this.playlist.join('|')) this.index = 0
    this.playlist = tracks
    this.level = settings.music / 100
    this.player.volume = this.level
    this.stopSample()
  }
  private resume() {
    const src = this.playlist[this.index]
    const audio = this.player
    if (!this.allowed || this.sample || !this.level || document.hidden || !src) {
      audio.pause()
      return
    }
    if (this.current !== src) {
      audio.src = src
      this.current = src
    }
    if (audio.paused) void audio.play().catch(() => {})
  }
  stopSample() {
    if (this.sample) {
      this.sample.pause()
      this.sample.removeAttribute('src')
      this.sample = undefined
    }
    this.resume()
  }
  async preview(media: Media, options: Options, done: () => void) {
    if (this.sample) {
      this.stopSample()
      done()
      return
    }
    const src = this.list(media, options, false)[0]
    if (!src || !options.music) {
      done()
      return
    }
    this.player.pause()
    const sample = (this.sample = new Audio(src))
    sample.volume = options.music / 100
    const end = () => {
      if (this.sample === sample) {
        this.stopSample()
        done()
      }
    }
    sample.onended = end
    sample.ontimeupdate = () => {
      if (sample.currentTime >= 12) end()
    }
    try {
      await sample.play()
    } catch {
      end()
    }
  }
}
