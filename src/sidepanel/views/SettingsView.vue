<script setup lang="ts">
// SettingsView.vue — 设置视图:接口配置表单
import { reactive, ref } from 'vue';
import { ArrowLeft } from 'lucide-vue-next';
import { useSettingsStore } from '@/sidepanel/stores/settings';
import { ensureHostPermission } from '@/sidepanel/utils/permissions';
import type { Settings } from '@/types';

const emit = defineEmits<{
  (e: 'back'): void;
}>();

const settings = useSettingsStore();

const form = reactive<Settings>({
  baseUrl: settings.baseUrl,
  apiKey: settings.apiKey,
  model: settings.model,
  targetLang: settings.targetLang,
  enableFormTools: settings.enableFormTools,
  confirmBeforeFill: settings.confirmBeforeFill,
});
const saved = ref(false);

async function onSave() {
  const baseUrl = form.baseUrl.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1';
  // 在点击手势链里请求接口域名的访问授权;用户拒绝也不阻断保存
  await ensureHostPermission(baseUrl);
  await settings.save({
    baseUrl,
    apiKey: form.apiKey.trim(),
    model: form.model.trim() || 'gpt-4o-mini',
    targetLang: form.targetLang.trim() || '中文',
    enableFormTools: form.enableFormTools,
    confirmBeforeFill: form.confirmBeforeFill,
  });
  Object.assign(form, {
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    targetLang: settings.targetLang,
    enableFormTools: settings.enableFormTools,
    confirmBeforeFill: settings.confirmBeforeFill,
  });

  settings.refreshModels(); // 用新的 baseUrl/Key 重新拉取模型列表

  saved.value = true;
  setTimeout(() => {
    saved.value = false;
    // 已配置好 Key 则自动回到聊天页
    if (settings.apiKey) emit('back');
  }, 800);
}
</script>

<template>
  <div class="view">
    <header class="topbar">
      <button class="icon-btn" title="返回聊天" @click="emit('back')">
        <ArrowLeft :size="16" />
      </button>
      <span class="topbar-title">设置</span>
    </header>

    <main class="settings-body">
      <section class="settings-card">
        <h2>接口配置(OpenAI 兼容)</h2>
        <label>
          Base URL
          <input v-model="form.baseUrl" type="text" placeholder="https://api.openai.com/v1" />
        </label>
        <label>
          API Key
          <input v-model="form.apiKey" type="password" placeholder="sk-..." />
        </label>
        <label>
          默认模型(模型列表拉取失败时使用)
          <input v-model="form.model" type="text" placeholder="gpt-4o-mini / deepseek-chat 等" />
        </label>
        <label>
          翻译目标语言
          <input v-model="form.targetLang" type="text" placeholder="中文" />
        </label>
        <label class="settings-switch">
          <input v-model="form.enableFormTools" type="checkbox" />
          <span>启用 AI 填表(需模型支持工具调用;若普通对话报错可关闭)</span>
        </label>
        <label class="settings-switch">
          <input v-model="form.confirmBeforeFill" type="checkbox" />
          <span>先看后填:AI 填表前先展示填写计划,经我确认后再动手</span>
        </label>
        <div class="settings-actions">
          <button class="primary-btn" @click="onSave">保存</button>
          <span v-if="saved" class="saved-tip">已保存 ✓</span>
        </div>
      </section>

      <p class="settings-hint">
        兼容 OpenAI / DeepSeek / 通义千问 / Moonshot 等所有
        <code>/chat/completions</code> 接口。Key 仅保存在本地浏览器中。
        保存后会自动请求 <code>{Base URL}/models</code> 刷新对话页的模型下拉列表。
      </p>
      <p class="settings-hint">
        常用 Base URL:<br />
        OpenAI:<code>https://api.openai.com/v1</code><br />
        DeepSeek:<code>https://api.deepseek.com/v1</code><br />
        通义千问:<code>https://dashscope.aliyuncs.com/compatible-mode/v1</code><br />
        Ollama 本地:<code>http://localhost:11434/v1</code>
      </p>
      <p class="settings-hint">
        问题反馈 / 联系作者:<a
          href="mailto:djia18255@gmail.com"
          target="_blank"
          rel="noopener noreferrer"
          >djia18255@gmail.com</a
        >
      </p>
    </main>
  </div>
</template>
