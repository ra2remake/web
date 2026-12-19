import type { UnitBriefing } from '@ra2remake/view/apps/bridge.js'
import type { Ini } from './ww.js'

// EVA.INI also contains long, on-demand unit explanations. Its topic names
// aren't rules IDs. The two narrators sometimes use different spellings.
const aliases: Record<string, string> = {
  rocketeer: 'jumpjet',
  ifv: 'fv',
  shocktrooper: 'shk',
  destroyer: 'dest',
  v3: 'v3',
  spy: 'spy',
  aegis: 'aegis',
  desolator: 'deso',
  seal: 'ghost',
  miragetank: 'mgtk',
  apocalypse: 'apoc',
  chronolegion: 'cleg',
  kirov: 'zep',
  aircraftcarrier: 'carrier',
  sub: 'sub',
  terrordrone: 'dron',
  intruder: 'orca',
  crazyivan: 'ivan',
  dreadnought: 'dred',
  prismtank: 'sref',
  squid: 'sqd',
  gi: 'e1',
  seascorpion: 'hyd',
  boomer: 'bsub',
  brute: 'brute',
  chaos: 'caos',
  chaosdrone: 'caos',
  yurieng: 'yengineer',
  floatdisc: 'disk',
  gattank: 'ytnk',
  initiate: 'init',
  lasher: 'ltnk',
  magnetron: 'tele',
  mastermind: 'mind',
  mcvyuri: 'pcv',
  slave: 'slav',
  slaveminer: 'smin',
  virus: 'virus',
  yuriclone: 'yuri',
  yuriprime: 'yuripr',
  barracksyuri: 'yabrck',
  batlabyuri: 'yatech',
  bioriactor: 'yapowr',
  bioreactor: 'yapowr',
  wallyuri: 'gafwll',
  cloningvat: 'naclon',
  clonevat: 'naclon',
  gatcannon: 'yaggun',
  grinder: 'yagrnd',
  psychicsensor: 'napsis',
  psychsensor: 'napsis',
  psychictower: 'yapsyt',
  psychtower: 'yapsyt',
  subpen: 'yayard',
  tankbunk: 'natbnk',
  yuriwar: 'yaweap',
  geneticmut: 'yagntc',
  psychicdomin: 'yappet',
  battlefortress: 'bfrt',
  blackeagle: 'beag',
  grandcannon: 'gtgcan',
  guardiangi: 'ggi',
  robotcontrol: 'garobo',
  robottank: 'robo',
  sniper: 'snipe',
  tankdestroyer: 'tnkd',
  battlebunker: 'nabnkr',
  boris: 'boris',
  demotruck: 'dtruck',
  industrialplant: 'naindp',
  lasercosmo: 'lunr',
  siegechopper: 'schp',
  terrorist: 'terror',
  teslatank: 'ttnk',
  techhospital: 'cahosp',
  techmachshop: 'camach',
  techsecretlab: 'caslab',
}

export function briefings(eva: Ini, yr: boolean, resolve: (id: string) => string | undefined) {
  const results: UnitBriefing[] = []
  for (const [key, row] of eva) {
    const match = /^unit_(eva|sofia)_([a-z0-9_]+)$/.exec(key)
    if (!match) continue
    const speaker = match[1] === 'eva' ? 'allies' : 'soviet'
    const sample = row[speaker === 'allies' ? 'allied' : 'russian']
    const clip = sample && resolve(sample)
    if (!clip) continue
    const topic = match[2]!
    // Legacy Psi Corps and the later clone have separate descriptions.
    // Unmatched topics (e.g. spy planes and powers) stay in the audio list.
    const unit =
      topic === 'engineer'
        ? speaker === 'allies'
          ? 'engineer'
          : 'sengineer'
        : topic === 'psicorpse' && !yr
          ? 'yuri'
          : Object.hasOwn(aliases, topic)
            ? aliases[topic]
            : undefined
    results.push({ speaker, clip, topic, ...(unit ? { unit } : {}) })
  }
  return results
}
