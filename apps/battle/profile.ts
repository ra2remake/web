import { tr } from '@ra2remake/view/mods/language.js'
import { catalog } from '@ra2remake/game/apps/mods.js'
import {
  decodeProfile,
  encodeProfile,
  available as resolve,
  type Profile,
} from '@ra2remake/view/apps/profile.js'
import type { BattleCatalog } from '@ra2remake/view/apps/bridge.js'
export * from '@ra2remake/view/apps/profile.js'
const key = 'rts-lab.battle.settings.v1'
export function available(data: BattleCatalog, profile: Profile) {
  return resolve(data, profile, catalog)
}
export function readProfile(data: BattleCatalog) {
  const saved = decodeProfile(data, catalog, () => localStorage.getItem(key))
  if (saved.warning)
    try {
      localStorage.removeItem(key)
    } catch {
      /* storage may be disabled */
    }
  return saved
}
export function saveProfile(profile: Profile) {
  try {
    localStorage.setItem(key, encodeProfile(profile))
    return ''
  } catch {
    return tr('设置已应用至本次会话。浏览器存储不可用或导入文件过大，刷新后需重新设置。')
  }
}
