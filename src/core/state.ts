import { fields, seedRecords } from '../domain/records'
import { controls, scenarios } from '../domain/controls'
import {
  afternoonBatch,
  assertCountsBalanced,
  buildArchiveSelection,
  buildDecisionDraft,
  reconcileBatch,
  type BatchManifest,
  type BatchLedger,
  type DecisionChoice,
  type IntakeState,
} from '../domain/intake'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import { completeSigning, createSignIntent, recoverPendingSign, withPendingSign } from './handoff'
import type { Handoff, Item, Parameters, Role, Snapshot, State } from './types'

export type BatchActionResult = {
  ok: boolean
  error?: string
  /** true 表示命中已处理台账：重跑没有新增任何记录。 */
  replay?: boolean
  ledger?: BatchLedger
  run?: Snapshot
  handoff?: Handoff
  recovered?: boolean
  dropped?: boolean
  excluded?: { propId: string; name: string; reason: string }[]
}

export function createWorkspace() {
  let current: State = readState() ?? {
    items: structuredClone(seedRecords),
    runs: [],
    handoffs: [],
    role: 'operator',
    intake: {ledgers: {}},
    pendingSign: null,
  }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  function intakeOf(state: State): IntakeState {
    return state.intake ?? {ledgers: {}}
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      const run = current.runs.find(item => item.id === runId)
      if (!run) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const ledger = run.batchId ? intakeOf(current).ledgers[run.batchId] : undefined
      const handoff: Handoff = {
        runId,
        at: new Date().toISOString(),
        note: note.trim(),
        itemCount: run.inputs.length,
        ...(run.batchId ? {batchId: run.batchId} : {}),
        ...(ledger?.counts ? {counts: ledger.counts} : {}),
      }
      return commit({ ...current, handoffs: [handoff, ...current.handoffs] })
    },

    /** 接收（或幂等重跑）一个补录批次。同一 batchId 只处理一次，重跑仅累加回放计数。 */
    ingestBatch(manifest: BatchManifest = afternoonBatch): BatchActionResult {
      if (current.role !== 'operator') return {ok: false, error: '请切换到录入员接收补录批次。'}
      const ledgers = intakeOf(current).ledgers
      const existing = ledgers[manifest.id]
      if (existing) {
        const ledger: BatchLedger = {...existing, replayCount: existing.replayCount + 1}
        const intake: IntakeState = {ledgers: {...ledgers, [manifest.id]: ledger}}
        const error = commit({...current, intake})
        return error ? {ok: false, error} : {ok: true, replay: true, ledger}
      }
      try {
        const {ledger, items} = reconcileBatch(manifest, current.items)
        assertCountsBalanced(ledger.counts)
        const intake: IntakeState = {ledgers: {...ledgers, [manifest.id]: ledger}}
        const error = commit({...current, items, intake})
        return error ? {ok: false, error} : {ok: true, replay: false, ledger}
      } catch (cause) {
        return {ok: false, error: cause instanceof Error ? cause.message : '批次核对失败，请检查回单数据。'}
      }
    },

    /** 复核员对隔离道具做归档/重测决定；建议由上午好读数复算结果与复核代价生成。 */
    confirmDecision(batchId: string, choice: DecisionChoice): BatchActionResult {
      if (current.role !== 'reviewer') return {ok: false, error: '请切换到复核员确认处置决定。'}
      const ledger = intakeOf(current).ledgers[batchId]
      if (!ledger) return {ok: false, error: '请先接收补录批次。'}
      if (ledger.status === 'archived' || ledger.archiveRunId) {
        return {ok: false, error: '同次归档结论已生成，决定已锁定；已签发内容保持原样。'}
      }
      const draft = buildDecisionDraft(ledger, current.items, {...scenarios[0].values}, choice)
      if (!draft) return {ok: false, error: '本批次没有隔离记录，无需处置决定。'}
      const decision = {...draft, choice, decidedAt: new Date().toISOString()}
      const nextLedger: BatchLedger = {...ledger, decision}
      const intake: IntakeState = {ledgers: {...intakeOf(current).ledgers, [batchId]: nextLedger}}
      const error = commit({...current, intake})
      return error ? {ok: false, error} : {ok: true, ledger: nextLedger}
    },

    /** 按已确认决定生成同次归档演算快照；重复调用返回同一份快照，不新增演算。 */
    archiveBatch(batchId: string): BatchActionResult {
      if (current.role === 'reader') return {ok: false, error: '访客仅可查看已有结论。'}
      const ledger = intakeOf(current).ledgers[batchId]
      if (!ledger) return {ok: false, error: '请先接收补录批次。'}
      if (ledger.status === 'archived' && ledger.archiveRunId) {
        const run = current.runs.find(item => item.id === ledger.archiveRunId)
        return run ? {ok: true, replay: true, run, ledger} : {ok: false, error: '归档演算记录不存在。'}
      }
      if (!ledger.decision) return {ok: false, error: '请复核员先确认抄反记录的处置决定。'}
      const parameters: Parameters = {...scenarios[0].values}
      const selection = buildArchiveSelection(ledger, current.items)
      if (!selection.items.length) return {ok: false, error: '本次归档没有可纳入的道具。'}
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario: `收班补录归档 · ${ledger.title}`,
          parameters,
          inputs: selection.items.map(item => item.name + ' · ' + item.id),
          result: evaluate(selection.items, parameters),
          batchId: ledger.batchId,
          kind: 'intake-archive',
        }
        const nextLedger: BatchLedger = {...ledger, archiveRunId: run.id, status: 'archived'}
        const intake: IntakeState = {ledgers: {...intakeOf(current).ledgers, [batchId]: nextLedger}}
        const error = commit({...current, runs: [run, ...current.runs], intake})
        return error ? {ok: false, error} : {ok: true, run, ledger: nextLedger, excluded: selection.excluded}
      } catch (cause) {
        return {ok: false, error: cause instanceof Error ? cause.message : '归档演算未完成。'}
      }
    },

    /** 批次交接签发：先持久化意图，再落凭证；中断后可用 recoverSigning 恢复。 */
    signBatch(batchId: string, note: string): BatchActionResult {
      if (current.role !== 'reviewer') return {ok: false, error: '请切换到复核员后签发。'}
      if (!note.trim()) return {ok: false, error: '请填写交接说明。'}
      const ledger = intakeOf(current).ledgers[batchId]
      if (!ledger) return {ok: false, error: '请先接收补录批次。'}
      if (!ledger.archiveRunId) return {ok: false, error: '请先生成同次归档结论。'}
      const run = current.runs.find(item => item.id === ledger.archiveRunId)
      if (!run) return {ok: false, error: '这份归档演算记录已经不存在。'}
      const existing = current.handoffs.find(handoff => handoff.runId === run.id)
      if (existing) return {ok: true, replay: true, handoff: existing, ledger}

      const intent = createSignIntent(run, note, ledger.counts)
      const intentError = commit(withPendingSign(current, intent))
      if (intentError) return {ok: false, error: intentError}
      // 到达这里时 current 已是含 pendingSign 的状态；第二步提交凭证并清除意图。
      const nextState = completeSigning(current, intent, run)
      const signError = commit(nextState)
      if (signError) return {ok: false, error: signError}
      const handoff = nextState.handoffs.find(item => item.runId === run.id)
      return {ok: true, handoff, ledger: {...ledger, status: 'archived'}}
    },

    /** 恢复中断的签发：补签或清理残留意图，保证交接件数与同次归档一致。 */
    recoverSigning(): BatchActionResult {
      if (current.role !== 'reviewer') return {ok: false, error: '请切换到复核员后恢复签发。'}
      if (!current.pendingSign) return {ok: true, recovered: false}
      const outcome = recoverPendingSign(current)
      const error = commit(outcome.state)
      return error
        ? {ok: false, error}
        : {ok: true, recovered: outcome.recovered, dropped: outcome.dropped, handoff: outcome.handoff}
    },
  }
}

export const workspace = createWorkspace()
