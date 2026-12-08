import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { installLibrary } from './library'
import Shell from './Shell.vue'
import router from './router'
import { applyTheme } from './core/workspace'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/600.css'
import '@fontsource/ibm-plex-mono/600.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/results.css'
import './styles/intake.css'
import { workspace } from './core/state'
import { afternoonBatch, reconcileBatch } from './domain/intake'

applyTheme()
const app = createApp(Shell).use(createPinia()).use(router)
installLibrary(app)
app.mount('#app')

// 演示/自动化核对钩子：同一套工作区动作与纯函数引擎，便于端到端对账与恢复演练。
declare global {
  interface Window { __fuchi?: unknown }
}
window.__fuchi = { workspace, afternoonBatch, reconcileBatch }
