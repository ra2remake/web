import { check, identifier, record } from '@ra2remake/engine/packages/contracts/data.js'
import { Library } from '../dist/apps/import/library.js'
import { mediaLayer, MediaStack } from '../dist/apps/import/resources.js'
import { actorPreview } from '../dist/apps/import/graphics.js'
import { actorStyle } from '../dist/apps/import/effects.js'
import { Bank } from '../dist/apps/import/bank.js'
import { AudioLibrary } from '../dist/apps/import/audio.js'

// Read-only. Only logical names from installed layers reach the existing
// decoders. Neither the file index nor audio archive is exposed to clients.
export function editorMedia(ctx, q, layers) {
  const source = q.get('source'),
    official = q.get('official') === '1'
  const include = q.getAll('include')
  check(!source || ctx.mods.has(source), 'UNKNOWN_MOD')
  check(include.length <= 256, 'INVALID_DEPENDENCIES')
  const packs = layers(
    ctx,
    undefined,
    official ? [] : [...include, ...(source ? [source] : [])],
    source !== 'ww:ra2',
  )
  const ids = packs
    .map((p) => p.id)
    .filter((id) => ctx.mods.has(id) && (!official || id === 'ww:ra2' || id === 'ww:yr'))
  const key = JSON.stringify(ids)
  if (ctx.media?.key === key) return ctx.media
  // Custom bitmap previews also work before the official media is imported.
  const metadata = Object.keys(ctx.atlas).length
    ? new Library()
    : {
        atlas: { temperate: { ext: 'tem', letter: 't' } },
        ini: () => new Map(),
      }
  const media = new MediaStack(
    metadata,
    ids.map((id) => {
      const item = ctx.mods.get(id)
      return mediaLayer(id, item.folder, undefined, undefined, item.media)
    }),
  )
  const yr = media.files.has('artmd.ini')
  const rules = media.ini(yr ? 'rulesmd.ini' : 'rules.ini'),
    art = media.ini(yr ? 'artmd.ini' : 'art.ini')
  let audio
  try {
    audio = new AudioLibrary(media, yr)
  } catch {
    /* Damaged audio must not hide available graphics. */
  }
  function preview({ id, row, theater, resource }) {
    identifier(id)
    check(
      Object.hasOwn(media.atlas, theater) &&
        record(row) &&
        record(row.unit) &&
        record(row.product) &&
        record(row.appearance),
      'INVALID_UNIT',
    )
    const bank = actorPreview(
      new Bank(media, theater),
      art,
      rules,
      id,
      row,
      !official && record(resource) ? resource : undefined,
    )
    const groups = {}
    for (const name of Object.values(bank.index.actors?.[id]?.sounds ?? {})) {
      const g = audio?.index.groups[name]
      if (g) groups[name] = g
    }
    bank.index.sounds = { groups, globals: {}, briefings: [], eva: {} }
    return bank.serialize()
  }
  function references({ units, theater }) {
    check(
      record(units) && Object.keys(units).length <= 8192 && Object.hasOwn(media.atlas, theater),
      'INVALID_UNIT',
    )
    const bank = new Bank(media, theater),
      rows = []
    for (const [id, a] of Object.entries(units)) {
      if (!record(a)) continue
      const data = art.get(a.art) ?? {}
      const files = new Set()
      const rule = rules.get(id) ?? {}
      const model = (name) => {
        if (!name) return
        for (const ext of ['.vxl', '.hva']) {
          const file = name.toLowerCase() + ext
          if (media.files.has(file)) files.add(file)
        }
      }
      if (a.voxel) {
        const name = String(a.image)
        for (const part of ['', 'tur', 'barl']) model(name + part)
        if (rule.spawns) model(name + 'wo')
        if (rule.unloadingclass) {
          model(rule.unloadingclass)
          model(rule.unloadingclass + 'tur')
        }
        for (const [k, n] of Object.entries(rule)) if (k.endsWith('turretindex')) model(name + 'tur' + n)
        if (rule.deployinganim) {
          const anim = rule.deployinganim.toLowerCase()
          const sprite = bank.find((art.get(anim)?.image ?? anim).toLowerCase(), false)
          if (sprite) files.add(sprite)
        }
      } else {
        if (rule.turretanim) {
          model(rule.turretanim)
          model(rule.turretanim.replace(/tur$/i, 'barl'))
        }
        const file = bank.find(String(a.image ?? ''), !!a.theater, /^(true|yes|1)$/i.test(data.theater))
        if (file) files.add(file)
      }
      const icon = bank.find(String(a.cameo ?? ''), false)
      if (icon) files.add(icon)
      for (const [k, v] of Object.entries(data)) {
        if (
          !/^(buildup|bibshape|(?:idle|active|special|super|production|underdoor|deploying|underroofdoor|roofdeploying)anim\w*)$/.test(
            k,
          )
        )
          continue
        const name = v.toLowerCase(),
          file = bank.find((art.get(name)?.image ?? name).toLowerCase())
        if (file) files.add(file)
      }
      const sounds = Object.values(actorStyle(rule, data, a).sounds).filter(
        (name) => audio?.index.groups[name],
      )
      if (files.size || sounds.length) rows.push({ id, files: [...files], sounds: [...new Set(sounds)] })
    }
    return rows
  }
  return (ctx.media = { key, preview, references, clip: (id) => audio?.get(id) })
}
