<script setup lang="ts">
// Dropdown.vue — 自定义下拉组件(原生 select 的弹出列表无法用 CSS 定制)
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { ChevronDown, Check } from 'lucide-vue-next';
import type { DropdownItem } from '@/types';

const props = withDefaults(
  defineProps<{
    items?: DropdownItem[];
    modelValue?: string | null;
    placeholder?: string;
    /** 菜单展开方向 */
    direction?: 'down' | 'up';
  }>(),
  {
    items: () => [],
    modelValue: null,
    placeholder: '请选择',
    direction: 'down',
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);

const currentLabel = computed(() => {
  const item = props.items.find((i) => i.value === props.modelValue);
  return item?.label ?? props.modelValue ?? props.placeholder;
});

function select(value: string) {
  open.value = false;
  if (value !== props.modelValue) emit('update:modelValue', value);
}

function onDocClick(e: MouseEvent) {
  if (!root.value?.contains(e.target as Node)) open.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false;
}

onMounted(() => {
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div ref="root" class="dropdown" :class="{ open, 'drop-up': direction === 'up' }">
    <button type="button" class="dd-trigger" @click="open = !open">
      <span class="dd-label">{{ currentLabel }}</span>
      <span class="dd-chevron"><ChevronDown :size="14" /></span>
    </button>
    <div v-if="open" class="dd-menu">
      <div v-if="!items.length" class="dd-empty">暂无选项</div>
      <button
        v-for="it in items"
        :key="it.value"
        type="button"
        class="dd-item"
        :class="{ active: it.value === modelValue }"
        @click="select(it.value)"
      >
        <span class="dd-item-label">{{ it.label }}</span>
        <span class="dd-item-check"><Check v-if="it.value === modelValue" :size="14" /></span>
      </button>
    </div>
  </div>
</template>
