import * as OpenCC from 'opencc-js'
import type { Library } from './library.js'
import type { BattleCatalog, LocalNames } from '@ra2remake/view/apps/bridge.js'
import type { Fields } from '@ra2remake/engine/packages/contracts/data.js'

const simplified = OpenCC.Converter({ from: 'tw', to: 'cn' })
const traditional = OpenCC.Converter({ from: 'cn', to: 'tw' })
const maps: Record<string, string> = {
  世仇: 'Blood Feud',
  防卫区争夺: 'Defcon 6',
  杀手本能: 'Killer Instinct',
  黄金之街: 'Streets of Gold',
  失落之湖: 'Lost Lake',
  死亡之脊: "Deadman's Ridge",
  当东方遇上最佳: 'East Meets Best',
  谭雅的训练场: "Tanya's Training Grounds",
  冰天雪地: 'Heck Freezes Over',
  沙丘巡礼: 'Dune Patrol',
  南太平洋: 'South Pacific',
  '永远的竞技场 33': 'Arena 33 Forever',
  入侵已证实: 'Invasion Confirmed',
  适者生存: 'No Wimps',
  正式锦标赛地图: 'Official Tournament Map',
  深水炸弹: 'Depth Charge',
  围攻之都: 'City Under Siege',
  战争园地: 'Fields of Battle',
  暴风天: 'Stormy Weather',
  dbltrbl: 'Double Trouble',
  孤立之海: 'Sea of Isolation',
  北极圈: 'Arctic Circle',
  宝石山谷: 'Valley of Gems',
  正面冲突: 'Head-on Collision',
  桥缝: 'Bridging the Gap',
  山多纳海峡: 'Sedona Pass',
  埃及之旅: 'Tour of Egypt',
  '德州，奥斯汀': 'Austin, Texas',
  海滩: 'Oceanside',
  脱逃: 'Breakaway',
  拯救行动: 'Rescue Mission',
  电塔: 'The Tower',
  蒙大拿非军事区: 'Montana DMZ',
  太平洋顶点: 'Pacific Heights',
  快乐踪迹: 'Happy Trails',
  万福玛利亚: 'Hail Mary',
  地狱山丘: 'The Hills Between',
  黄金国: 'El Dorado',
  心脏地带: 'Heartland',
  xmp04t8: 'A Path Beyond II',
  阿拉斯加油矿: 'Alaskan Oil Spill',
  死亡谷之女: 'Death Valley Girl',
  '正式锦标赛地图 A': 'Official Tournament Map A',
  尤里的阴谋: "Yuri's Plot",
  重入深山: 'Mount Rush More',
  雪谷: 'Snow Valley',
  四角战争: 'Four Corners',
  长征: 'The Long March',
  黄尘地带: 'Dustbowl',
  xmp30s8: 'Siberian Wastes',
  卡维利护航舰队: "Carville's Convoy",
  海市蜃楼: 'Sahara Mirage',
  美国小镇: 'Small Town, America',
  波多马克之师: 'Potomac Divide',
  双峰: 'Twin Peaks',
  死亡陷阱: 'Death Trap',
  不列兹然湖: 'Lake Blitzen',
  污水坑: 'The Pit',
  岛屿之战: 'Islands at War',
  发射中的火箭: "Rockets' Red Glare",
  满载的油桶: 'Loaded Barrels',
  草地战争: 'Turf War',
  欧帝斯之岛: 'Isle of Oades',
  秘密山谷: 'Hidden Valley',
  君王大陆: 'Sovereign Land',
  湖泊之战: 'Lakefront',
  雪地生机: "Snowball's Chance",
  西伯利亚荒原: 'Siberian Wastes',
  峡谷战争: 'Canyon Fodder',
  城市突击战: 'Urban Rush',
  山丘对决: 'Hill Showdown',
  马里布悬崖: 'Malibu Cliffs',
  '正式锦标赛地图 B': 'Official Tournament Map B',
  天寒地冻: 'Frostbite',
  恐怖岛: 'Face Down',
  火线冲突: 'Line of Fire',
  三叉路口: 'Triple Crossed',
  沙丘一角: 'A Little Piece of Dune',
  水獭复仇记: "Otter's Revenge",
  猪猡湾: 'Bay of Pigs',
  xmp20mw: 'Wild Animal Park',
  绝对巅峰: 'Top of the Hill',
  xmp28u4: 'Urban Arena',
  酷热干旱: 'Dry Heat',
  拖车屋停驻场: 'Trailer Park',
  狂野战区: 'Wild Animal Park',
  新顶点: 'New Heights',
  冷战: 'Cold War',
  白令海峡: 'Bering Strait',
  地表零: 'Ground Zero',
  爆裂物: 'Powder Keg',
  纪念谷: 'Monument Valley',
  榴霰弹堆: 'Shrapnel Mountain',
  尖峰时刻: 'Rush Hour',
  xmp24t2: 'The Great Divide',
  竞技场: 'The Arena',
  xmp07t4: 'Hammer and Sickle',
  加州高速公路: 'California Freeway',
  俄罗斯轮盘: 'Russian Roulette',
  大矿区: 'The Great Divide',
  紧要关头: 'Pinch Point',
  重返巴黎: 'Paris Revisited',
  xtn03t8: 'Official Tournament Map',
  恶劣无剩: 'No Rest for the Wicked',
  特区暴动: 'DC Uprising',
  乡村乐: 'Country Swing',
  生死斗: 'Meat Grinder',
  甲板室后座: 'Roundhouse Kick',
  曼哈顿暴行: 'Manhattan Mayhem',
  xtn03mw: 'Official Tournament Map',
  咫尺天涯: 'So Near Yet So Far',
  xmp22s8mw: 'Arctic Circle',
  海啸: 'Tsunami',
  百慕大三角洲: 'Bermuda Triangle',
  奥林巴斯山: 'Mount Olympus',
  灾难边缘: 'Disaster Area',
  城市商业区: 'Downtown',
  攻击与防御: 'Offense Defense',
  加州: 'Kalifornia',
  坚守领土: 'Territorial Imperative',
  超级大麻烦: 'Double Trouble',
  零度深寒: 'Deep Freeze',
  烈性炸药: 'High Explosive',
  冰河时代: 'Ice Age',
  '加州，尔湾': 'Irvine, California',
  陆地上的岛屿: 'Islands on the Land',
  魔法一号之魂: 'The Spirit of Mojo One',
  怪兽电影: 'Monster Movie',
  月球巡礼: 'Moon Patrol',
  大河奔流: 'River Rampage',
  成事在人: 'Sink or Swim',
  外西维亚的麻烦: 'Trouble in Transylvania',
  顽冥不灵: 'Unrepentant',
}
const unnamed: Record<string, string> = {
  dbltrbl: '超级大麻烦',
  xmp04t8: '超越之路 II',
  xmp30s8: '西伯利亚荒原',
  xmp20mw: '狂野战区',
  xmp28u4: '城市竞技场',
  xmp24t2: '大矿区',
  xmp07t4: '镰刀与锤子',
  xtn03t8: '正式锦标赛地图',
  xtn03mw: '正式锦标赛地图',
  xmp22s8mw: '北极圈',
}

export function mapNames(title: string): LocalNames | undefined {
  const [base, n] = title.split(/ · 双出生点 (\d+) 人$/)
  const key = simplified(base!)
  if (!Object.hasOwn(maps, key)) return undefined
  const cn = unnamed[key] ?? key
  return {
    en: maps[key]! + (n ? ' · Paired starts, ' + n + ' players' : ''),
    'zh-CN': cn + (n ? ' · 双出生点 ' + n + ' 人' : ''),
    'zh-TW': traditional(cn) + (n ? ' · 雙出生點 ' + n + ' 人' : ''),
  }
}

const english: Record<string, string> = {
  ghost: 'Navy SEAL',
  mind: 'Mastermind',
  yappet: 'Psychic Dominator',
  yagntc: 'Genetic Mutator',
  gaairc: 'Airforce Command HQ',
  amradr: 'Airforce Command HQ (USA)',
  yadog: 'Attack Dog',
  ydog: 'Attack Dog',
  yhvr: 'Hover Transport',
  yengineer: 'Engineer',
  init: 'Initiate',
  brute: 'Brute',
  virus: 'Virus',
  bsub: 'Boomer',
  dnoa: 'Tyrannosaurus',
  dnob: 'Brontosaurus',
  slav: 'Slave',
  cahosp: 'Civilian Hospital',
  shk: 'Tesla Trooper',
  deso: 'Desolator',
  ptroop: 'Psi Commando',
  amcv: 'Allied MCV',
  smcv: 'Soviet MCV',
  pcv: 'Yuri MCV',
  caarmr: 'National Guard Armory',
  atesla: 'Prism Tower',
  gaspysat: 'Spy Satellite Uplink',
  gacsph: 'Chronosphere',
  gaweat: 'Weather Control Device',
  shad: 'Nighthawk Transport',
  gapill: 'Pillbox',
  cow: 'Cow',
  all: 'Alligator',
  polarb: 'Polar Bear',
  josh: 'Monkey',
  tstlamp: 'Streetlight',
  camoon01: 'Launch Pad',
}
function prop(id: string) {
  if (id === 'cachig06') return '芝加哥水塔'
  if (
    id.endsWith('lmp') ||
    id === 'negred' ||
    id.includes('lamp') ||
    ['galite', 'ingalite'].includes(id) ||
    id.startsWith('calit')
  )
    return '路灯'
  if (id.startsWith('casin01')) return '停车标志'
  if (id.startsWith('carus02') || id === 'cakrmw') return '克里姆林宫围墙'
  if (id.startsWith('carus')) return '百货大楼'
  if (id.startsWith('castrt')) return '交通信号灯'
  if (id.startsWith('cafnc')) return '围栏'
  if (id === 'camoon01') return '发射平台'
  return undefined
}

// Build separate labels from the user's files. The original label guards
// against applying a stock translation over a mod or scenario override.
export function unitNames(lib: Library, view: Fields, yr: boolean) {
  const rules = lib.ini(yr ? 'rulesmd.ini' : 'rules.ini')
  const result: NonNullable<BattleCatalog['unitNames']>['ra2'] = {}
  for (const [id, row] of Object.entries(view)) {
    if (id.startsWith('mode:')) continue
    const source = (row as Fields)?.label
    if (typeof source !== 'string') continue
    const en =
      english[id] ??
      rules
        .get(id)
        ?.name?.replace(/^ZZZ\s+/i, '')
        .replace('Russain', 'Russian')
        .replace('Kremlen', 'Kremlin') ??
      source
    const cn = /\p{Script=Han}/u.test(source) ? simplified(source) : (prop(id) ?? source)
    // Preserve the installed Traditional Chinese spellings when supplied.
    const tw = /\p{Script=Han}/u.test(source) && simplified(source) !== source ? source : traditional(cn)
    result[id] = { source, en, 'zh-CN': cn, 'zh-TW': tw }
  }
  return result
}
