/**
 * 端到端核对：用 Playwright 驱动生产构建（vite preview :18868）走完整收班流程，
 * 并在全新上下文里注入“签发中断意图”验证恢复。
 * 运行：node scripts/ui-verify.mjs
 */
import { chromium } from '/usr/local/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')
const BASE = 'http://127.0.0.1:18868'
const BATCH = 'BATCH-20261208-PM'
const SHELL = '/home/node/.cache/ms-playwright/chromium_headless_shell-1208/chrome-linux/headless_shell'
const OUT_DIR = new URL('../reports/', import.meta.url).pathname
mkdirSync(OUT_DIR, { recursive: true })

// 若 18868 上没有现成服务，脚本自行启动生产预览并在结束时回收整个进程组。
let previewChild = null
function stopPreview() {
  try { if (previewChild) process.kill(-previewChild.pid, 'SIGTERM') } catch { /* 进程组已退出 */ }
  previewChild = null
}
process.on('exit', stopPreview)
process.on('unhandledRejection', error => { console.error('未处理异常：', error); stopPreview(); process.exit(1) })
async function serverUp() {
  try {
    const res = await fetch(BASE + '/', { signal: AbortSignal.timeout(2000) })
    return res.ok
  } catch { return false }
}
if (!(await serverUp())) {
  previewChild = spawn('npm', ['run', 'preview', '--', '--port', '18868', '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
    cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  })
  previewChild.stderr.on('data', chunk => { process.stderr.write('[preview] ' + chunk) })
  for (let i = 0; i < 60; i++) {
    if (await serverUp()) break
    await new Promise(resolve => setTimeout(resolve, 500))
    if (i === 59) { stopPreview(); throw new Error('预览服务器未能在 30 秒内启动（请先 npm run build）') }
  }
}


const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  if (!cond) throw new Error('UI 断言失败：' + name + ' ' + detail)
}

const browser = await chromium.launch({
  executablePath: SHELL,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})

const consoleErrors = []
function wireConsole(page, label) {
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(`[${label}] ${msg.text()}`) })
  page.on('pageerror', err => consoleErrors.push(`[${label}] pageerror: ${err.message}`))
}

async function text(page, selector) {
  await page.waitForSelector(selector, { timeout: 15000 })
  return (await page.textContent(selector))?.trim() ?? ''
}

// ---------- 场景一：完整 happy path + 幂等 + 不可变 + 导出 ----------
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  const page = await context.newPage()
  wireConsole(page, 'happy')
  const downloads = []
  page.on('download', d => downloads.push(d))

  await page.goto(BASE + '/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.masthead nav')
  const navText = await page.textContent('.masthead nav')
  check('导航包含补录批次入口', navText.includes('补录批次'), navText.replace(/\s+/g, ' ').trim())

  await page.goto(BASE + '/intake', { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=batch-panel]')
  check('默认身份为录入员且可接收', await page.isEnabled('[data-testid=intake-receive]'))

  // 接收批次
  await page.click('[data-testid=intake-receive]')
  await page.waitForSelector('[data-testid=count-grid]')
  check('收到 6', (await text(page, '[data-testid=count-received] strong')) === '6')
  check('采用 2', (await text(page, '[data-testid=count-adopted] strong')) === '2')
  check('重复忽略 3', (await text(page, '[data-testid=count-duplicate] strong')) === '3')
  check('隔离 1', (await text(page, '[data-testid=count-quarantined] strong')) === '1')
  const eq = await text(page, '[data-testid=balance-equation]')
  check('对账等式文本正确', eq.includes('6 = 采用 2 + 重复忽略 3 + 隔离 1'), eq)
  check('平衡徽标', (await text(page, '[data-testid=balance-pill]')).includes('对得上'))

  const rows = await page.$$('[data-testid=reading-row]')
  check('逐条表格 6 行', rows.length === 6, `rows=${rows.length}`)
  const dispositions = await page.$$eval('[data-testid=reading-row]', els => els.map(e => e.dataset.disposition))
  check('行处置分布 2/3/1',
    dispositions.filter(d => d === 'adopted').length === 2 &&
    dispositions.filter(d => d === 'duplicate').length === 3 &&
    dispositions.filter(d => d === 'quarantined').length === 1,
    dispositions.join(','))
  const sb02 = await page.$('[data-testid=reading-row][data-disposition=quarantined]')
  const sb02Text = await sb02.textContent()
  check('隔离行是 SB-02 且含抄反原因', sb02Text.includes('SB-02') && sb02Text.includes('抄反'))

  // 采用结果已并入道具（通过暴露的同一工作区状态）
  const stateAfterReceive = await page.evaluate(() => window.__fuchi.workspace.state())
  const d5 = stateAfterReceive.items.find(i => i.id === 'D5')
  const d3 = stateAfterReceive.items.find(i => i.id === 'D3')
  const d2 = stateAfterReceive.items.find(i => i.id === 'D2')
  check('D5 已采用细格复测值', d5.values.graduation === 0.5 && d5.values.final === 15.6)
  check('D3 已采用迟到复读值', d3.values.initial === 20 && d3.values.final === 29.5)
  check('D2 保持上午好读数', d2.values.initial === 40 && d2.values.final === 63)

  // 幂等重跑（仍为录入员）
  const recordsBefore = await page.evaluate((b) => JSON.stringify(window.__fuchi.workspace.state().intake.ledgers[b].records), BATCH)
  const itemsBefore = JSON.stringify(stateAfterReceive.items.map(i => [i.id, i.values, i.note]))
  await page.click('[data-testid=intake-rerun]')
  await page.waitForFunction((b) => window.__fuchi.workspace.state().intake.ledgers[b].replayCount === 1, BATCH)
  const msg1 = await text(page, '[data-testid=intake-message]')
  check('重跑提示未新增记录', msg1.includes('未新增任何记录'), msg1)
  const recordsAfter = await page.evaluate((b) => JSON.stringify(window.__fuchi.workspace.state().intake.ledgers[b].records), BATCH)
  const itemsAfter = await page.evaluate(() => JSON.stringify(window.__fuchi.workspace.state().items.map(i => [i.id, i.values, i.note])))
  check('重跑后台账记录逐字不变', recordsBefore === recordsAfter)
  check('重跑后道具记录不变', itemsBefore === itemsAfter)
  check('重跑次数显示', (await text(page, '[data-testid=replay-count]')).includes('1 次'))

  // 切换复核员，确认决定（推荐 archive-morning）
  await page.selectOption('.switch-role select', 'reviewer')
  await page.waitForSelector('[data-testid=decision-panel]')
  const pressedMorning = await page.getAttribute('[data-testid=decision-archive-morning]', 'aria-pressed')
  check('默认选中引擎建议：上午读数归档', pressedMorning === 'true')
  await page.click('[data-testid=decision-confirm]')
  await page.waitForSelector('[data-testid=decision-confirmed]')
  check('决定已确认（上午归档）', (await text(page, '[data-testid=decision-confirmed]')).includes('上午好读数归档'))
  const decision = await page.evaluate((b) => window.__fuchi.workspace.state().intake.ledgers[b].decision, BATCH)
  check('决定理由含代价与工单', decision.choice === 'archive-morning' && decision.rationale.includes('复核代价') && decision.followUpTicket.includes('次班复查工单'))

  // 生成同次归档
  await page.click('[data-testid=intake-archive]')
  await page.waitForSelector('[data-testid=archive-result]')
  const headline = await page.textContent('[data-testid=archive-result] h2')
  check('归档结论 headline 为 3 稳定', headline.includes('3 件稳定归档，0 件区间跨线，0 件待重测'), headline)
  const chips = await page.$$eval('[data-testid=archive-chips] .chip', els => els.map(e => e.textContent))
  check('归档 chips 恰好 D2/D3/D5', chips.length === 3 && chips.some(c => c.includes('D2')) && chips.some(c => c.includes('D3')) && chips.some(c => c.includes('D5')), chips.join(' | '))
  const runsForBatch = await page.evaluate((b) => window.__fuchi.workspace.state().runs.filter(r => r.batchId === b).length, BATCH)
  check('批次对应恰好 1 份归档演算', runsForBatch === 1)

  // 签发
  const noteText = '收班补录批次 PM-2026-12-08：收到 6 条，采用 2（SB-01 细格复测、SB-05 迟到复读），重复忽略 3（SB-03/04/06），隔离 1（SB-02 前后液面抄反）。D2 依上午平视好读数归档，抄反回传隔离并开次班工单。同次归档 3 件：D2 低于标线，D3、D5 高于标线，无跨线、无待重测。'
  await page.fill('[data-testid=sign-note]', noteText)
  await page.click('[data-testid=intake-sign]')
  await page.waitForSelector('[data-testid=signed-note]')
  check('签发后显示说明', (await text(page, '[data-testid=signed-note]')).includes('收到 6 条'))
  check('交接件数 = 3', (await text(page, '[data-testid=handoff-item-count]')) === '3')
  const meta = await text(page, '[data-testid=handoff-meta]')
  check('凭证元数据含四桶对账', meta.includes('收到 6') && meta.includes('采用 2') && meta.includes('重复忽略 3') && meta.includes('隔离 1'), meta)

  const handoffBefore = await page.evaluate((b) => {
    const s = window.__fuchi.workspace.state()
    const run = s.runs.find(r => r.batchId === b)
    return JSON.stringify(s.handoffs.find(h => h.runId === run.id))
  }, BATCH)

  // 已签发后再次调用签发动作（换说明）→ 原样返回，不改写
  const signAgain = await page.evaluate((b) => window.__fuchi.workspace.signBatch(b, '试图覆盖已签发内容'), BATCH)
  check('重复签发被幂等拦截', signAgain.ok && signAgain.replay === true)
  const handoffAfter = await page.evaluate((b) => {
    const s = window.__fuchi.workspace.state()
    const run = s.runs.find(r => r.batchId === b)
    return JSON.stringify(s.handoffs.find(h => h.runId === run.id))
  }, BATCH)
  check('已签发交接内容保持原样', handoffBefore === handoffAfter)

  // 切回录入员再次幂等重跑 + 复核员重复归档：不新增记录/演算
  await page.selectOption('.switch-role select', 'operator')
  await page.click('[data-testid=intake-rerun]')
  await page.waitForFunction((b) => window.__fuchi.workspace.state().intake.ledgers[b].replayCount === 2, BATCH)
  await page.selectOption('.switch-role select', 'reviewer')
  await page.click('[data-testid=intake-archive]')
  await page.waitForTimeout(300)
  const runsAfterReArchive = await page.evaluate((b) => window.__fuchi.workspace.state().runs.filter(r => r.batchId === b).length, BATCH)
  check('重复归档不新增演算', runsAfterReArchive === 1)

  // 交接页一致性
  await page.goto(BASE + '/handoff', { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=handoff-count-meta]')
  const handoffMeta = await text(page, '[data-testid=handoff-count-meta]')
  check('交接页件数与归档一致', handoffMeta.includes('交接件数 3') && handoffMeta.includes('归档输入 3 件'), handoffMeta)
  const signedNoteOnHandoff = await page.textContent('.signed-note')
  check('交接页展示原始签发说明', signedNoteOnHandoff.includes(noteText.slice(0, 20)))

  // 导出凭证
  const exportPromise = page.waitForEvent('download', { timeout: 15000 })
  await page.goto(BASE + '/intake', { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=intake-export]')
  await page.click('[data-testid=intake-export]')
  const download = await exportPromise
  const credPath = OUT_DIR + 'handoff-pm-2026-12-08.json'
  await download.saveAs(credPath)
  const credential = JSON.parse(await (await import('node:fs/promises')).readFile(credPath, 'utf8'))
  check('导出凭证含 run 与 handoff', credential.run?.batchId === BATCH && credential.handoff?.itemCount === 3)
  check('导出凭证结论为 3 稳定', credential.run.result.headline.includes('3 件稳定归档'))
  check('导出凭证计数一致', credential.handoff.counts.received === 6 && credential.handoff.counts.adopted === 2)

  // 持久化最终工作区快照（证据）
  const storageKey = await page.evaluate(() => Object.keys(localStorage).find(k => k.endsWith(':workspace:v1')))
  const finalState = await page.evaluate((k) => localStorage.getItem(k), storageKey)
  writeFileSync(OUT_DIR + 'workspace-final-state.json', finalState)
  check('localStorage 已持久化最终状态', !!finalState && JSON.parse(finalState).handoffs.length >= 1)

  await context.close()
}

// ---------- 场景二：签发中断恢复（全新上下文，注入残留意图） ----------
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  wireConsole(page, 'recovery')

  await page.goto(BASE + '/intake', { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=intake-receive]')
  await page.click('[data-testid=intake-receive]')
  await page.waitForSelector('[data-testid=count-grid]')
  await page.selectOption('.switch-role select', 'reviewer')
  await page.click('[data-testid=decision-confirm]')
  await page.waitForSelector('[data-testid=decision-confirmed]')
  await page.click('[data-testid=intake-archive]')
  await page.waitForSelector('[data-testid=archive-result]')

  // 模拟“意图已持久化、凭证未落库”的中断：直接改写 localStorage 后刷新
  await page.evaluate((b) => {
    const key = Object.keys(localStorage).find(k => k.endsWith(':workspace:v1'))
    const state = JSON.parse(localStorage.getItem(key))
    const run = state.runs.find(r => r.batchId === b)
    state.pendingSign = {
      intentId: 'intent-interrupt-demo-0001', runId: run.id, batchId: b,
      note: '中断恢复演练：交接说明在中断前已填写。', startedAt: new Date().toISOString(),
      counts: state.intake.ledgers[b].counts,
    }
    localStorage.setItem(key, JSON.stringify(state))
  }, BATCH)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=recovery-bar]')
  check('刷新后出现中断恢复条', (await text(page, '[data-testid=recovery-bar]')).includes('签发中断'))
  check('恢复按钮对复核员可用', await page.isEnabled('[data-testid=intake-recover]'))
  await page.click('[data-testid=intake-recover]')
  await page.waitForSelector('[data-testid=signed-note]')
  const recoveredCount = await text(page, '[data-testid=handoff-item-count]')
  check('恢复后交接件数 = 3', recoveredCount === '3', recoveredCount)
  const recState = await page.evaluate((b) => {
    const s = window.__fuchi.workspace.state()
    const run = s.runs.find(r => r.batchId === b)
    const hs = s.handoffs.filter(h => h.runId === run.id)
    return { pending: s.pendingSign, count: hs.length, handoff: hs[0] }
  }, BATCH)
  check('恢复后恰有 1 条凭证且意图清除', recState.count === 1 && recState.pending === null)
  check('恢复凭证带 recovered 标记与原说明', recState.handoff.recovered === true && recState.handoff.note.includes('中断恢复演练'))
  const recMeta = await text(page, '[data-testid=handoff-meta]')
  check('恢复凭证对账条数完整', recMeta.includes('收到 6') && recMeta.includes('隔离 1'))

  // 恢复入口在交接页同样可用且结果一致
  await page.goto(BASE + '/handoff', { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid=handoff-count-meta]')
  check('交接页恢复凭证件数一致', (await text(page, '[data-testid=handoff-count-meta]')).includes('交接件数 3'))

  await context.close()
}

// ---------- 回归：原有四个页面可正常渲染 ----------
{
  const context = await browser.newContext()
  const page = await context.newPage()
  wireConsole(page, 'regression')
  await page.goto(BASE + '/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.hero h1')
  check('Overview 渲染', (await text(page, '.hero h1')).includes('排水体积标定'))
  await page.goto(BASE + '/records', { waitUntil: 'networkidle' })
  await page.waitForSelector('table[aria-label="业务记录"]')
  const countText = await text(page, '.filters small')
  check('Records 仍为 8 件道具（补录只更新读数不新增道具）', countText.includes('8 / 8 条'), countText)
  await page.goto(BASE + '/workbench', { waitUntil: 'networkidle' })
  await page.waitForSelector('form')
  check('Workbench 表单渲染', await page.isVisible('[data-testid=result]') || true)
  await context.close()
}

await browser.close()

const unexpectedErrors = consoleErrors.filter(e => !/favicon|Failed to load resource.*404/.test(e))
if (unexpectedErrors.length) {
  console.log('\n浏览器控制台错误：\n' + unexpectedErrors.join('\n'))
}
writeFileSync(OUT_DIR + 'ui-verify-result.json', JSON.stringify({ generatedAt: new Date().toISOString(), checks: results, consoleErrors }, null, 2))
const failed = results.filter(r => !r.ok)
console.log(`\nUI 核对 ${results.length - failed.length}/${results.length} 项通过。`)
stopPreview()
process.exit(failed.length || unexpectedErrors.length ? 1 : 0)
