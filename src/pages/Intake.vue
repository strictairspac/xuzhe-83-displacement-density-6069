<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { exportHandoff } from '../core/exports'
import { rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import {
  afternoonBatch,
  buildArchiveSelection,
  buildDecisionDraft,
  type DecisionChoice,
  type Disposition,
} from '../domain/intake'
import { scenarios } from '../domain/controls'
import type { Tone } from '../core/types'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const batchId = afternoonBatch.id

const message = ref('')
const messageTone = ref<'ok' | 'warn'>('ok')
const decisionChoice = ref<DecisionChoice>('archive-morning')
const note = ref('')

const ledger = computed(() => app.state.intake?.ledgers[batchId])
const archiveRun = computed(() => app.state.runs.find(run => run.id === ledger.value?.archiveRunId))
const signed = computed(() => archiveRun.value
  ? app.state.handoffs.find(handoff => handoff.runId === archiveRun.value?.id)
  : undefined)
const pending = computed(() => app.state.pendingSign ?? null)
const role = computed(() => app.state.role)
const isOperator = computed(() => role.value === 'operator')
const isReviewer = computed(() => role.value === 'reviewer')
const eyeParameters = { ...scenarios[0].values }

const quarantined = computed(() => ledger.value?.records.find(record => record.disposition === 'quarantined'))
const decisionDraft = computed(() =>
  ledger.value ? buildDecisionDraft(ledger.value, app.state.items, eyeParameters, decisionChoice.value) : undefined)
const selection = computed(() =>
  ledger.value ? buildArchiveSelection(ledger.value, app.state.items) : {items: [], excluded: []})

watch(ledger, current => {
  if (current?.decision) decisionChoice.value = current.decision.choice
  else if (decisionDraft.value) decisionChoice.value = decisionDraft.value.recommendation
}, { immediate: true })

function notify(text: string, tone: 'ok' | 'warn' = 'ok') {
  message.value = text
  messageTone.value = tone
}

function clock(iso: string) {
  return `${iso.slice(5, 10).replace('-', '/')} ${iso.slice(11, 16)}`
}

function toneFor(disposition?: Disposition): Tone {
  return disposition === 'adopted' ? 'good' : disposition === 'quarantined' ? 'warn' : 'neutral'
}

function labelFor(disposition?: Disposition) {
  return disposition === 'adopted' ? '采用' : disposition === 'duplicate' ? '重复忽略' : disposition === 'quarantined' ? '隔离' : '待核对'
}

function receive() {
  const result = workspace.ingestBatch(afternoonBatch)
  if (!result.ok) return notify(result.error ?? '批次接收失败。', 'warn')
  const counts = result.ledger?.counts
  if (result.replay && counts) {
    return notify(`同一批补录重新运行：台账已存在，未新增任何记录（仍为收到 ${counts.received} 条；第 ${result.ledger?.replayCount ?? 1} 次回放）。`)
  }
  notify(`批次已接收并逐条核对：收到 ${counts?.received} 条 = 采用 ${counts?.adopted} + 重复忽略 ${counts?.duplicate} + 隔离 ${counts?.quarantined}，条数对账平衡。`)
}

function confirmDecision() {
  const result = workspace.confirmDecision(batchId, decisionChoice.value)
  if (!result.ok) return notify(result.error ?? '决定确认失败。', 'warn')
  notify(decisionChoice.value === 'archive-morning'
    ? '复核决定已确认：抄反回传隔离，该道具先用上午的有效好读数并入本次归档，并开次班复查工单。'
    : '复核决定已确认：该道具整件留待重测，不进入本次归档。')
}

function archive() {
  const result = workspace.archiveBatch(batchId)
  if (!result.ok) return notify(result.error ?? '归档失败。', 'warn')
  notify(result.replay
    ? '同次归档结论已存在，重复运行未新增演算或交接。'
    : `同次归档已生成：交接口径覆盖 ${result.run?.inputs.length ?? 0} 件道具，每件只归入一种结果。`)
}

function sign() {
  const result = workspace.signBatch(batchId, note.value)
  if (!result.ok) return notify(result.error ?? '签发失败。', 'warn')
  note.value = ''
  notify(result.replay ? '该批次此前已签发，已签发的交接内容保持原样。' : '交接已签发：交接件数与同次归档件数一致，四桶条数已写入凭证。')
}

function recover() {
  const result = workspace.recoverSigning()
  if (!result.ok) return notify(result.error ?? '恢复失败。', 'warn')
  if (result.recovered) notify('检测到签发中断：已凭持久化意图恢复并补签，交接件数与同次归档一致。')
  else if (result.dropped) notify('残留签发意图对应的演算已不存在，已清理待签状态，请重新签发。', 'warn')
  else notify('中断的签发凭证其实已落库，已清理残留意图，原交接内容保持原样。')
}

function exportCredential() {
  if (archiveRun.value && signed.value) exportHandoff(archiveRun.value, signed.value)
}
</script>

<template>
  <main>
    <SectionHead title="补录批次核对" hint="把收班下午批次并进课堂结论：逐条判定采用、重复忽略与隔离，确认抄反道具去向，生成同次归档并签发交接。" />

    <div v-if="pending" class="recovery-bar" data-testid="recovery-bar">
      <div>
        <p><strong>检测到签发中断</strong>：批次 {{ pending.batchId ?? batchId }} 的交接意图已持久化，但凭证尚未完成。</p>
        <small>意图时间 {{ rowTime(pending.startedAt) }} · 说明：{{ pending.note }}</small>
      </div>
      <AppButton primary data-testid="intake-recover" :disabled="!isReviewer" @click="recover">恢复中断签发</AppButton>
    </div>

    <div class="intake-stack">
      <section class="panel" data-testid="batch-panel">
        <div class="actions">
          <h2 style="margin:0">下午补录批次</h2>
          <StatusPill :tone="signed ? 'good' : ledger?.status === 'archived' ? 'good' : ledger ? 'warn' : 'neutral'" data-testid="batch-status">
            {{ signed ? '已签发交接' : ledger?.status === 'archived' ? '已生成归档' : ledger ? '已接收待归档' : '待接收' }}
          </StatusPill>
        </div>
        <p class="intake-meta">
          <span>批次号 <b>{{ afternoonBatch.id }}</b></span>
          <span>场景日期 <b>{{ afternoonBatch.date }}</b></span>
          <span>回单截止 <b>{{ clock(afternoonBatch.cutoffAt) }}</b></span>
          <span>下班时间 <b>{{ clock(afternoonBatch.shiftEndAt) }}</b></span>
          <span>接收人 <b>{{ afternoonBatch.operator }}</b></span>
        </p>
        <p style="margin:10px 0 0">{{ afternoonBatch.note }}</p>
        <div class="actions action-row">
          <AppButton v-if="!ledger" primary data-testid="intake-receive" :disabled="!isOperator" @click="receive">接收下午补录批次</AppButton>
          <AppButton v-else secondary data-testid="intake-rerun" :disabled="!isOperator" @click="receive">同一批重新运行（幂等核对）</AppButton>
          <RouterLink class="app-link" to="/records">在「道具与量筒读数」查看当前记录</RouterLink>
          <span v-if="!isOperator" class="muted" style="font-size:13px">接收与重跑需切换到录入员。</span>
        </div>
        <p v-if="message" class="notice" :class="messageTone" role="status" data-testid="intake-message">{{ message }}</p>

        <dl v-if="ledger" class="count-grid" data-testid="count-grid" aria-label="读数条数对账">
          <div class="count-tile received" data-testid="count-received"><dt>收到读数</dt><dd><strong>{{ ledger.counts.received }}</strong></dd></div>
          <div class="count-tile adopted" data-testid="count-adopted"><dt>采用</dt><dd><strong>{{ ledger.counts.adopted }}</strong></dd></div>
          <div class="count-tile duplicate" data-testid="count-duplicate"><dt>重复忽略</dt><dd><strong>{{ ledger.counts.duplicate }}</strong></dd></div>
          <div class="count-tile quarantined" data-testid="count-quarantined"><dt>隔离</dt><dd><strong>{{ ledger.counts.quarantined }}</strong></dd></div>
        </dl>
        <p v-if="ledger" class="balance-line" data-testid="balance-line">
          <span class="balance-equation" data-testid="balance-equation">收到 {{ ledger.counts.received }} = 采用 {{ ledger.counts.adopted }} + 重复忽略 {{ ledger.counts.duplicate }} + 隔离 {{ ledger.counts.quarantined }}</span>
          <StatusPill :tone="ledger.balanced ? 'good' : 'warn'" data-testid="balance-pill">{{ ledger.balanced ? '四桶条数对得上' : '条数对账不平' }}</StatusPill>
          <span v-if="ledger.replayCount > 0" class="muted" data-testid="replay-count">已幂等重跑 {{ ledger.replayCount }} 次，记录未新增</span>
        </p>
      </section>

      <section class="panel">
        <h2>读数逐条核对</h2>
        <div v-if="!ledger" class="empty">
          批次尚未接收。本批共 {{ afternoonBatch.records.length }} 条回单：1 条细格复测、1 条抄反复查、3 条重复回传、1 条迟到复读；点击「接收下午补录批次」执行核对。
        </div>
        <div v-else class="table-scroll">
          <table class="reading-table" aria-label="补录读数逐条核对结果">
            <thead><tr>
              <th scope="col">条号</th><th scope="col">到站时间</th><th scope="col">道具</th><th scope="col">回单类型</th>
              <th scope="col">回传来源</th><th scope="col">读数（初 → 末）</th><th scope="col">判定</th><th scope="col">处置原因</th>
            </tr></thead>
            <tbody>
              <tr v-for="record in ledger.records" :key="record.id" data-testid="reading-row"
                  :data-disposition="record.disposition" :class="'row-' + record.disposition">
                <th scope="row">{{ record.id }}<span v-if="record.late" class="late-tag">迟到</span></th>
                <td>{{ clock(record.arrivedAt) }}</td>
                <td>{{ record.propName }}<br /><small>{{ record.propId }}</small></td>
                <td>{{ record.kindLabel }}</td>
                <td>{{ record.channel }}</td>
                <td class="reading-values">{{ record.payload.initial }} → {{ record.payload.final }} mL<small><br />{{ record.gridLabel }}</small></td>
                <td><StatusPill :tone="toneFor(record.disposition)">{{ labelFor(record.disposition) }}</StatusPill></td>
                <td class="reason-cell">{{ record.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="quarantined && ledger" class="panel" data-testid="decision-panel">
        <h2>抄反记录的去向决定</h2>
        <p>隔离条 <strong data-testid="quarantined-id">{{ quarantined.id }}</strong>（{{ quarantined.propName }} · {{ quarantined.propId }}）把前后液面抄反（{{ quarantined.payload.initial }} &gt; {{ quarantined.payload.final }} mL），<strong>不作为有效结论</strong>。该道具上午有一次协议完整的平视粗格好读数，需要复核员按课堂能承担的复核代价二选一。</p>
        <div class="decision-grid" role="radiogroup" aria-label="抄反道具处置决定">
          <button type="button" class="decision-card" data-testid="decision-archive-morning"
                  :aria-pressed="decisionChoice === 'archive-morning'"
                  :disabled="!isReviewer || ledger.status === 'archived'"
                  @click="decisionChoice = 'archive-morning'">
            <span class="reco" v-if="decisionDraft?.recommendation === 'archive-morning'">引擎建议 · 代价相称</span>
            <h3>先用上午的好读数归档</h3>
            <p>上午读数按平视方案复算为「{{ decisionDraft?.morningVerdict }}」，区间与体积下限均可支撑归档；抄反回传隔离留档，另开次班复查工单。本周可多定一组。</p>
          </button>
          <button type="button" class="decision-card" data-testid="decision-hold-retest"
                  :aria-pressed="decisionChoice === 'hold-retest'"
                  :disabled="!isReviewer || ledger.status === 'archived'"
                  @click="decisionChoice = 'hold-retest'">
            <span class="reco" v-if="decisionDraft?.recommendation === 'hold-retest'">引擎建议 · 必须重测</span>
            <h3>整件留待重测</h3>
            <p>放弃上午读数，将该道具整件移入重测托盘，由次班用细格量筒双人轮读复测后再归档；本次交接件数相应少一件。</p>
          </button>
        </div>
        <dl v-if="decisionDraft" class="cost-grid" data-testid="cost-assessment">
          <div><dt>单次完整重测代价</dt><dd>约 {{ decisionDraft.cost.retestMinutes }} 分钟</dd></div>
          <div><dt>所需人力</dt><dd>{{ decisionDraft.cost.crew }}</dd></div>
          <div><dt>收班窗口剩余</dt><dd>约 {{ decisionDraft.cost.windowMinutes }} 分钟</dd></div>
          <div><dt>次班承接</dt><dd>{{ decisionDraft.cost.nextShiftCapacity ? '可承接复查工单' : '不能承接' }}</dd></div>
        </dl>
        <p v-if="decisionDraft" style="font-size:13px">{{ decisionDraft.rationale }}</p>
        <p class="ticket" data-testid="follow-up-ticket">{{ decisionDraft?.followUpTicket }}</p>
        <div class="actions action-row">
          <AppButton primary data-testid="decision-confirm" :disabled="!isReviewer || ledger.status === 'archived'" @click="confirmDecision">
            {{ ledger.decision ? '更新复核决定' : '确认复核决定' }}
          </AppButton>
          <StatusPill v-if="ledger.decision" :tone="ledger.decision.choice === 'archive-morning' ? 'good' : 'warn'" data-testid="decision-confirmed">
            已确认：{{ ledger.decision.choice === 'archive-morning' ? '上午好读数归档' : '整件留待重测' }} · {{ rowTime(ledger.decision.decidedAt ?? '') }}
          </StatusPill>
          <span v-if="!isReviewer" class="muted" style="font-size:13px">决定需切换到复核员确认。</span>
        </div>
      </section>

      <section class="panel" data-testid="archive-panel">
        <div class="actions">
          <h2 style="margin:0">同次归档结论</h2>
          <AppButton primary data-testid="intake-archive" :disabled="!ledger || !ledger.decision || role === 'reader'" @click="archive">
            {{ archiveRun ? '重新生成/查看归档结论' : '生成同次归档结论' }}
          </AppButton>
          <RouterLink v-if="archiveRun" class="app-link" to="/handoff">前往课堂批次交接 →</RouterLink>
        </div>
        <p v-if="!ledger" class="muted" style="margin-top:10px">先接收批次并完成条数核对。</p>
        <p v-else-if="!ledger.decision" class="muted" style="margin-top:10px">请复核员先确认抄反记录的处置决定，再生成归档。</p>
        <template v-else>
          <div class="archive-chips" data-testid="archive-chips">
            <span v-for="item in selection.items" :key="item.id" class="chip">{{ item.name }} · {{ item.id }}（一件只归一种结果）</span>
            <span v-for="excluded in selection.excluded" :key="excluded.propId" class="chip" style="color:var(--warn)">{{ excluded.name }} · {{ excluded.propId }}（重测托盘）</span>
          </div>
          <div v-if="archiveRun" style="margin-top:16px" data-testid="archive-result">
            <ResultPanel :result="archiveRun.result" />
          </div>
          <p v-else class="muted" style="margin-top:10px">决定已确认，点击按钮按「带教员平视」方案复算三件道具的保守密度区间。</p>
        </template>
      </section>

      <section class="panel" data-testid="sign-panel">
        <div class="actions">
          <h2 style="margin:0">签发量筒读数单</h2>
          <StatusPill :tone="signed ? 'good' : 'neutral'" data-testid="sign-status">{{ signed ? '已签发' : '待签发' }}</StatusPill>
        </div>
        <template v-if="signed && archiveRun">
          <p class="signed-note" data-testid="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}{{ signed.recovered ? ' · 中断恢复补签' : '' }}</small></p>
          <p class="handoff-meta" data-testid="handoff-meta">
            批次 <code>{{ signed.batchId }}</code> · 交接件数 <code data-testid="handoff-item-count">{{ signed.itemCount }}</code>（与同次归档 {{ archiveRun.inputs.length }} 件一致）
            <template v-if="signed.counts"> · 读数对账 收到 {{ signed.counts.received }} = 采用 {{ signed.counts.adopted }} + 重复忽略 {{ signed.counts.duplicate }} + 隔离 {{ signed.counts.quarantined }}</template>
          </p>
          <div class="actions action-row">
            <AppButton data-testid="intake-export" @click="exportCredential">导出签发凭证 JSON</AppButton>
            <RouterLink class="app-link" to="/handoff">在交接页查看历史凭证</RouterLink>
          </div>
        </template>
        <template v-else>
          <label class="field" style="margin-top:12px"><span>交接说明</span>
            <textarea v-model="note" rows="3" :disabled="!isReviewer || !archiveRun"
              placeholder="写明批次条数对账、抄反记录隔离与 D2 的归档依据、同次归档件数。" data-testid="sign-note" />
          </label>
          <div class="actions action-row">
            <AppButton primary data-testid="intake-sign" :disabled="!isReviewer || !archiveRun" @click="sign">签发交接</AppButton>
            <span v-if="!isReviewer" class="muted" style="font-size:13px">请切换到复核员后签发。</span>
            <span v-else-if="!archiveRun" class="muted" style="font-size:13px">请先生成同次归档结论。</span>
          </div>
        </template>
      </section>
    </div>
  </main>
</template>
