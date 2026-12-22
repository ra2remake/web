import type { SoundCatalog, SoundGroup } from '@ra2remake/view/apps/bridge.js'
import { briefings } from './briefings.js'
import { lower, int } from './weapons.js'
import type { Media } from './library.js'
import { check } from '@ra2remake/engine/packages/contracts/data.js'

const steps = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88,
  97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
  724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660,
  4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767,
]
const adjust = [-1, -1, -1, -1, 2, 4, 6, 8]
// Mono Microsoft IMA ADPCM, independent predictor and step index per block.
export function pcm(bytes: Buffer, alignment: number) {
  if (!alignment) return bytes
  check(alignment >= 4 && alignment <= 8192 && bytes.length <= 2 * 1024 * 1024, 'BAD_AUDIO_BLOCK')
  return ima(bytes, alignment, 1)
}
function wav(data: Buffer, rate: number, channels = 1) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(data.length + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2 * channels, 28)
  header.writeUInt16LE(2 * channels, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}
// WAVE IMA has one predictor per channel, followed by four bytes for
// channel 0, four for channel 1, etc. Output interleaved, signed PCM16.
function ima(data: Buffer, block: number, channels: number) {
  const header = channels * 4
  check(block >= header && block <= 8192 && (channels === 1 || block % header === 0), 'BAD_AUDIO_BLOCK')
  const output = Buffer.alloc(data.length * 4)
  const prev = [0, 0],
    index = [0, 0]
  let end = 0
  for (let p = 0; p + header <= data.length; p += block) {
    const limit = Math.min(data.length, p + block)
    for (let c = 0; c < channels; c++) {
      prev[c] = data.readInt16LE(p + c * 4)
      index[c] = data[p + c * 4 + 2]!
      check(index[c]! < steps.length, 'INVALID_IMA_INDEX')
      output.writeInt16LE(prev[c]!, end + 2 * c)
    }
    end += channels * 2
    for (let q = p + header; q < limit; q += header) {
      const count = Math.min(4, limit - q - 4 * (channels - 1))
      if (count <= 0) break
      for (let c = 0; c < channels; c++) {
        let y = prev[c]!,
          j = index[c]!
        for (let i = 0; i < count * 2; i++) {
          const value = data[q + 4 * c + (i >> 1)]!,
            code = i & 1 ? value >> 4 : value & 15,
            step = steps[j]!
          const amount =
            (step >> 3) + (code & 4 ? step : 0) + (code & 2 ? step >> 1 : 0) + (code & 1 ? step >> 2 : 0)
          y = Math.max(-32768, Math.min(32767, y + (code & 8 ? -amount : amount)))
          j = Math.max(0, Math.min(88, j + adjust[code & 7]!))
          output.writeInt16LE(y, end + 2 * (i * channels + c))
        }
        prev[c] = y
        index[c] = j
      }
      end += 4 * count * channels
    }
  }
  return output.subarray(0, end)
}
export function wave(data: Buffer) {
  check(
    data.length >= 36 &&
      data.length <= 24 * 1024 * 1024 &&
      data.toString('ascii', 0, 4) === 'RIFF' &&
      data.toString('ascii', 8, 12) === 'WAVE',
    'UNSUPPORTED_WAVE',
  )
  let align = 0,
    channels = 0,
    rate = 0,
    frames = 0,
    format = 0
  for (let p = 12; p + 8 <= data.length; ) {
    const size = data.readUInt32LE(p + 4)
    const kind = data.toString('ascii', p, p + 4)
    check(size <= data.length - p - 8, 'TRUNCATED_WAVE')
    if (kind === 'fmt ' && size >= 16) {
      format = data.readUInt16LE(p + 8)
      channels = data.readUInt16LE(p + 10)
      rate = data.readUInt32LE(p + 12)
      align = data.readUInt16LE(p + 20)
      const bits = data.readUInt16LE(p + 22)
      check(
        (channels === 1 || channels === 2) &&
          rate > 0 &&
          rate <= 192000 &&
          ((format === 1 && bits === 16) || (format === 17 && bits === 4)),
        'UNSUPPORTED_WAVE',
      )
    }
    if (kind === 'fact' && size >= 4) frames = data.readUInt32LE(p + 8)
    if (kind === 'data' && format) {
      const chunk = data.subarray(p + 8, p + 8 + size)
      const bytes = format === 17 ? ima(chunk, align, channels) : chunk
      return wav(frames ? bytes.subarray(0, frames * channels * 2) : bytes, rate, channels)
    }
    p += 8 + size + (size % 2)
  }
  throw Error('MISSING_PCM')
}

const menu = {
  select: 'umenucl1',
  fire: 'vgriatta',
  rifle: 'igiat1a',
  blast: 'gexp14a',
  order: 'vgramoa',
  unit: 'igisea',
  power: 'gpowof',
  vehicle: 'vgrasea',
}
const announcements = {
  ready: 'constructioncomplete',
  alert: 'lowpower',
  built: 'unitready',
  build: 'building',
  options: 'newconstructionoptions',
}
const safe = (name: string) => /^[a-z0-9_-][a-z0-9_.+-]{0,100}$/.test(name)
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
interface Sample {
  offset: number
  length: number
  rate: number
  block: number
  channels: number
}

// Index once per stack. Decode only a requested, declared clip and let the
// HTTP cache bound its lifetime. Both the archive and loose WAV overrides
// remain outside the project. A missing variant does not mute the whole cue.
export class AudioLibrary {
  readonly index: SoundCatalog = {
    briefings: [],
    groups: Object.create(null),
    eva: {},
    globals: Object.create(null),
  }
  readonly aliases = new Map<string, string>()
  private readonly samples = new Map<string, Sample>()
  private readonly exposed = new Set<string>()
  private bag: Buffer | undefined
  constructor(
    private readonly media: Media,
    yr = media.files.has('soundmd.ini'),
  ) {
    const idx = media.bytes('audio.idx')
    if (idx && media.files.has('audio.bag')) {
      check(
        idx.length >= 12 && idx.toString('ascii', 0, 4) === 'GABA' && idx.readUInt32LE(4) === 2,
        'UNSUPPORTED_AUDIO_BANK',
      )
      const count = idx.readUInt32LE(8)
      check(12 + count * 36 <= idx.length, 'TRUNCATED_AUDIO_INDEX')
      for (let i = 0; i < count; i++) {
        const p = 12 + i * 36
        const name = idx
          .toString('ascii', p, p + 16)
          .split('\0')[0]!
          .toLowerCase()
        const offset = idx.readUInt32LE(p + 16),
          length = idx.readUInt32LE(p + 20),
          rate = idx.readUInt32LE(p + 24),
          flags = idx.readUInt32LE(p + 28)
        if (!safe(name) || !length || length > 2 * 1024 * 1024 || rate < 1000 || rate > 192000) continue
        const block = flags & 8 ? idx.readUInt32LE(p + 32) : 0,
          channels = (flags & 1) + 1
        if (flags & 8 && (block < channels * 4 || block > 8192)) continue
        if (!block && !(flags & 2)) continue
        this.samples.set(name, { offset, length, rate, block, channels })
      }
    }
    const resolve = (raw: string) => {
      const id = lower(raw)
        .replace(/^[$#]+/, '')
        .replace(/\.wav$/, '')
      if (!safe(id) || (!this.samples.has(id) && !media.files.has(id + '.wav'))) return
      this.exposed.add(id)
      return 'sample:' + id
    }
    const commands = media.ini(yr && media.files.has('soundmd.ini') ? 'soundmd.ini' : 'sound.ini')
    const defaults = commands.get('defaults') ?? {}
    for (const [id, d] of commands) {
      if (!safe(id) || id === 'dummy' || d.sounds === undefined) continue
      const clips = (media.files.has(id + '.wav') ? [id] : d.sounds.split(/[\s,]+/))
        .map(resolve)
        .filter((v): v is string => !!v)
      if (!clips.length) continue
      const group: SoundGroup = {
        clips,
        volume: clamp(int(d.volume, int(defaults.volume, 80)), 0, 100),
        limit: clamp(int(d.limit, int(defaults.limit, 5)), 1, 12),
      }
      const controls = lower(d.control).split(/\s+/)
      if (id.startsWith('_amb_')) {
        group.range = clamp(int(d.range, int(defaults.range, 10)), 1, 64)
        const delay = d.delay?.trim().split(/\s+/)
        if (delay?.length === 2)
          group.delayMs = [clamp(int(delay[0]), 0, 60000), clamp(int(delay[1]), 0, 60000)]
      }
      const shift = d.fshift?.trim().split(/\s+/)
      if (shift?.length === 2)
        group.pitch = [clamp(int(shift[0]), -50, 50), clamp(int(shift[1]), -50, 50)]
      if (d.vshift) group.variation = clamp(int(d.vshift), 0, 100)
      if (controls.includes('interrupt')) group.interrupt = true
      if (controls.includes('loop')) {
        group.loop = true
        if (controls.includes('attack')) group.attack = clamp(int(d.attack, 1), 0, clips.length - 1)
        if (controls.includes('decay'))
          group.decay = clamp(int(d.decay, 1), 0, clips.length - 1 - (group.attack ?? 0))
      }
      this.index.groups[id] = group
      if (id.startsWith('_amb_')) this.aliases.set(id, clips[0]!)
    }
    // The multiplayer voice pack is optional. Prefer the sender's country
    // and fall back to eight distinct lines from the installed campaign.
    const voices = {
      americans: 'am',
      alliance: 'ko',
      french: 'fr',
      germans: 'ge',
      british: 'br',
      africans: 'li',
      arabs: 'ir',
      confederation: 'cu',
      russians: 'ru',
      yuricountry: 'yu',
    }
    const base = ['msbyu01', 'msbyu02', 'msbyu03', 'msbyu04', 'msbyu05', 'itanatb', 'iseased', 'itansea']
    const expansion = [
      'xa2yu01',
      'xa3yu01',
      'xa7yu01',
      'xs4yu02',
      'xs6yu01',
      'xs6yu02',
      'xs3yu06',
      'xa1ta02',
    ]
    for (let i = 1; i <= 8; i++) {
      const add = (key: string, clip: string | undefined) => {
        if (clip) this.index.groups[key] = { clips: [clip], volume: 95, limit: 1 }
      }
      add('taunt:' + i, (yr && resolve(expansion[i - 1]!)) || resolve(base[i - 1]!))
      for (const [country, code] of Object.entries(voices))
        add('taunt:' + country + ':' + i, resolve('tau' + code + '0' + i))
    }
    // Yuri Prime's hover loop is easily masked by nearby engines.
    const hover = this.index.groups.yuriprimemoveloop
    if (hover) hover.volume = Math.min(100, Math.round(hover.volume * 1.5))
    // Restrict the entry lines only. Keep all the regular selection and
    // movement responses, including the SEAL clip shared with selection.
    for (const [id, sample] of [
      ['tanyaprimecreated', 'itapcra'],
      ['boriscreated', 'iborcra'],
      ['sealcreated', 'iseased'],
    ] as const) {
      const group =
        this.index.groups[id] ??
        (id === 'sealcreated' ? this.index.groups.chronocommandocreated : undefined)
      if (!group) continue
      const clip = resolve(sample)
      if (clip) this.index.groups[id] = { ...group, clips: [clip] }
    }
    const eva = media.ini(yr && media.files.has('evamd.ini') ? 'evamd.ini' : 'eva.ini')
    this.index.briefings = briefings(eva, yr, resolve)
    for (const [faction, side] of Object.entries({ soviet: 'russian', allies: 'allied', yuri: 'yuri' })) {
      const events: Record<string, string> = Object.create(null)
      this.index.eva[faction] = events
      for (const [key, row] of eva) {
        if (!key.startsWith('eva_') || !row[side]) continue
        const name = key.slice(4)
        if (!safe(name)) continue
        const override = faction + '-' + name
        const raw = media.files.has(override + '.wav') ? override : row[side]
        // A Dummy event is silent by design. The special's own activation
        // sound should not be delayed or queued behind a blank spoken line.
        if (lower(raw) === 'dummy') continue
        const sample = resolve(raw)
        if (sample) events[name] = sample
      }
      // The base game lacks the StructureRepaired entry in eva.ini.
      // Accept the optional localized samples without loading the expansion.
      if (!events.structurerepaired) {
        const voice = resolve(side === 'allied' ? 'ceva123' : side === 'russian' ? 'csof123' : 'cyur123')
        if (voice) events.structurerepaired = voice
      }
      for (const [alias, name] of Object.entries(announcements)) {
        const key = faction + '-' + alias
        const sample = media.files.has(key + '.wav') ? resolve(key) : events[name]
        if (sample) {
          events[name] = sample
          this.aliases.set(key, sample)
        }
      }
    }
    for (const [alias, raw] of Object.entries(menu)) {
      const sample = resolve(media.files.has(alias + '.wav') ? alias : raw)
      if (sample) this.aliases.set(alias, sample)
    }
    for (const [key, value] of Object.entries(
      media.ini(yr ? 'rulesmd.ini' : 'rules.ini').get('audiovisual') ?? {},
    )) {
      if (key.endsWith('sound') && Object.hasOwn(this.index.groups, lower(value)))
        this.index.globals[key.slice(0, -5)] = lower(value)
    }
  }
  get(key: string) {
    const clip = this.aliases.get(key) ?? key
    if (!clip.startsWith('sample:')) return
    const id = clip.slice(7)
    if (!this.exposed.has(id)) return
    const loose = this.media.bytes(id + '.wav')
    if (loose) return wave(loose)
    const sample = this.samples.get(id)
    if (!sample) return
    this.bag ??= this.media.bytes('audio.bag')
    if (!this.bag || sample.offset + sample.length > this.bag.length) return
    const { offset, length, rate, block, channels } = sample
    const data = this.bag.subarray(offset, offset + length)
    return wav(block ? ima(data, block, channels) : data, rate, channels)
  }
}

// Keep the small, eagerly decoded compatibility set for import checks.
export function audioClips(lib: Media) {
  const bank = new AudioLibrary(lib),
    clips = new Map<string, Buffer>()
  for (const key of bank.aliases.keys()) {
    const data = bank.get(key)
    if (data) clips.set(key, data)
  }
  return clips
}
