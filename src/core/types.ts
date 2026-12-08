export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type PlotBlock = { x: number; y: number; width: number; height: number; label?: string; tone?: Tone }
export type PlotPath = { points: [number, number][]; tone?: Tone; color?: string; filled?: boolean }
export type PlotLayout = { width: number; height: number; blocks?: PlotBlock[]; paths?: PlotPath[] }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack'; layout?: PlotLayout }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = {
  id: string
  at: string
  scenario: string
  parameters: Parameters
  inputs: string[]
  result: Result
  /** 补录批次归档演算时回填批次号，普通演算缺省。 */
  batchId?: string
  kind?: 'manual' | 'intake-archive'
}
/** 读数条数四桶对账：收到 = 采用 + 重复忽略 + 隔离。 */
export type BatchCounts = { received: number; adopted: number; duplicate: number; quarantined: number }
/** 签发事务的持久化意图：先落意图再落凭证，中断后可凭它恢复。 */
export type PendingSign = {
  intentId: string
  runId: string
  batchId?: string
  note: string
  startedAt: string
  counts?: BatchCounts
}
export type Handoff = {
  runId: string
  at: string
  note: string
  /** 补录批次交接时记录批次与同次归档件数，保证交接件数与归档一致。 */
  batchId?: string
  itemCount?: number
  counts?: BatchCounts
  /** 由中断恢复流程补签的凭证。 */
  recovered?: boolean
}
export type State = {
  items: Item[]
  runs: Snapshot[]
  handoffs: Handoff[]
  role: Role
  intake?: import('../domain/intake').IntakeState
  pendingSign?: PendingSign | null
}
