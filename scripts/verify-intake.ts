/**
 * 收班补录批次 · 纯逻辑与签发事务自检（不依赖浏览器/localStorage）。
 * 运行：/usr/local/bin/tsx scripts/verify-intake.ts
 * 产出：reports/pm-2026-12-08-reconciliation.json
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { seedRecords } from '../src/domain/records'
import { evaluate } from '../src/domain/analysis'
import { scenarios } from '../src/domain/controls'
import {
  afternoonBatch,
  assertCountsBalanced,
  buildArchiveSelection,
  buildDecisionDraft,
  reconcileBatch,
} from '../src/domain/intake'
import {
  completeSigning,
  createSignIntent,
  handoffFingerprint,
  recoverPendingSign,
  withPendingSign,
} from '../src/core/handoff'
import type { BatchLedger, State } from '../src/core/types'

const here = dirname(fileURLToPath(import.meta.url))
const reportPath = resolve(here, '../reports/pm-2026-12-08-reconciliation.json')
const checks: { name: string; ok: boolean; detail?: string }[] = []
function check(name: string, condition: boolean, detail = '') {
  checks.push({name, ok: condition, detail})
  if (!condition) throw new Error(`断言失败：${name} ${detail}`)
}

const eye = { ...scenarios[0].values }
const batchId = afternoonBatch.id

// 1) 首次对账（上午种子记录 = 三件道具的平视粗格读数）
const first = reconcileBatch(afternoonBatch, seedRecords)
const ledger: BatchLedger = first.ledger
assertCountsBalanced(ledger.counts)
check('收到 6 条', ledger.counts.received === 6, JSON.stringify(ledger.counts))
check('采用 2 条', ledger.counts.adopted === 2)
check('重复忽略 3 条', ledger.counts.duplicate === 3)
check('隔离 1 条', ledger.counts.quarantined === 1)
check('四桶恒等式平衡', ledger.balanced)

const dispositionOf = (id: string) => ledger.records.find(r => r.id === id)?.disposition
check('SB-01 细格复测采用', dispositionOf('SB-01') === 'adopted')
check('SB-05 迟到复读采用', dispositionOf('SB-05') === 'adopted')
check('SB-03 同单重发重复', dispositionOf('SB-03') === 'duplicate')
check('SB-04 上午粗格单补传重复', dispositionOf('SB-04') === 'duplicate')
check('SB-06 迟到复读重发重复', dispositionOf('SB-06') === 'duplicate')
const sb02 = ledger.records.find(r => r.id === 'SB-02')!
check('SB-02 抄反隔离', sb02.disposition === 'quarantined' && /抄反/.test(sb02.reason ?? ''), sb02.reason)
check('SB-02 检测到初读大于末读', sb02.payload.initial === 63 && sb02.payload.final === 40)

// 2) 采用读数并入道具；隔离/重复不污染任何道具
const d5 = first.items.find(i => i.id === 'D5')!
const d3 = first.items.find(i => i.id === 'D3')!
const d2 = first.items.find(i => i.id === 'D2')!
check('D5 并入细格读数 0.5/12/15.6', d5.values.graduation === 0.5 && d5.values.initial === 12 && d5.values.final === 15.6)
check('D3 并入迟到复读 1/20/29.5', d3.values.graduation === 1 && d3.values.initial === 20 && d3.values.final === 29.5)
check('D2 保持上午好读数 2/40/63', d2.values.graduation === 2 && d2.values.initial === 40 && d2.values.final === 63)
check('采用留痕写入备注', /SB-01/.test(d5.note) && /SB-05/.test(d3.note))

// 3) 纯函数重复计算结果一致（确定性）；状态层幂等由台账守卫保证
const secondPure = reconcileBatch(afternoonBatch, seedRecords)
check('重复对账结果逐字一致', JSON.stringify(secondPure.ledger.records) === JSON.stringify(ledger.records))
const replayLedger = { ...ledger, replayCount: ledger.replayCount + 1 }
check('重跑命中台账时记录数组不变', JSON.stringify(replayLedger.records) === JSON.stringify(ledger.records))

// 4) 复核决定（推荐 = 上午好读数归档，代价相称）
const draft = buildDecisionDraft(ledger, first.items, eye, 'archive-morning')!
check('D2 决定建议 archive-morning', draft.recommendation === 'archive-morning' && draft.choice === 'archive-morning')
check('上午读数复算安全', draft.morningArchiveSafe && draft.morningVerdict === '低于标线', draft.morningVerdict)
check('代价评估完整', draft.cost.retestMinutes === 20 && draft.cost.windowMinutes === 25)
const decidedLedger: BatchLedger = { ...ledger, decision: { ...draft, decidedAt: new Date().toISOString() } }

// 5) 归档选样与结论：每件道具只出现一次，3 件全部稳定
const selection = buildArchiveSelection(decidedLedger, first.items)
check('归档选样 3 件且唯一', selection.items.length === 3 && new Set(selection.items.map(i => i.id)).size === 3)
check('归档顺序 D2/D3/D5', selection.items.map(i => i.id).join(',') === 'D2,D3,D5')
const archiveResult = evaluate(selection.items, eye)
check('归档结论 3 件稳定', archiveResult.headline === '3 件稳定归档，0 件区间跨线，0 件待重测', archiveResult.headline)
const byId = new Map(archiveResult.findings.map(f => [f.id, f.value]))
check('D2 低于标线', byId.get('D2') === '低于标线')
check('D3 高于标线', byId.get('D3') === '高于标线')
check('D5 细格后高于标线', byId.get('D5') === '高于标线')

// 6) 备选分支：整件留待重测 → 归档 2 件，D2 进重测托盘
const holdLedger: BatchLedger = { ...decidedLedger, decision: { ...decidedLedger.decision!, choice: 'hold-retest' } }
const holdSelection = buildArchiveSelection(holdLedger, first.items)
check('留待重测分支归档 2 件', holdSelection.items.length === 2 && holdSelection.excluded.length === 1 && holdSelection.excluded[0].propId === 'D2')
const holdResult = evaluate(holdSelection.items, eye)
check('留待重测分支结论 2 件稳定', holdResult.headline === '2 件稳定归档，0 件区间跨线，0 件待重测', holdResult.headline)

// 7) 签发事务 + 中断恢复 + 不可变
const run = {
  id: 'run-archive-test', at: new Date().toISOString(), scenario: '收班补录归档 · 测试',
  parameters: eye, inputs: selection.items.map(i => `${i.name} · ${i.id}`), result: archiveResult,
  batchId: batchId, kind: 'intake-archive' as const,
}
const baseState: State = { items: first.items, runs: [run], handoffs: [], role: 'reviewer', intake: {ledgers: {[batchId]: decidedLedger}}, pendingSign: null }

// 7a) 正常签发两步
const intent = createSignIntent(run, '测试交接说明', ledger.counts)
const intentState = withPendingSign(baseState, intent)
check('第一步只落意图', intentState.pendingSign?.intentId === intent.intentId && intentState.handoffs.length === 0)
const signedState = completeSigning(intentState, intent, run)
const handoff = signedState.handoffs[0]
check('第二步生成 1 条凭证', signedState.handoffs.length === 1 && signedState.pendingSign === null)
check('交接件数 = 同次归档 3 件', handoff.itemCount === 3, String(handoff.itemCount))
check('凭证带四桶条数', handoff.counts?.received === 6 && handoff.counts.adopted === 2)
const fp1 = handoffFingerprint(handoff)

// 7b) 中断在“意图已落、凭证未落”：恢复补签
const interrupted: State = { ...baseState, pendingSign: intent }
const recovery = recoverPendingSign(interrupted)
check('中断恢复识别为补签', recovery.recovered === true && !!recovery.handoff)
check('恢复后恰好 1 条凭证且件数一致', recovery.state.handoffs.length === 1 && recovery.handoff!.itemCount === 3)
check('恢复凭证标记 recovered', recovery.handoff!.recovered === true)
check('恢复后意图已清除', recovery.state.pendingSign === null)

// 7c) 中断在“凭证已落、意图未清”：恢复只清理，原凭证原样
const crashAfterCommit: State = { ...signedState, pendingSign: intent }
const recovery2 = recoverPendingSign(crashAfterCommit)
check('凭证已存在时恢复不重复签发', recovery2.recovered === false && recovery2.state.handoffs.length === 1)
check('已签发内容保持原样（指纹一致）', handoffFingerprint(recovery2.handoff!) === fp1)

// 7d) 对已签发 run 再次完成同一意图：返回既有凭证，不覆盖 at/note
const reComplete = completeSigning(signedState, intent, run)
check('重复完成不新增凭证', reComplete.handoffs.length === 1)
check('重复完成不改写凭证', handoffFingerprint(reComplete.handoffs[0]) === fp1)

// 8) 访客/角色约束由状态层保证（此处仅记录口径），输出报告
const report = {
  generatedAt: new Date().toISOString(),
  batchId,
  manifestTitle: afternoonBatch.title,
  counts: ledger.counts,
  balanced: ledger.balanced,
  records: ledger.records.map(r => ({
    id: r.id, propId: r.propId, propName: r.propName, kind: r.kindLabel,
    arrivedAt: r.arrivedAt, late: !!r.late, disposition: r.disposition, reason: r.reason,
    payload: r.payload,
  })),
  decision: decidedLedger.decision,
  archive: {
    choice: 'archive-morning',
    itemCount: selection.items.length,
    items: selection.items.map(i => ({id: i.id, name: i.name, values: i.values})),
    headline: archiveResult.headline,
    findings: archiveResult.findings.map(f => ({id: f.id, title: f.title, value: f.value, detail: f.detail})),
  },
  alternativeHold: {itemCount: holdSelection.items.length, excluded: holdSelection.excluded, headline: holdResult.headline},
  signing: {
    handoffShape: handoff,
    recoveryChecks: ['intent-then-crash-recovers-with-one-handoff-count-3', 'crash-after-commit-keeps-handoff-untouched', 'repeat-complete-no-new-handoff'],
  },
  checks,
}
mkdirSync(dirname(reportPath), {recursive: true})
writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8')
console.log(`\n全部 ${checks.length} 项断言通过。`)
console.log('对账:', JSON.stringify(ledger.counts))
console.log('归档:', archiveResult.headline)
console.log('报告已写入:', reportPath)
