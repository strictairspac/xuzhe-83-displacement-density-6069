import type { Handoff, PendingSign, Snapshot, State } from './types'

/**
 * 签发事务：先持久化签发意图（pendingSign），再落交接凭证（handoffs）。
 * 两步之间进程中断（关页/杀进程）只会留下意图；恢复时凭同一意图补签，
 * 已存在的凭证一律保持原样，不覆盖、不重复签发。
 */

export function createSignIntent(run: Snapshot, note: string, counts?: Handoff['counts']): PendingSign {
  return {
    intentId: crypto.randomUUID(),
    runId: run.id,
    batchId: run.batchId,
    note: note.trim(),
    startedAt: new Date().toISOString(),
    counts,
  }
}

export function withPendingSign(state: State, intent: PendingSign): State {
  return {...state, pendingSign: intent}
}

/** 落凭证；若该演算已有签发记录，原样保留并只清理意图。 */
export function completeSigning(state: State, intent: PendingSign, run: Snapshot, recovered = false): State {
  const existing = state.handoffs.find(handoff => handoff.runId === intent.runId)
  if (existing) {
    return {...state, pendingSign: null}
  }
  const handoff: Handoff = {
    runId: intent.runId,
    at: new Date().toISOString(),
    note: intent.note,
    ...(intent.batchId ? {batchId: intent.batchId} : {}),
    // 交接件数与同次归档输入件数严格一致（补录批次即三件道具）。
    itemCount: run.inputs.length,
    ...(intent.counts ? {counts: intent.counts} : {}),
    ...(recovered ? {recovered: true} : {}),
  }
  return {
    ...state,
    handoffs: [handoff, ...state.handoffs],
    pendingSign: null,
  }
}

export interface RecoveryResult {
  state: State
  handoff?: Handoff
  /** true 表示中断恢复后补签了一条新凭证；false 表示凭证早已落库，仅清理意图。 */
  recovered: boolean
  /** 没有可恢复的意图或对应演算已不存在。 */
  dropped: boolean
}

export function recoverPendingSign(state: State): RecoveryResult {
  const intent = state.pendingSign
  if (!intent) return {state, recovered: false, dropped: false}
  const existing = state.handoffs.find(handoff => handoff.runId === intent.runId)
  if (existing) {
    return {state: {...state, pendingSign: null}, handoff: existing, recovered: false, dropped: false}
  }
  const run = state.runs.find(row => row.id === intent.runId)
  if (!run) {
    // 演算快照已不存在：僵死意图无法恢复，清理后由人工重新签发。
    return {state: {...state, pendingSign: null}, recovered: false, dropped: true}
  }
  const next = completeSigning(state, intent, run, true)
  const handoff = next.handoffs.find(item => item.runId === intent.runId)
  return {state: next, handoff, recovered: true, dropped: false}
}

/** 同一 runId 的凭证内容指纹，用于校验重跑/恢复不会改写已签发内容。 */
export function handoffFingerprint(handoff: Handoff): string {
  return JSON.stringify({runId: handoff.runId, at: handoff.at, note: handoff.note, itemCount: handoff.itemCount ?? null})
}
