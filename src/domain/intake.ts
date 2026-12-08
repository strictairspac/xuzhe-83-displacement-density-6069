import type { BatchCounts, Parameters } from '../core/types'
import { seedRecords } from './records'
import { analyzeItem } from './analysis'

/**
 * 收班补录批次核对（浮尺教室 · 2026-12-08 下午批次）。
 *
 * 业务口径：
 * - 上午三件道具各有一次平视粗格读数（即种子记录 D2/D3/D5 的当前值）。
 * - 下午批次 6 条回传：1 条细格复测（采用）、1 条迟到的独立复读（采用）、
 *   3 条重复回传（重复忽略）、1 条把前后液面抄反的复查回传（隔离）。
 * - 对账恒等式：received = adopted + duplicate + quarantined。
 * - 同一 batchId 重新运行只回放台账，不新增任何读数记录。
 * - 被隔离的抄反记录绝不进入归档；对应道具可用上午的有效好读数归档，
 *   或整件留待重测，由复核员按课堂可承担的复核代价决定。
 */

export type Disposition = 'adopted' | 'duplicate' | 'quarantined'
export type ReadingKind =
  | 'morning-coarse'
  | 'fine-retest'
  | 'review-return'
  | 'duplicate-return'
  | 'late-arrival'

export interface ReadingPayload {
  mass: number
  capacity: number
  graduation: number
  initial: number
  final: number
}

export interface ReadingRecord {
  id: string
  batchId: string
  propId: string
  propName: string
  kind: ReadingKind
  kindLabel: string
  channel: string
  /** 回单填写/发出时间（场景时间，+08:00）。 */
  submittedAt: string
  /** 记录实际到站时间；晚于批次截止即迟到。 */
  arrivedAt: string
  late?: boolean
  gridLabel: string
  payload: ReadingPayload
  /** 内容身份键：同一条读数的多次回传共享同一个键。 */
  dedupKey: string
  /** 重复时指向被重复的条号或上午基线键。 */
  duplicateOf?: string
  disposition?: Disposition
  reason?: string
  adoptedItemId?: string
}

export interface BatchManifest {
  id: string
  title: string
  date: string
  cutoffAt: string
  shiftEndAt: string
  operator: string
  note: string
  /** 本次归档覆盖的三件道具及其固定顺序。 */
  trioPropIds: [string, string, string]
  records: ReadingRecord[]
}

export type DecisionChoice = 'archive-morning' | 'hold-retest'

export interface CostAssessment {
  retestMinutes: number
  crew: string
  equipment: string
  /** 收班前剩余可支配分钟（按批次到站与下班时间估算）。 */
  windowMinutes: number
  /** 次班是否可承接完整重测（志愿者与细格量筒排班）。 */
  nextShiftCapacity: boolean
  note: string
}

export interface QuarantineDecision {
  batchId: string
  propId: string
  voidedRecordId: string
  recommendation: DecisionChoice
  choice: DecisionChoice
  decidedBy: 'reviewer'
  decidedAt?: string
  morningVerdict: string
  morningDetail: string
  morningArchiveSafe: boolean
  cost: CostAssessment
  rationale: string
  followUpTicket: string
}

export interface BatchLedger {
  batchId: string
  title: string
  processedAt: string
  records: ReadingRecord[]
  counts: BatchCounts
  balanced: boolean
  propIds: string[]
  /** 处理开始时三件道具的上午读数快照（用于跨批次去重与回退归档）。 */
  baseline: Record<string, ReadingPayload>
  decision?: QuarantineDecision
  archiveRunId?: string
  status: 'received' | 'archived'
  replayCount: number
}

export interface IntakeState {
  ledgers: Record<string, BatchLedger>
}

export interface ReconcileOutcome {
  ledger: BatchLedger
  /** 被采用读数更新后的道具记录（其余道具保持上午读数）。 */
  items: import('../core/types').Item[]
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

export function contentFingerprint(p: ReadingPayload): string {
  return [p.mass, p.capacity, p.graduation, p.initial, p.final].map(round3).join('|')
}

export function contentKey(propId: string, p: ReadingPayload): string {
  return `${propId}:${contentFingerprint(p)}`
}

const SCENARIO_DATE = '2026-12-08'
const at = (hm: string) => `${SCENARIO_DATE}T${hm}:00+08:00`

/** 下午补录批次原始回单（6 条）。处置结果由 reconcileBatch 计算，不在此硬编码。 */
export const afternoonBatch: BatchManifest = {
  id: 'BATCH-20261208-PM',
  title: '12月8日收班补录批次（三件道具）',
  date: SCENARIO_DATE,
  cutoffAt: at('17:30'),
  shiftEndAt: at('18:00'),
  operator: '录入员 · 陈',
  note: '收班前汇总下午批次：细格复测、复查回传、重复回传与迟到读数一并核对。',
  trioPropIds: ['D2', 'D3', 'D5'],
  records: [
    {
      id: 'SB-01', batchId: 'BATCH-20261208-PM', propId: 'D5', propName: '小玻璃坠',
      kind: 'fine-retest', kindLabel: '细格复测',
      channel: '下午细格量筒复测 · 复核员 林',
      submittedAt: at('16:05'), arrivedAt: at('16:05'),
      gridLabel: '细格 0.5 mL · 50 mL 量筒',
      payload: {mass: 6.4, capacity: 50, graduation: 0.5, initial: 12.0, final: 15.6},
      dedupKey: 'D5:6.4|50|0.5|12|15.6',
    },
    {
      id: 'SB-02', batchId: 'BATCH-20261208-PM', propId: 'D2', propName: '密封树脂环',
      kind: 'review-return', kindLabel: '复查回传（液面抄反）',
      channel: '复查回单 · 志愿者 周（微信群回传）',
      submittedAt: at('16:20'), arrivedAt: at('16:31'),
      gridLabel: '粗格 2 mL · 100 mL 量筒',
      payload: {mass: 17.8, capacity: 100, graduation: 2, initial: 63, final: 40},
      dedupKey: 'D2:17.8|100|2|63|40',
    },
    {
      id: 'SB-03', batchId: 'BATCH-20261208-PM', propId: 'D5', propName: '小玻璃坠',
      kind: 'duplicate-return', kindLabel: '重复回传',
      channel: '同一细格复测回单二次发送 · 录入员 陈',
      submittedAt: at('16:40'), arrivedAt: at('16:40'),
      gridLabel: '细格 0.5 mL · 50 mL 量筒',
      payload: {mass: 6.4, capacity: 50, graduation: 0.5, initial: 12.0, final: 15.6},
      dedupKey: 'D5:6.4|50|0.5|12|15.6',
      duplicateOf: 'SB-01',
    },
    {
      id: 'SB-04', batchId: 'BATCH-20261208-PM', propId: 'D5', propName: '小玻璃坠',
      kind: 'duplicate-return', kindLabel: '重复回传（上午粗格单补传）',
      channel: '上午平视粗格读数拍照补传 · 录入员 陈',
      submittedAt: at('16:44'), arrivedAt: at('16:44'),
      gridLabel: '粗格 2 mL · 100 mL 量筒',
      payload: {mass: 6.4, capacity: 100, graduation: 2, initial: 48, final: 51},
      dedupKey: 'D5:6.4|100|2|48|51',
      duplicateOf: 'morning:D5',
    },
    {
      id: 'SB-05', batchId: 'BATCH-20261208-PM', propId: 'D3', propName: '实心树脂条',
      kind: 'late-arrival', kindLabel: '迟到的独立平视复读',
      channel: '迟到读数 · 志愿者 吴（闭班前送到观察台）',
      submittedAt: at('17:12'), arrivedAt: at('17:46'), late: true,
      gridLabel: '粗格 1 mL · 50 mL 量筒',
      payload: {mass: 11.8, capacity: 50, graduation: 1, initial: 20.0, final: 29.5},
      dedupKey: 'D3:11.8|50|1|20|29.5',
    },
    {
      id: 'SB-06', batchId: 'BATCH-20261208-PM', propId: 'D3', propName: '实心树脂条',
      kind: 'duplicate-return', kindLabel: '重复回传（迟到复读重发）',
      channel: 'SB-05 回单在群内重发 · 志愿者 吴',
      submittedAt: at('17:55'), arrivedAt: at('17:55'),
      gridLabel: '粗格 1 mL · 50 mL 量筒',
      payload: {mass: 11.8, capacity: 50, graduation: 1, initial: 20.0, final: 29.5},
      dedupKey: 'D3:11.8|50|1|20|29.5',
      duplicateOf: 'SB-05',
    },
  ],
}

/** 从当前道具记录中取出三件道具的上午读数快照（首次装载时即种子粗格读数）。 */
export function baselineFromItems(items: import('../core/types').Item[], propIds: string[]): Record<string, ReadingPayload> {
  const baseline: Record<string, ReadingPayload> = {}
  for (const id of propIds) {
    const item = items.find(row => row.id === id)
    if (!item) continue
    const v = item.values
    baseline[id] = {
      mass: Number(v.mass), capacity: Number(v.capacity), graduation: Number(v.graduation),
      initial: Number(v.initial), final: Number(v.final),
    }
  }
  return baseline
}

function validatePayload(p: ReadingPayload): string {
  const numbers = [p.mass, p.capacity, p.graduation, p.initial, p.final]
  if (!numbers.every(Number.isFinite)) return '读数含非数值字段。'
  if (p.mass <= 0 || p.mass > 2000) return '干质量超出登记范围。'
  if (p.capacity <= 0 || p.capacity > 250) return '量筒容量超出登记范围。'
  if (p.graduation <= 0 || p.graduation > p.capacity) return '最小格距非法或大于量筒容量。'
  if (p.initial < 0 || p.final > p.capacity) return '液面超出量筒可读范围。'
  if (p.initial > p.final) {
    return `前后液面抄反：浸没前 ${p.initial} mL 大于浸没后 ${p.final} mL，回单把前后液面倒置，整条隔离待核。`
  }
  if (p.initial === p.final) return '前后两次液面相同，排水差为零，读数不可用。'
  return ''
}

/**
 * 纯函数对账：对一批回单逐条判定 adopted / duplicate / quarantined。
 * 不修改入参；同一批次的幂等由状态层按 batchId 台账保证。
 */
export function reconcileBatch(manifest: BatchManifest, items: import('../core/types').Item[]): ReconcileOutcome {
  const propIds = [...manifest.trioPropIds]
  const baseline = baselineFromItems(items, propIds)
  const baselineKeys = new Set<string>()
  const baselineFps = new Set<string>()
  for (const propId of propIds) {
    const b = baseline[propId]
    if (!b) continue
    baselineKeys.add(`morning:${propId}`)
    baselineKeys.add(contentKey(propId, b))
    baselineFps.add(contentFingerprint(b))
  }

  const seenKeys = new Map<string, string>()   // 内容键 -> 首次采用条号
  const seenFps = new Map<string, string>()
  const records: ReadingRecord[] = []
  const counts: BatchCounts = {received: manifest.records.length, adopted: 0, duplicate: 0, quarantined: 0}

  for (const raw of manifest.records) {
    const record: ReadingRecord = {...raw, payload: {...raw.payload}}
    const invalid = validatePayload(record.payload)
    if (invalid) {
      record.disposition = 'quarantined'
      record.reason = invalid
      counts.quarantined += 1
      records.push(record)
      continue
    }
    const fp = contentFingerprint(record.payload)
    const duplicateKeyOwner = seenKeys.get(record.dedupKey) ?? (baselineKeys.has(record.dedupKey) ? `morning:${record.propId}` : undefined)
      ?? seenKeys.get(contentKey(record.propId, record.payload))
    const duplicateFpOwner = seenFps.get(fp) ?? (baselineFps.has(fp) ? `morning:${record.propId}` : undefined)
    if (duplicateKeyOwner || duplicateFpOwner || record.duplicateOf) {
      record.disposition = 'duplicate'
      record.reason = `重复回传：与${record.duplicateOf ?? duplicateKeyOwner ?? duplicateFpOwner}的读数完全一致，只登记一次，本条忽略不新增记录。`
      counts.duplicate += 1
      records.push(record)
      continue
    }
    record.disposition = 'adopted'
    record.adoptedItemId = record.propId
    record.reason = record.kind === 'late-arrival'
      ? '迟到但在收班截止前送到的有效独立复读，予以采用并更新该道具当前读数。'
      : record.kind === 'fine-retest'
        ? '细格复测精度优于上午粗格读数，采用为该道具当前读数（上午粗格单留档）。'
        : '有效补录读数，予以采用。'
    counts.adopted += 1
    seenKeys.set(record.dedupKey, record.id)
    seenKeys.set(contentKey(record.propId, record.payload), record.id)
    seenFps.set(fp, record.id)
    records.push(record)
  }

  const balanced = counts.received === counts.adopted + counts.duplicate + counts.quarantined
  const ledger: BatchLedger = {
    batchId: manifest.id,
    title: manifest.title,
    processedAt: new Date().toISOString(),
    records,
    counts,
    balanced,
    propIds,
    baseline,
    status: 'received',
    replayCount: 0,
  }
  const nextItems = applyAdoptions(items, ledger)
  return {ledger, items: nextItems}
}

/** 把采用条目的读数合并进对应道具（同一件道具至多一条采用；重复/隔离不产生任何写入）。 */
export function applyAdoptions(items: import('../core/types').Item[], ledger: BatchLedger): import('../core/types').Item[] {
  const adopted = ledger.records.filter(r => r.disposition === 'adopted')
  if (!adopted.length) return items
  return items.map(item => {
    const hit = adopted.find(r => r.propId === item.id)
    if (!hit) return item
    const tag = `【补录 ${hit.id}·${hit.kindLabel} ${hit.submittedAt.slice(11, 16)} 采用】`
    const note = item.note.includes(tag) ? item.note : `${item.note || '—'} ${tag}`.trim()
    return {
      ...item,
      values: {
        ...item.values,
        mass: hit.payload.mass,
        capacity: hit.payload.capacity,
        graduation: hit.payload.graduation,
        initial: hit.payload.initial,
        final: hit.payload.final,
      },
      note,
    }
  })
}

export const REVIEW_COST: CostAssessment = {
  retestMinutes: 20,
  crew: '复核员 1 名 + 录入员 1 名',
  equipment: '细格量筒 1 只、辅助夹具、清水与刻度复核单',
  windowMinutes: 25,
  nextShiftCapacity: true,
  note: '完整重测含重排夹具、两次平视读数、保守区间复算与交叉核对；次班有复核员与细格量筒排班，可承接工单。',
}

/**
 * 依据上午好读数在所选方案下的复算结果与复核代价，给出处置建议。
 * 规则：上午读数通过协议校验且能产出密度区间（非待重测）→ 建议先用上午好读数归档；
 * 若上午读数本身触零/浸没检查失败 → 建议整件留待重测。
 */
export function buildDecisionDraft(
  ledger: BatchLedger,
  items: import('../core/types').Item[],
  parameters: Parameters,
  choice?: DecisionChoice,
): QuarantineDecision | undefined {
  const voided = ledger.records.find(r => r.disposition === 'quarantined')
  if (!voided) return undefined
  const propId = voided.propId
  const morningItem = items.find(item => item.id === propId)
  const verdict = morningItem ? analyzeItem(morningItem, parameters) : undefined
  const verdictLabel = verdict?.kind === 'density' ? verdict.finding.value : '待重测'
  const verdictDetail = verdict?.kind === 'density' ? verdict.finding.detail : verdict?.kind === 'retest' ? verdict.reason : '缺少上午记录。'
  const morningArchiveSafe = verdict?.kind === 'density'
  const recommendation: DecisionChoice = morningArchiveSafe ? 'archive-morning' : 'hold-retest'
  const finalChoice: DecisionChoice = choice ?? recommendation
  const cost: CostAssessment = {...REVIEW_COST}
  const rationale = finalChoice === 'archive-morning'
    ? `抄反回传 ${voided.id} 已整条隔离，不作为任何结论输入；${voided.propName}（${propId}）上午平视粗格读数仍在档且协议完整，按当前平视方案复算为「${verdictLabel}」（${verdictDetail}），体积下限未碰零、区间不属待重测。此刻整件重测约需 ${cost.retestMinutes} 分钟双人复核与细格量筒，而收班窗口仅剩约 ${cost.windowMinutes} 分钟且交接签发必须完成；抄反只证明回传环节出错，不否定上午好读数。按课堂可承担的复核代价，先用上午好读数把该道具并入本次归档（本周多定一组），同时把复查回传差错开成次班复查工单，不阻塞交接。`
    : `上午读数在当前方案下复算为「${verdictLabel}」（${verdictDetail}），不足以稳定归档；抄反的复查回传又不可用。若强行归档会把不确定结论交给下一班，按课堂复核代价应将整件列入重测托盘，由次班用细格量筒重测两次液面后再归档。`
  return {
    batchId: ledger.batchId,
    propId,
    voidedRecordId: voided.id,
    recommendation,
    choice: finalChoice,
    decidedBy: 'reviewer',
    morningVerdict: verdictLabel,
    morningDetail: verdictDetail,
    morningArchiveSafe,
    cost,
    rationale,
    followUpTicket: `次班复查工单：核对 ${voided.propName}（${propId}）复查回传抄反原因（${voided.channel}），用细格量筒双人轮读复测并回传规范读数单；隔离条 ${voided.id} 留存备查。`,
  }
}

/** 归档选样：每件道具只出现一次；选择留待重测的隔离道具不进入本次归档。 */
export function buildArchiveSelection(
  ledger: BatchLedger,
  items: import('../core/types').Item[],
): {items: import('../core/types').Item[]; excluded: {propId: string; name: string; reason: string}[]} {
  const excluded: {propId: string; name: string; reason: string}[] = []
  const selected: import('../core/types').Item[] = []
  for (const propId of ledger.propIds) {
    const item = items.find(row => row.id === propId)
    if (!item) continue
    const voided = ledger.records.find(r => r.disposition === 'quarantined' && r.propId === propId)
    const replaced = ledger.records.some(r => r.disposition === 'adopted' && r.propId === propId)
    if (voided && !replaced && ledger.decision?.choice === 'hold-retest') {
      excluded.push({propId, name: item.name, reason: `抄反回传 ${voided.id} 隔离，复核决定整件留待重测。`})
      continue
    }
    selected.push(item)
  }
  return {items: selected, excluded}
}

/** 计数对账断言，供界面与校验脚本共用。 */
export function assertCountsBalanced(counts: BatchCounts): void {
  if (counts.received !== counts.adopted + counts.duplicate + counts.quarantined) {
    throw new Error(`读数条数对账不平：收到 ${counts.received} ≠ 采用 ${counts.adopted} + 重复忽略 ${counts.duplicate} + 隔离 ${counts.quarantined}`)
  }
}

/** 便捷：首次装载时三件道具的上午读数应与种子数据一致（供自检）。 */
export function morningTrioSeedItems(): import('../core/types').Item[] {
  return afternoonBatch.trioPropIds.map(id => seedRecords.find(item => item.id === id)!).filter(Boolean)
}
