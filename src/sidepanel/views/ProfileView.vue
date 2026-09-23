<script setup lang="ts">
// ProfileView.vue — 个人档案编辑:常用字段 + 简历全文(AI 填表数据源)
import { ref } from 'vue';
import { ArrowLeft, Plus, Trash2 } from 'lucide-vue-next';
import { useProfileStore } from '@/sidepanel/stores/profile';

const emit = defineEmits<{
  (e: 'back'): void;
}>();

const profile = useProfileStore();
const saved = ref(false);

async function onSave() {
  await profile.save();
  saved.value = true;
  setTimeout(() => (saved.value = false), 1200);
}
</script>

<template>
  <div class="view">
    <header class="topbar">
      <button class="icon-btn" title="返回聊天" @click="emit('back')">
        <ArrowLeft :size="16" />
      </button>
      <span class="topbar-title">个人档案</span>
    </header>

    <main class="settings-body">
      <p class="settings-hint">
        档案是「AI 填表」的数据来源:在聊天里说「用我的档案填写这个表单」,
        AI 会从下面的资料中取值。<b>所有数据仅保存在本地浏览器中,不会上传。</b>
      </p>

      <section class="settings-card">
        <h2>常用字段</h2>
        <div v-for="(field, i) in profile.fields" :key="i" class="profile-field-row">
          <input v-model="field.label" type="text" placeholder="字段名,如:姓名" class="profile-label-input" />
          <input v-model="field.value" type="text" placeholder="内容" class="profile-value-input" />
          <button class="icon-btn" title="删除该字段" @click="profile.removeField(i)">
            <Trash2 :size="14" />
          </button>
        </div>
        <button class="chip-btn" type="button" @click="profile.addField()">
          <span class="chip-icon"><Plus :size="13" /></span>添加字段
        </button>
      </section>

      <section class="settings-card">
        <h2>简历 / 补充资料(可选)</h2>
        <p class="settings-hint" style="padding: 0; margin-bottom: 8px">
          粘贴完整简历或任何补充信息(教育经历、工作经历、项目、技能、自我评价…),
          格式随意,AI 会自行理解取用。
        </p>
        <textarea
          v-model="profile.resume"
          class="profile-resume"
          rows="12"
          placeholder="例:&#10;教育经历:XX大学 计算机科学 本科 2019.09-2023.06&#10;工作经历:XX公司 前端开发 2023.07 至今,负责……&#10;技能:Vue / TypeScript / Node.js"
        ></textarea>
      </section>

      <div class="settings-actions">
        <button class="primary-btn" @click="onSave">保存档案</button>
        <span v-if="saved" class="saved-tip">已保存 ✓</span>
      </div>
    </main>
  </div>
</template>
