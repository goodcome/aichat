<script setup lang="ts">
// MessageItem.vue — 单条消息:用户气泡(复制/编辑/重新回答)、AI 回复(工具操作卡片/复制/重新回答/继续回答)、错误提示(重试)
import { computed, ref, type Component } from 'vue';
import {
  Copy,
  Check,
  Pencil,
  RefreshCw,
  Play,
  ScanSearch,
  PenLine,
  ListChecks,
  CheckSquare,
  MousePointerClick,
  UserRound,
  Undo2,
  Loader2,
  X,
} from 'lucide-vue-next';
import { renderMarkdown } from '@/sidepanel/utils/markdown';
import type { Message } from '@/types';

const props = withDefaults(
  defineProps<{
    message: Message;
    /** 是否是会话里的最后一条(决定「继续回答」是否可见) */
    isLast?: boolean;
  }>(),
  { isLast: false }
);

const emit = defineEmits<{
  (e: 'regenerate'): void;
  (e: 'edit', text: string): void;
  (e: 'continue'): void;
  (e: 'undo'): void;
  (e: 'plan', approved: boolean): void;
}>();

/** 填写计划状态的展示文案 */
const PLAN_STATUS_TEXT: Record<string, string> = {
  approved: '✓ 已确认,AI 正在/已经按计划填写',
  rejected: '✕ 已取消,未执行任何填写',
  expired: '已失效(会话被中断),如需填写请重新发起',
};

const html = computed(() =>
  props.message.role === 'assistant' && !props.message.error
    ? renderMarkdown(props.message.content)
    : ''
);

/* ---- 工具操作卡片 ---- */
const TOOL_ICONS: Record<string, Component> = {
  read_form: ScanSearch,
  fill: PenLine,
  select_option: ListChecks,
  set_checked: CheckSquare,
  click: MousePointerClick,
  update_profile: UserRound,
};

function toolIcon(name: string): Component {
  return TOOL_ICONS[name] ?? MousePointerClick;
}

/* ---- 整条消息复制 ---- */
const copied = ref(false);

async function copyMessage() {
  try {
    await navigator.clipboard.writeText(props.message.content);
  } catch {
    return;
  }
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

/* ---- 编辑用户消息 ---- */
const editing = ref(false);
const draft = ref('');

function startEdit() {
  draft.value = props.message.content;
  editing.value = true;
}

function cancelEdit() {
  editing.value = false;
}

function saveEdit() {
  const text = draft.value.trim();
  if (!text) return;
  editing.value = false;
  emit('edit', text);
}

/* ---- 代码块复制(v-html 内容,用事件委托) ---- */
async function onContentClick(e: MouseEvent) {
  const btn = (e.target as HTMLElement).closest('.code-copy-btn');
  if (!btn) return;
  const code = btn.closest('.code-block')?.querySelector('code')?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    return;
  }
  const label = btn.querySelector('span');
  if (label) {
    label.textContent = '已复制';
    setTimeout(() => (label.textContent = '复制'), 1500);
  }
}
</script>

<template>
  <div
    class="msg-row"
    :class="[message.role, { error: message.error, loading: message.loading }]"
  >
    <!-- 用户消息 -->
    <template v-if="message.role === 'user'">
      <div v-if="!editing" class="bubble">{{ message.content }}</div>
      <div v-else class="edit-box">
        <textarea v-model="draft" rows="3"></textarea>
        <div class="edit-actions">
          <button class="chip-btn" type="button" @click="cancelEdit">取消</button>
          <button class="chip-btn primary" type="button" @click="saveEdit">保存并发送</button>
        </div>
      </div>
      <div v-if="!editing" class="msg-actions">
        <button class="msg-copy-btn" type="button" @click="copyMessage">
          <Check v-if="copied" :size="13" />
          <Copy v-else :size="13" />
          <span>{{ copied ? '已复制' : '复制' }}</span>
        </button>
        <button class="msg-copy-btn" type="button" @click="startEdit">
          <Pencil :size="13" />
          <span>编辑</span>
        </button>
        <button class="msg-copy-btn" type="button" @click="emit('regenerate')">
          <RefreshCw :size="13" />
          <span>重新回答</span>
        </button>
      </div>
    </template>

    <!-- 错误提示 -->
    <template v-else-if="message.error">
      <div class="msg-content">{{ message.content }}</div>
      <div class="msg-actions always">
        <button class="msg-copy-btn" type="button" @click="emit('regenerate')">
          <RefreshCw :size="13" />
          <span>重试</span>
        </button>
      </div>
    </template>

    <!-- AI 回复 -->
    <template v-else>
      <!-- agent 过程中的页面操作卡片 -->
      <div v-if="message.toolCalls?.length" class="tool-calls">
        <div
          v-for="(tc, ti) in message.toolCalls"
          :key="tc.id || ti"
          class="tool-call"
          :class="{ fail: tc.ok === false }"
        >
          <component :is="toolIcon(tc.name)" :size="13" class="tool-icon" />
          <span class="tool-summary">{{ tc.summary || `正在执行 ${tc.name}…` }}</span>
          <Check v-if="tc.ok" :size="13" class="tool-status ok" />
          <X v-else-if="tc.ok === false" :size="13" class="tool-status err" />
          <Loader2 v-else :size="13" class="tool-status spin" />
        </div>
      </div>

      <!-- 先看后填:填写计划确认卡片 -->
      <div v-if="message.plan" class="fill-plan" :class="message.plan.status">
        <div class="plan-title">
          填写计划({{ message.plan.items.length }} 项)
          <span v-if="message.plan.status === 'pending'" class="plan-badge">待确认</span>
        </div>
        <div class="plan-rows">
          <div v-for="(it, pi) in message.plan.items" :key="pi" class="plan-row">
            <span class="plan-label">{{ it.label }}</span>
            <span class="plan-value">{{ it.value }}</span>
          </div>
        </div>
        <p v-if="message.plan.note" class="plan-note">{{ message.plan.note }}</p>
        <div v-if="message.plan.status === 'pending'" class="plan-actions">
          <button class="chip-btn primary" type="button" @click="emit('plan', true)">
            确认填写
          </button>
          <button class="chip-btn" type="button" @click="emit('plan', false)">取消</button>
        </div>
        <p v-else class="plan-status-line">{{ PLAN_STATUS_TEXT[message.plan.status] }}</p>
      </div>

      <!-- eslint-disable-next-line vue/no-v-html — markdown-it 已禁用原始 HTML,无注入风险 -->
      <div class="msg-content" v-html="html" @click="onContentClick"></div>

      <div
        v-if="!message.loading"
        class="msg-actions"
        :class="{ always: (message.stopped || !!message.undo) && isLast }"
      >
        <button class="msg-copy-btn" type="button" @click="copyMessage">
          <Check v-if="copied" :size="13" />
          <Copy v-else :size="13" />
          <span>{{ copied ? '已复制' : '复制' }}</span>
        </button>
        <button class="msg-copy-btn" type="button" @click="emit('regenerate')">
          <RefreshCw :size="13" />
          <span>重新回答</span>
        </button>
        <button
          v-if="message.undo"
          class="msg-copy-btn"
          type="button"
          title="把 AI 填写过的控件恢复为填写前的原值"
          @click="emit('undo')"
        >
          <Undo2 :size="13" />
          <span>撤销填写</span>
        </button>
        <button
          v-if="message.stopped && isLast"
          class="msg-copy-btn continue"
          type="button"
          @click="emit('continue')"
        >
          <Play :size="13" />
          <span>继续回答</span>
        </button>
      </div>
    </template>
  </div>
</template>
