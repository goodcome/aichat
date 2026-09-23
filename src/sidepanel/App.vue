<script setup lang="ts">
// App.vue — 根组件:视图切换 + 右键菜单划词动作分发
import { ref, onMounted } from 'vue';
import ChatView from '@/sidepanel/views/ChatView.vue';
import SettingsView from '@/sidepanel/views/SettingsView.vue';
import ProfileView from '@/sidepanel/views/ProfileView.vue';
import { useSettingsStore } from '@/sidepanel/stores/settings';
import { useSessionsStore } from '@/sidepanel/stores/sessions';
import { useProfileStore } from '@/sidepanel/stores/profile';
import { summarizeCurrentPage } from '@/sidepanel/utils/summarize';
import type { PendingAction } from '@/types';

const view = ref<'chat' | 'settings' | 'profile'>('chat');
const ready = ref(false);
const settings = useSettingsStore();
const sessions = useSessionsStore();
const profile = useProfileStore();

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** 处理右键菜单产生的划词/总结动作 */
function handlePendingAction(action: PendingAction) {
  if (sessions.generating) return;
  if (!settings.apiKey) {
    view.value = 'settings';
    return;
  }
  view.value = 'chat';

  if (action.type === 'explain' && action.text) {
    sessions.send(
      `🔍 解释:${truncate(action.text, 60)}`,
      `请解释下面这段内容的含义,如有专业术语请一并说明:\n\n${action.text}`
    );
  } else if (action.type === 'translate' && action.text) {
    sessions.send(
      `🌐 翻译:${truncate(action.text, 60)}`,
      `请把下面的内容翻译成${settings.targetLang},只输出译文:\n\n${action.text}`
    );
  } else if (action.type === 'summarize') {
    summarizeCurrentPage();
  }
}

onMounted(async () => {
  await Promise.all([settings.load(), sessions.load(), profile.load()]);
  ready.value = true;

  settings.refreshModels();

  // 首次使用未配置 Key,直接进设置页
  if (!settings.apiKey) view.value = 'settings';

  // 处理打开面板前就产生的动作(侧边栏加载晚于右键点击)
  const { pendingAction } = await chrome.storage.session.get('pendingAction');
  if (pendingAction) {
    await chrome.storage.session.remove('pendingAction');
    handlePendingAction(pendingAction as PendingAction);
  }

  // 面板常驻时,监听后续的右键菜单动作
  chrome.storage.session.onChanged.addListener((changes) => {
    const action = changes.pendingAction?.newValue as PendingAction | undefined;
    if (action) {
      chrome.storage.session.remove('pendingAction');
      handlePendingAction(action);
    }
  });
});
</script>

<template>
  <template v-if="ready">
    <ChatView
      v-if="view === 'chat'"
      @open-settings="view = 'settings'"
      @open-profile="view = 'profile'"
    />
    <SettingsView v-else-if="view === 'settings'" @back="view = 'chat'" />
    <ProfileView v-else @back="view = 'chat'" />
  </template>
</template>
