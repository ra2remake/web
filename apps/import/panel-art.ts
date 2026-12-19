import { crc32, deflateSync } from 'node:zlib'
import { check } from '@ra2remake/engine/packages/contracts/data.js'
import { palette, shp } from './sprites.js'
import type { Media } from './library.js'

export interface Picture {
  width: number
  height: number
  rgb: Buffer
}
// PCX lines are RLE-compressed and padded independently of the image width.
// The 8-bit case has a trailing VGA palette. RGB files use planar scanlines.
export function pcx(bytes: Buffer): Picture {
  check(bytes.length >= 128 && bytes[0] === 10 && bytes[2] === 1 && bytes[3] === 8, 'BAD_PCX')
  const width = bytes.readUInt16LE(8) - bytes.readUInt16LE(4) + 1
  const height = bytes.readUInt16LE(10) - bytes.readUInt16LE(6) + 1
  const planes = bytes[65]!,
    stride = bytes.readUInt16LE(66)
  check(
    (planes === 1 || planes === 3) &&
      width > 0 &&
      height > 0 &&
      stride >= width &&
      stride * height <= 4194304,
    'BAD_PCX_SIZE',
  )
  const end = bytes.length - (planes === 1 ? 769 : 0)
  check(planes === 3 || bytes[end] === 12, 'NO_PCX_PALETTE')
  const rgb = Buffer.alloc(width * height * 3),
    line = Buffer.alloc(stride * planes)
  let p = 128
  for (let y = 0; y < height; y++) {
    for (let col = 0; col < line.length; ) {
      check(p < end, 'SHORT_PCX')
      const token = bytes[p++]!
      const repeat = token >= 192,
        count = repeat ? token & 63 : 1
      check(count > 0 && col + count <= line.length && (!repeat || p < end), 'BAD_PCX_RUN')
      line.fill(repeat ? bytes[p++]! : token, col, col + count)
      col += count
    }
    for (let x = 0; x < width; x++) {
      const dest = (y * width + x) * 3,
        src = end + 1 + line[x]! * 3
      for (let c = 0; c < 3; c++) rgb[dest + c] = planes === 3 ? line[x + c * stride]! : bytes[src + c]!
    }
  }
  return { width, height, rgb }
}

function chunk(name: string, body: Buffer) {
  const out = Buffer.alloc(body.length + 12)
  out.writeUInt32BE(body.length)
  out.write(name, 4)
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, out.length - 4)), out.length - 4)
  return out
}
export function png({ width, height, rgb }: Picture, mask = false) {
  check(rgb.length === width * height * 3, 'BAD_RGB')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const stride = 3 * width,
    rows = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) rgb.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    ...(mask ? [chunk('tRNS', Buffer.from([0, 255, 0, 0, 0, 255]))] : []),
    chunk('IDAT', deflateSync(rows, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
export function poster(bytes: Buffer, pal: Buffer, frame = 0): Picture {
  const pic = shp(bytes).frame(frame)
  check(pic, 'NO_POSTER')
  const { width, height, data } = pic,
    colors = palette(pal),
    rgb = Buffer.alloc(data.length * 3)
  for (let i = 0; i < data.length; i++) rgb.writeUIntBE(colors[data[i]!]! & 0xffffff, i * 3, 3)
  return { width, height, rgb }
}
export const panels: Record<string, string> = {
  title: 'titlelg.pcx',
  intro: 'glslmd.shp',
  backdrop: 'bkgdlg.pcx',
  screen: 'multiplayselection.shp',
  lobby: 'mnscrnlcustomizebattle.shp',
  settings: 'woloptions.shp',
  'badge-allies': 'obs_alli.pcx',
  'badge-soviet': 'obs_sovi.pcx',
  'badge-yuri': 'obs_yuri.pcx',
  ally: 'load600a.pcx',
  soviet: 'load600b.pcx',
  construction: 'load600c.pcx',
  battle: 'load600d.pcx',
  off: 'mnbttn.shp',
  on: 'mnbttn.shp',
  press: 'mnbttn.shp',
  americans: 'usai.pcx',
  british: 'gbri.pcx',
  french: 'frai.pcx',
  germans: 'geri.pcx',
  russians: 'rusi.pcx',
  confederation: 'lati.pcx',
  arabs: 'arbi.pcx',
  alliance: 'japi.pcx',
  africans: 'djbi.pcx',
  yuricountry: 'yrii.pcx',
}
export function panelArt(lib: Media, key: string) {
  check(Object.hasOwn(panels, key), 'BAD_PANEL')
  const file = panels[key]!,
    bytes = lib.bytes(file)
  check(bytes, 'MISSING_PANEL')
  if (file.endsWith('.pcx')) return png(pcx(bytes), key.length > 0 && file.endsWith('i.pcx'))
  const pal =
    key === 'intro' ? 'glsmd.pal' : file === 'mnbttn.shp' ? 'mainbttn.pal' : file.replace('.shp', '.pal')
  const colors = lib.bytes(pal)
  check(colors, 'MISSING_PALETTE')
  return png(poster(bytes, colors, key === 'on' ? 1 : key === 'press' ? 2 : 0))
}
