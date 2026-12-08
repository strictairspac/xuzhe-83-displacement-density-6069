import type { Finding, Item, Parameters, PlotLayout, Result, Tone } from '../core/types'

const epsilon = 1e-9
type Interval = {low: number; high: number}
type Density = {item: Item; density: number; range: Interval; crosses: boolean}
const fixed = (value: number) => value.toFixed(2)
const interval = ({low, high}: Interval, unit: string) => `${fixed(low)}–${fixed(high)} ${unit}`

function numberInput(value: string | number | undefined) {
  return value === undefined || String(value).trim() === '' ? NaN : Number(value)
}

function boundedInput(value: string | number | undefined, fallback: number, low: number, high: number) {
  const number = numberInput(value)
  return Number.isFinite(number) ? Math.max(low, Math.min(high, number)) : fallback
}

function densityChart(rows: Density[], reference: number): PlotLayout {
  const width = 530
  const left = 28
  const right = 510
  const visible = rows.slice(0, 12)
  const height = visible.length * 24 + 28
  const sampleMax = visible.reduce((max, row) => Math.max(row.range.high, max), reference)
  const x = (value: number) => left + (right - left) * value / sampleMax
  return {
    width,
    height,
    paths: [
      {points: [[left, 10], [left, height - 12], [right, height - 12]], tone: 'neutral'},
      {points: [[x(reference), 8], [x(reference), height - 12]], tone: 'warn'},
      ...visible.flatMap((row, index) => {
        const y = 20 + index * 24
        const tone: Tone = row.crosses ? 'warn' : 'good'
        const line: [number, number][] = [[x(row.range.low), y], [x(row.range.high), y]]
        const center: [number, number][] = [[x(row.density), y - 5], [x(row.density), y + 5]]
        return [{points: line, tone}, {points: center, tone}]
      }),
    ],
  }
}

/** 单道具复算结论：待重测，或给出保守密度区间与标线关系。 */
export type ItemVerdict =
  | { kind: 'retest'; reason: string }
  | {
      kind: 'density'
      status: 'below' | 'above' | 'cross'
      volume: number
      volumeRange: Interval
      density: number
      range: Interval
      crosses: boolean
      finding: Finding
    }

export function analyzeItem(item: Item, parameters: Parameters): ItemVerdict {
  const sight = boundedInput(parameters.sightAllowance, 0.2, 0, 5)
  const massError = boundedInput(parameters.massAllowance, 0.1, 0, 10)
  const reference = boundedInput(parameters.reference, 1, 0.1, 10)
  const {values, name: title, id} = item
  const retry = (detail: string): ItemVerdict => ({kind: 'retest', reason: detail})
  if (values.setup !== '完全浸没且无气泡') {
    return retry(`浸没检查：${values.setup || '尚未登记'}。复查夹具、气泡和浸没深度后重抄液面。`)
  }

  const [mass, capacity, graduation, before, after] =
    [values.mass, values.capacity, values.graduation, values.initial, values.final].map(numberInput)
  if (![mass, capacity, graduation, before, after].every(Number.isFinite)
      || mass <= 0 || mass > 2000 || capacity <= 0 || capacity > 250
      || graduation <= 0 || graduation > capacity || before < 0 || after > capacity || after <= before) {
    return retry('核对量筒容量和格距。浸没后读数须大于初读，两次液面须在量筒可读范围内。')
  }
  const volume = after - before
  const volumeError = graduation + 2 * sight
  const volumeRange = {low: volume - volumeError, high: volume + volumeError}
  if (volumeRange.low <= epsilon) {
    return retry(`排水差 ${fixed(volume)} mL，体积区间 ${interval(volumeRange, 'mL')} 触及零。换细格量筒，重新读取两次液面。`)
  }

  const density = mass / volume
  const range = {low: Math.max(0, mass - massError) / volumeRange.high, high: (mass + massError) / volumeRange.low}
  const crosses = range.low <= reference + epsilon && range.high >= reference - epsilon
  const status = crosses ? 'cross' : range.high < reference ? 'below' : 'above'
  const finding: Finding = {
    id, title,
    value: crosses ? '跨线待确认' : range.high < reference ? '低于标线' : '高于标线',
    detail: `排水 ${fixed(volume)} mL（${interval(volumeRange, 'mL')}），密度 ${fixed(density)} g/mL，区间 ${interval(range, 'g/mL')}。`,
    tone: crosses ? 'warn' : 'good',
  }
  return {kind: 'density', status, volume, volumeRange, density, range, crosses, finding}
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const reference = boundedInput(parameters.reference, 1, 0.1, 10)
  const rows: Density[] = []
  let below = 0
  let above = 0
  let onReference = 0
  let retest = 0

  const findings: Finding[] = items.map(item => {
    const verdict = analyzeItem(item, parameters)
    if (verdict.kind === 'retest') {
      retest += 1
      return {id: item.id, title: item.name, value: '待重测', detail: verdict.reason, tone: 'warn'}
    }
    rows.push({item, density: verdict.density, range: verdict.range, crosses: verdict.crosses})
    if (verdict.crosses) onReference += 1
    else if (verdict.status === 'below') below += 1
    else above += 1
    return verdict.finding
  })

  return {
    headline: items.length ? `${below + above} 件稳定归档，${onReference} 件区间跨线，${retest} 件待重测` : '请先登记道具和量筒读数',
    summary: `课堂标线为 ${fixed(reference)} g/mL。图中横线为密度区间，短竖线为点估计，贯穿各行的是课堂标线。`,
    metrics: [
      {label: '标线以下', value: `${below} 件`, detail: '密度区间的上限低于课堂标线'},
      {label: '标线以上', value: `${above} 件`, detail: '密度区间的下限高于课堂标线'},
      {label: '区间跨线', value: `${onReference} 件`, detail: '密度区间覆盖课堂标线，需要复核'},
      {label: '读数待重测', value: `${retest} 件`, detail: '检查浸没状态、两次读数和量筒格距'},
    ],
    findings,
    plot: {
      title: '道具表观密度及其读数区间', unit: 'g/mL', variant: 'range',
      marks: rows.map(({item, density}) => ({label: item.name, value: density, limit: reference})),
      ...(rows.length ? {layout: densityChart(rows, reference)} : {}),
    },
  }
}
