// stores/profile.ts — 个人档案(AI 填表数据源,持久化到 chrome.storage.local,仅本地)

import { defineStore } from 'pinia';
import type { Profile, ProfileField } from '@/types';

/** 首次使用时预置的常用字段模板 */
const TEMPLATE_FIELDS: ProfileField[] = [
  { label: '姓名', value: '' },
  { label: '手机号', value: '' },
  { label: '邮箱', value: '' },
  { label: '性别', value: '' },
  { label: '出生日期', value: '' },
  { label: '所在城市', value: '' },
  { label: '毕业院校', value: '' },
  { label: '专业', value: '' },
  { label: '最高学历', value: '' },
];

/** 简历全文注入 prompt 的长度上限 */
const MAX_RESUME_CHARS = 6000;

export const useProfileStore = defineStore('profile', {
  state: (): Profile => ({
    fields: [],
    resume: '',
  }),

  getters: {
    /** label 和 value 都非空的有效字段 */
    filledFields: (s): ProfileField[] =>
      s.fields.filter((f) => f.label.trim() && f.value.trim()),

    isEmpty(): boolean {
      return !this.filledFields.length && !this.resume.trim();
    },

    /** 拼给 system prompt 的档案文本 */
    promptText(): string {
      if (this.isEmpty) return '';
      const parts: string[] = [];
      if (this.filledFields.length) {
        parts.push(this.filledFields.map((f) => `${f.label}:${f.value}`).join('\n'));
      }
      const resume = this.resume.trim();
      if (resume) {
        parts.push('【简历/补充资料全文】\n' + resume.slice(0, MAX_RESUME_CHARS));
      }
      return parts.join('\n\n');
    },
  },

  actions: {
    async load() {
      const { profile } = await chrome.storage.local.get('profile');
      if (profile) this.$patch(profile as Partial<Profile>);
      // 首次使用给一套模板字段,降低录入门槛
      if (!this.fields.length) {
        this.fields = TEMPLATE_FIELDS.map((f) => ({ ...f }));
      }
    },

    async save() {
      await chrome.storage.local.set({
        // 响应式代理不能直接写入 chrome.storage,深拷贝为普通对象
        profile: JSON.parse(JSON.stringify({ fields: this.fields, resume: this.resume })) as Profile,
      });
    },

    addField() {
      this.fields.push({ label: '', value: '' });
    },

    removeField(index: number) {
      this.fields.splice(index, 1);
    },
  },
});
