<script setup lang="ts">
import { computed, ref } from 'vue'
import { exportHandoff } from '../core/exports'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const selected = ref('')
const note = ref('')
const error = ref('')
const recoverNotice = ref('')
const run = computed(() => app.state.runs.find(row => row.id === selected.value) ?? app.state.runs[0])
const signed = computed(() => app.state.handoffs.find(item => item.runId === run.value?.id))
const pending = computed(() => app.state.pendingSign ?? null)
function choose(id: string) {
  selected.value = id
  note.value = ''
  error.value = ''
}
function recover() {
  error.value = ''
  const result = workspace.recoverSigning()
  if (!result.ok) {
    error.value = result.error ?? '恢复失败。'
    return
  }
  recoverNotice.value = result.recovered
    ? '已恢复中断的签发并补签，交接件数与同次归档一致。'
    : result.dropped
      ? '残留意图对应的演算已不存在，已清理待签状态。'
      : '残留意图的凭证已存在，原交接内容保持原样。'
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="检查输入快照和演算结论，签发并导出交接凭证。" />
    <div v-if="pending" class="recovery-bar" data-testid="handoff-recovery-bar" style="margin-bottom:20px">
      <div>
        <p><strong>检测到签发中断</strong>：有一份交接意图尚未完成凭证落库。</p>
        <small>{{ rowTime(pending.startedAt) }} · {{ pending.note }}</small>
      </div>
      <AppButton primary data-testid="handoff-recover" :disabled="app.state.role !== 'reviewer'" @click="recover">恢复签发</AppButton>
    </div>
    <p v-if="recoverNotice" class="notice ok" role="status" data-testid="recover-notice" style="margin-bottom:16px">{{ recoverNotice }}</p>
    <div v-if="run" class="work-grid">
      <div class="result-stack">
        <section class="panel"><h2>演算历史</h2><div class="run-list">
          <button v-for="row in app.state.runs" :key="row.id" class="run-choice" :aria-pressed="run.id === row.id" @click="choose(row.id)">
            <strong>{{ row.scenario }}</strong><small>{{ rowTime(row.at) }} · {{ row.inputs.length }} 条输入{{ row.kind === 'intake-archive' ? ' · 补录批次归档' : '' }}</small>
          </button>
        </div></section>
        <section class="panel">
          <div class="actions"><h2>交接凭证</h2><StatusPill :tone="signed ? 'good' : 'neutral'">{{ signed ? '已签发' : '待签发' }}</StatusPill></div>
          <p v-if="signed" class="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}{{ signed.recovered ? ' · 中断恢复补签' : '' }}</small></p>
          <p v-if="signed && signed.itemCount !== undefined" class="handoff-meta" data-testid="handoff-count-meta">
            交接件数 <code>{{ signed.itemCount }}</code>，与本次归档输入 {{ run.inputs.length }} 件一致
            <template v-if="signed.counts"> · 读数对账 收到 {{ signed.counts.received }} = 采用 {{ signed.counts.adopted }} + 重复忽略 {{ signed.counts.duplicate }} + 隔离 {{ signed.counts.quarantined }}</template>
          </p>
          <label v-else class="field"><span>交接说明</span><textarea v-model="note" rows="3" :disabled="app.state.role !== 'reviewer'" /></label>
          <div class="actions action-row">
            <AppButton v-if="!signed" primary :disabled="app.state.role !== 'reviewer'" @click="error = workspace.sign(run.id, note)">{{ meta.handoff }}</AppButton>
            <AppButton :disabled="!signed || app.state.role === 'reader'" @click="exportHandoff(run, signed)">导出凭证</AppButton>
          </div>
          <p v-if="error" class="feedback" role="alert">{{ error }}</p>
          <p v-if="!signed && app.state.role !== 'reviewer'">请切换到复核员签发。</p>
        </section>
      </div>
      <ResultPanel :result="run.result" />
    </div>
    <section v-else class="empty">暂无结果。<RouterLink class="app-link" to="/workbench">前往{{ meta.modules[2] }}</RouterLink></section>
  </main>
</template>
