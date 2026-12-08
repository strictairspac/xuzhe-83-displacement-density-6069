import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  {key: 'sightAllowance', label: '每次量筒读数的额外余量', unit: 'mL', type: 'number', min: 0, max: 5, step: 0.1},
  {key: 'massAllowance', label: '电子秤读数误差', unit: 'g', type: 'number', min: 0, max: 10, step: 0.1},
  {key: 'reference', label: '课堂密度标线', unit: 'g/mL', type: 'number', min: 0.1, max: 10, step: 0.01},
]

export const scenarios: Scenario[] = [
  {name: '带教员平视', description: '以半格加 0.2 mL 估计每次液面的偏差，查看密度区间与 1.00 g/mL 标线的关系。', values: {sightAllowance: 0.2, massAllowance: 0.1, reference: 1}},
  {name: '多人轮流读数', description: '观察角度各有不同，把单次液面的额外余量放到 1.2 mL，再复核跨线道具。', values: {sightAllowance: 1.2, massAllowance: 0.2, reference: 1}},
  {name: '树脂标线对照', description: '沿用平视读数条件，以 1.30 g/mL 作树脂教具分组标线。', values: {sightAllowance: 0.2, massAllowance: 0.1, reference: 1.3}},
]
