import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  {key: 'mass', label: '干质量', unit: 'g', type: 'number', min: 0.1, max: 2000, step: 0.1},
  {key: 'capacity', label: '量筒可读上限', unit: 'mL', type: 'number', min: 10, max: 250, step: 1},
  {key: 'graduation', label: '量筒最小一格', unit: 'mL', type: 'number', min: 0.2, max: 10, step: 0.1},
  {key: 'initial', label: '浸没前液面', unit: 'mL', type: 'number', min: 0, max: 250, step: 0.1},
  {key: 'final', label: '浸没后液面', unit: 'mL', type: 'number', min: 0, max: 250, step: 0.1},
  {key: 'setup', label: '浸没检查', type: 'select', options: ['完全浸没且无气泡', '表面附着气泡', '有部分露出水面', '夹具未计入初读']},
]

export const seedRecords: Item[] = [
  {id: 'D1', name: '磨圆铝块', group: '固体标本盘', values: {mass: 24.4, capacity: 50, graduation: 1, initial: 22, final: 31, setup: '完全浸没且无气泡'}, note: '独立沉底，入水后液面静止。'},
  {id: 'D2', name: '密封树脂环', group: '道具对照盘', values: {mass: 17.8, capacity: 100, graduation: 2, initial: 40, final: 63, setup: '完全浸没且无气泡'}, note: '环心可通水，压环的夹具已放在初读液面下。'},
  {id: 'D3', name: '实心树脂条', group: '道具对照盘', values: {mass: 11.8, capacity: 50, graduation: 1, initial: 19, final: 29, setup: '完全浸没且无气泡'}, note: '液面便于读取，留作读数条件的对照。'},
  {id: 'D4', name: '环氧浮珠', group: '道具对照盘', values: {mass: 8.1, capacity: 50, graduation: 1, initial: 20, final: 29, setup: '完全浸没且无气泡'}, note: '夹具先行入水，浸没后没有夹带气泡。'},
  {id: 'D5', name: '小玻璃坠', group: '固体标本盘', values: {mass: 6.4, capacity: 100, graduation: 2, initial: 48, final: 51, setup: '完全浸没且无气泡'}, note: '排水高度小，下轮可换细格量筒。'},
  {id: 'D6', name: '防水浮力砖', group: '固体标本盘', values: {mass: 9.6, capacity: 50, graduation: 1, initial: 22, final: 37, setup: '完全浸没且无气泡'}, note: '演示用硬壳泡沫块，外壳完整，夹具已计入初读。'},
  {id: 'D7', name: '陶瓷蜂窝片', group: '重测托盘', values: {mass: 12.3, capacity: 50, graduation: 1, initial: 25, final: 33, setup: '表面附着气泡'}, note: '侧孔挂有气泡，等排净再抄液面。'},
  {id: 'D8', name: '玻璃厚壁样片', group: '重测托盘', values: {mass: 36.7, capacity: 50, graduation: 1, initial: 36, final: 51, setup: '完全浸没且无气泡'}, note: '浸没液面超过 50 mL 量筒的最高刻线。'},
]
