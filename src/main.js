import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { installPlatform } from './platform/studio.js';
import { getRecentLogs, logError } from './editor/logger.js';
import './style.css';
import 'katex/dist/katex.min.css';
import './editor/styles/index.css';

installPlatform();

const pinia = createPinia();
const app = createApp(App);
app.config.errorHandler = (err, _instance, info) => {
  console.error('[plume:vue]', info, err);
  logError('vue.error', err, { info });
};
if (typeof window !== 'undefined') {
  window.__plumeLogs = getRecentLogs;
}
app.use(pinia).mount('#app');
