import { caption, resolveText, tr } from '@ra2remake/view/mods/language.js'
import type { Entry } from '@ra2remake/view/apps/bridge.js'
import type { Tool } from './client.js'

export function mapTitle(entry: Pick<Entry, 'name' | 'title' | 'names'>) {
  return entry.names ? resolveText(entry.names, entry.name) : entry.title
}

const warnings: Record<string, string> = {
  OPTIONAL_WEAPON_SKIPPED: '跳过可选武器',
  OPTIONAL_UNIT_SKIPPED: '跳过可选单位',
  OPTIONAL_PREREQUISITE_SKIPPED: '跳过可选前置条件',
  OPTIONAL_CONTENT_SKIPPED: '跳过未启用的可选内容',
  OPTIONAL_STRUCTURE_SKIPPED: '跳过可选建筑',
  BORDER_SCENERY: '地图边界装饰',
  SKIPPED_STRUCTURE: '跳过重叠建筑',
  SHIFTED_START: '出生点已调整',
  SKIPPED_CIVILIAN: '跳过中立单位',
  UNSUPPORTED_TEAM: '不支持的队伍设定',
  NO_GAME_DATA: '未载入游戏数据',
  BAD_RESOURCES: '无效的资源清单',
  INVALID_MOD: '无效的 MOD',
  MISSING_OVERLAY_LAYER: '缺少覆盖图层',
  MISSING_TILES: '缺少地块',
  UNKNOWN_TMP: '未知地形素材',
  TRIGGER_LIMIT: '触发器数量超过上限',
  BAD_TRIGGER: '无效的触发器',
  UNSUPPORTED_EVENT: '不支持的事件',
  UNBOUND_EVENT: '未绑定的事件',
  BAD_TRIGGER_DELAY: '无效的触发延迟',
  UNBOUND_TOGGLE: '未绑定的开关',
  UNSUPPORTED_ACTION: '不支持的动作',
  UNKNOWN_MAP: '找不到地图',
  BAD_SCENARIO: '场景无法载入',
  MISSING_ASSET: '资源缺失',
  MAP_DIGEST_MISMATCH: '地图内容不匹配',
  INVALID_MODE: '无效的玩法',
  INVALID_MOD_ORDER: '载入顺序无效',
  INVALID_PLAYERS: '玩家人数无效',
  EMPTY_TROOPS: '未配置初始部队',
  DUPLICATE_BASE: '重复的基地',
  INVALID_MODE_LIST: '无效的玩法列表',
  MISSING_ROW: '缺少配置项',
}

export function warningText(message: string) {
  if (message.startsWith('MISSING_VIEW '))
    return tr(
      '缺少 assets/{0}/presentation.json，部分名称和图像将使用占位显示。请从本地备份恢复。',
      message.slice('MISSING_VIEW '.length).replace(/\/presentation\.json$/, ''),
    )
  const code = message.match(/(?:^| · )([A-Z_]+)(?: |$)/)?.[1]
  if (code && Object.hasOwn(warnings, code)) return message.replace(code, tr(warnings[code]!))
  return caption(message, 'warning')
}
export function toolName(tool: Tool) {
  const labels: Record<Tool, string> = {
    select: '选择',
    place: '建造',
    sell: '出售',
    repair: '维修',
    advance: '攻击移动',
    rally: '集结',
    disguise: '伪装',
    special: '武器',
    move: '移动',
    enter: '进入',
    harvest: '采矿',
  }
  return tr(labels[tool])
}
export function strategyName(strategy: string) {
  const labels: Record<string, string> = {
    classic: '经典',
    adaptive: '强力',
    marshal: '发展',
    vanguard: '突击',
    showcase: '生产测试',
  }
  return labels[strategy] ? tr(labels[strategy]!) : strategy
}
export function armorName(id: string) {
  const armor: Record<string, string> = {
    none: '无护甲',
    flak: '布甲',
    plate: '防弹衣',
    light: '轻型',
    medium: '中型',
    heavy: '重型',
    wood: '木质',
    steel: '钢铁',
    concrete: '混凝土',
    special_1: '特殊护甲 1',
    special_2: '特殊护甲 2',
  }
  return Object.hasOwn(armor, id) ? tr(armor[id]!) : id
}
export function theaterName(id: string) {
  const themes: Record<string, string> = {
    temperate: '温带',
    snow: '雪地',
    desert: '沙漠',
    urban: '城市',
    newurban: '新城市',
    lunar: '月球',
  }
  return Object.hasOwn(themes, id) ? tr(themes[id]!) : id
}
