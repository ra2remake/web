import { lightLabel } from './environment.js'
import type { BotType } from '@ra2remake/engine/apps/bridge.js'
import { theaterName, mapTitle, toolName } from './captions.js'
import { tr, caption } from '@ra2remake/view/mods/language.js'
import { clock, countryName } from './client.js'
import type { Client } from './client.js'
import type { Scene } from './scene.js'
import type { Setup } from './lobby.js'

// Describe the running setup and current public observation. No game state
// snapshot, hidden rows, local paths or mutable lobby fields are used.
export function matchNotes(
  game: Client,
  scene: Scene,
  { params, seed }: Pick<Setup, 'params' | 'seed' | 'auto'>,
  types: readonly BotType[],
) {
  const { match, entry } = game,
    config = game.rules.map.match!,
    { land } = scene
  const strategyName = (id: string) => caption(types.find((b) => b.id === id)?.label ?? id, id)
  const slots = params.get('slots')?.split(',') ?? []
  const point = (p: { x: number; y: number }) => '(' + p.x + ', ' + p.y + ')'
  const on = (value: boolean) => (value ? tr('开') : tr('关'))
  const controller = (bot: boolean) => (bot ? 'BOT' : tr('玩家'))
  const center = land.pick({ x: land.width / 2, y: land.height / 2 })
  const lines = [
    [
      params.get('yr') === '1' ? tr('尤里的复仇') : tr('红色警戒 2'),
      mapTitle(entry) + ' (' + entry.name + ')',
      theaterName(game.data.landscape.theater),
      lightLabel(game.data.landscape.lighting),
      game.online ? tr('联机对战') : tr('种子 {0}', seed),
    ].join(' · '),
    config.front
      ? [
          entry.lobby?.hint,
          tr('资金 {0}', config.credits + (config.front.bonuses[game.budget.country]?.credits ?? 0)),
          tr('战争迷雾 {0}', on(config.fogOfWar !== false)),
        ]
          .filter(Boolean)
          .join(' · ')
      : [
          tr('玩法 {0}', caption(game.data.modeLabel ?? params.get('mode') ?? '作战', 'mode')),
          tr('桥梁不可摧毁 {0}', on(!!config.solidBridges)),
          tr('桥梁不可维修 {0}', on(params.get('noHuts') === '1')),
          tr('盟友基地旁建设 {0}', on(config.allyBase !== false)),
          tr('禁止工程师潜入 {0}', on(!!config.multiEngineer)),
          tr('建造厂开局 {0}', on(params.get('yardStart') === '1')),
          tr('资金 {0}', config.credits),
          tr('初始部队 {0}', game.data.troops ?? params.get('units')),
          tr('科技 {0}', config.tech),
          config.practice ? tr('练习模式（无胜负）') : tr('快速游戏 {0}', on(config.shortGame)),
          tr('补给箱 {0}', on(config.crates)),
          tr('战争迷雾 {0}', on(config.fogOfWar !== false)),
          tr('地形已探索 {0}', on(!!config.explored)),
          tr('基地重新部署 {0}', on(config.redeploy !== false)),
          tr('常开雷达 {0}', on(!!config.alwaysRadar)),
          tr('科技建筑无敌 {0}', on(!!config.invincibleTech)),
          tr('自动维修 {0}', on(!!config.autoRepair)),
          tr('超级武器 {0}', on(config.superweapons)),
        ].join(' · '),
    ...match.players.map((id, i) => {
      const country = config.countries[id]!
      const automated = match.replay ? match.strategies[i] !== 'manual' : match.automated(id)
      return [
        tr('{0} 号 {1}', id, game.online?.start.room.seats[i]?.user ?? controller(automated)),
        countryName(country),
        tr('位置 {0}', Number(slots[i] ?? i) + 1),
        config.teams[id] ? tr('{0} 队', config.teams[id]) : tr('独立'),
        game.colors[id],
        ...(automated ? [tr('策略 {0}', strategyName(match.strategies[i]!))] : []),
      ].join(' · ')
    }),
    'MOD ' + game.data.packs.map((p) => p.id + '@' + p.version).join(' → '),
    [
      clock(game.time, game.rules.tickRate),
      tr('第 {0} 帧', game.time),
      tr('每秒 {0} 帧', game.rules.tickRate),
      tr('视角 {0}', game.player),
      game.online
        ? game.online.start.room.name
        : match.replay
          ? tr('录像回放')
          : tr('{0} 号 {1}', game.player, controller(match.automated(game.player))),
      tr('地形遮罩 {0}', on(game.shroud)),
    ].join(' · '),
    [
      tr('中心格 {0}', point(center)),
      tr('地图缩放 {0}%', Math.round(land.zoom * 100)),
      tr('屏幕缩放 {0}%', Math.round(window.devicePixelRatio * 100)),
      tr('工具 {0}{1}', toolName(game.tool), game.build ? ' ' + game.build : ''),
    ].join(' · '),
  ]
  if (scene.pointer) {
    const tile = land.pick(scene.pointer)
    lines.push(
      tr(
        '鼠标格 {0}{1}',
        point(tile),
        game.tool === 'place' ? tr(' · 预览原点 {0}', point(scene.site(tile).point)) : '',
      ),
    )
  }
  if (game.choices.length)
    lines.push(tr('选中 {0}', game.choices.map((r) => r.type + '#' + r.id + point(r)).join(tr('、'))))
  lines.push(
    tr('地图 SHA-256 {0}', entry.hash),
    tr('模拟配置 SHA-256 {0}', match.simulationHash),
    tr('表现配置 SHA-256 {0}', match.presentationHash),
  )
  return lines.join('\n')
}
