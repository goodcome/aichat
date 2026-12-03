<script setup lang="ts">
// ChatView.vue — 聊天视图:顶栏会话管理、消息流、输入区、模型下拉
import { ref, computed, watch, nextTick } from 'vue';
import {
  Plus,
  Trash2,
  Settings,
  FileText,
  FileQuestion,
  Save,
  Square,
  Send,
  Bot,
  UserRound,
  ClipboardList,
} from 'lucide-vue-next';
import Dropdown from '@/sidepanel/components/Dropdown.vue';
import MessageItem from '@/sidepanel/components/MessageItem.vue';
import { useSettingsStore } from '@/sidepanel/stores/settings';
import { useSessionsStore } from '@/sidepanel/stores/sessions';
import { summarizeCurrentPage } from '@/sidepanel/utils/summarize';
import { extractActivePageText } from '@/sidepanel/utils/page';
import { ensureActiveTabPermission } from '@/sidepanel/utils/permissions';
import type { DropdownItem, Message } from '@/types';

const emit = defineEmits<{
  (e: 'open-settings'): void;
  (e: 'open-profile'): void;
}>();

const settings = useSettingsStore();
const sessions = useSessionsStore();

const input = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const containerEl = ref<HTMLElement | null>(null);

/* ---- 下拉数据 ---- */
const sessionItems = computed<DropdownItem[]>(() =>
  sessions.sessions.map((s) => ({ value: s.id, label: s.title }))
);
const modelItems = computed<DropdownItem[]>(() => {
  const list = settings.models.map((id) => ({ value: id, label: id }));
  // /models 拉取失败或不含当前模型时,保留手填的默认模型
  if (settings.model && !settings.models.includes(settings.model)) {
    list.unshift({ value: settings.model, label: settings.model });
  }
  return list;
});

const currentSessionId = computed<string | null>({
  get: () => sessions.currentId,
  set: (id) => {
    if (id) sessions.select(id);
  },
});
const currentModel = computed<string>({
  get: () => settings.model,
  set: (model) => settings.save({ model }),
});

const messages = computed<Message[]>(() => sessions.current?.messages ?? []);

/* ---- 发送 ---- */
function ensureApiKey(): boolean {
  if (settings.apiKey) return true;
  emit('open-settings');
  return false;
}

function onSend() {
  const text = input.value.trim();
  if (!text || sessions.generating) return;
  if (!ensureApiKey()) return;
  input.value = '';
  if (inputEl.value) inputEl.value.style.height = 'auto';
  sessions.send(text);
}

/** 问此页:把当前网页正文作为上下文,连同输入框里的问题一起提问 */
async function onAskPage() {
  if (sessions.generating) return;
  if (!ensureApiKey()) return;
  const question = input.value.trim();
  if ((await ensureActiveTabPermission([settings.baseUrl])) === 'denied') {
    sessions.pushError('未获得访问授权,无法读取页面内容。请重新点击「问此页」并在弹窗中选择「允许」。');
    return;
  }
  let page;
  try {
    page = await extractActivePageText();
  } catch (err) {
    sessions.pushError((err as Error).message);
    return;
  }
  input.value = '';
  if (inputEl.value) inputEl.value.style.height = 'auto';
  const q = question || '请概括这个网页,并说明它主要在讲什么、能帮我做什么。';
  sessions.send(
    question ? `❓ 关于此页:${question}` : `❓ 关于此页:${page.title}`,
    `请根据下面这个网页的内容回答我的问题。若网页内容不足以回答,请如实说明。\n` +
      `我的问题:${q}\n\n` +
      `网页标题:${page.title}\n地址:${page.url}\n\n网页正文:\n${page.text}`
  );
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    onSend();
  }
}

/** 输入框自适应高度 */
function autoResize() {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
}

async function onSummarize() {
  if (sessions.generating) return;
  if (!ensureApiKey()) return;
  // 当前网站 + 接口域名合并成一次授权弹窗(一次手势只够弹一次)
  if ((await ensureActiveTabPermission([settings.baseUrl])) === 'denied') {
    sessions.pushError('未获得访问授权,无法读取页面内容。请重新点击「总结此页」并在弹窗中选择「允许」。');
    return;
  }
  summarizeCurrentPage();
}

/** 填表/存档案类页面 agent 动作的公共前置检查(在点击手势链内完成授权弹窗) */
async function ensurePageAgentReady(action: string): Promise<boolean> {
  if (sessions.generating) return false;
  if (!ensureApiKey()) return false;
  if (!settings.enableFormTools) {
    sessions.pushError('该功能依赖 AI 填表工具,当前已在设置中关闭,请到设置页开启后再试。');
    return false;
  }
  // 当前网站 + 接口域名合并成一次授权弹窗(一次手势只够弹一次)
  if ((await ensureActiveTabPermission([settings.baseUrl])) === 'denied') {
    sessions.pushError(`未获得访问授权,无法读取页面。请重新点击「${action}」并在弹窗中选择「允许」。`);
    return false;
  }
  return true;
}

/** AI 填表:让模型读取当前页表单并用档案资料填写 */
async function onFillForm() {
  if (!(await ensurePageAgentReady('AI 填表'))) return;
  sessions.send(
    '📋 请帮我填写当前页面的表单',
    '请读取当前网页的表单,结合我的档案资料和本会话里我提供过的信息,尽可能填写所有匹配的字段。' +
      '没有的信息不要编造;填完后汇总:已填写哪些字段、哪些字段缺信息或无法自动操作,并提醒我检查后手动提交。'
  );
}

/** 存入档案:从当前网页已填的表单里提取个人信息,保存到本地档案 */
async function onSaveToProfile() {
  if (!(await ensurePageAgentReady('存入档案'))) return;
  sessions.send(
    '💾 把这个网页里的资料存入我的档案',
    '请读取当前网页的表单(read_form),从中识别出属于我的个人信息(如姓名、电话、邮箱、地址、证件号、教育或工作信息等)。' +
      '注意只取真实填写的值:空字段和占位符跳过,密码、验证码等敏感凭据绝不保存。' +
      '整理成「字段名 + 值」调用 update_profile 存入档案,最后列出保存了哪些内容,方便我核对。'
  );
}

/* ---- 消息变化时滚动到底部(含流式输出与工具操作卡片) ---- */
watch(
  () => {
    const last = messages.value[messages.value.length - 1];
    return `${sessions.currentId}:${messages.value.length}:${last?.content.length ?? 0}:${last?.toolCalls?.length ?? 0}:${last?.plan?.status ?? ''}`;
  },
  async () => {
    await nextTick();
    const el = containerEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  }
);
</script>

<template>
  <div class="view">
    <header class="topbar">
      <Dropdown
        v-model="currentSessionId"
        class="session-dd"
        :items="sessionItems"
        placeholder="选择会话"
        title="切换会话"
      />
      <button class="icon-btn" title="新建会话" @click="sessions.create()">
        <Plus :size="16" />
      </button>
      <button class="icon-btn" title="删除当前会话" @click="sessions.remove()">
        <Trash2 :size="16" />
      </button>
      <button class="icon-btn" title="个人档案(AI 填表资料)" @click="emit('open-profile')">
        <UserRound :size="16" />
      </button>
      <button class="icon-btn" title="设置" @click="emit('open-settings')">
        <Settings :size="16" />
      </button>
    </header>

    <main ref="containerEl" class="chat-container">
      <div v-if="!messages.length" class="empty-tip">
        <div class="empty-icon"><Bot :size="32" /></div>
        <p class="empty-title">你好,我是问渠</p>
        <p class="sub">
          直接输入问题,或试试下方「总结此页」「AI 填表」;<br />
          输入问题后点「问此页」,AI 会结合当前网页内容回答;<br />
          也可以在网页上划词后右键发送给我。先到顶栏「个人档案」录入常用资料,填表更省心。
        </p>
      </div>
      <!-- key 带会话 id:切换会话时重建组件,避免编辑框等组件内状态落到另一会话的同位置消息上 -->
      <MessageItem
        v-for="(m, i) in messages"
        :key="`${sessions.currentId}:${i}`"
        :message="m"
        :is-last="i === messages.length - 1"
        @regenerate="sessions.regenerateAt(i)"
        @edit="(text) => sessions.editAndResend(i, text)"
        @continue="sessions.continueReply()"
        @undo="sessions.undoFill(i)"
        @plan="(approved) => sessions.resolvePlan(i, approved)"
      />
    </main>

    <footer class="input-area">
      <div class="quick-actions">
        <button class="chip-btn" title="总结当前网页的核心内容" @click="onSummarize">
          <span class="chip-icon"><FileText :size="13" /></span>总结此页
        </button>
        <button
          class="chip-btn"
          title="带上当前网页内容提问:先在输入框输入问题再点这里;不输入则让 AI 介绍此页"
          @click="onAskPage"
        >
          <span class="chip-icon"><FileQuestion :size="13" /></span>问此页
        </button>
        <button class="chip-btn" title="用档案资料自动填写当前页表单" @click="onFillForm">
          <span class="chip-icon"><ClipboardList :size="13" /></span>AI 填表
        </button>
        <button
          class="chip-btn"
          title="从当前网页已填的表单中提取个人信息,存入本地档案"
          @click="onSaveToProfile"
        >
          <span class="chip-icon"><Save :size="13" /></span>存档案
        </button>
        <button v-if="sessions.generating" class="chip-btn stop" @click="sessions.stop()">
          <span class="chip-icon"><Square :size="13" /></span>停止
        </button>
        <Dropdown
          v-model="currentModel"
          class="model-dd"
          :items="modelItems"
          direction="up"
          placeholder="选择模型"
          title="选择模型"
        />
      </div>
      <div class="input-row">
        <textarea
          ref="inputEl"
          v-model="input"
          rows="1"
          placeholder="输入消息,Enter 发送,Shift+Enter 换行"
          @keydown="onKeydown"
          @input="autoResize"
        ></textarea>
        <button
          class="send-btn"
          title="发送"
          :disabled="sessions.generating"
          @click="onSend"
        >
          <Send :size="16" />
        </button>
      </div>
    </footer>
  </div>
</template>
