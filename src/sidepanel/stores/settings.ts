// stores/settings.ts — 接口设置(持久化到 chrome.storage.sync)

import { defineStore } from 'pinia';
import { fetchModels } from '@/sidepanel/api/openai';
import type { Settings } from '@/types';

const DEFAULTS: Settings = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  targetLang: '中文',
  enableFormTools: true,
  confirmBeforeFill: true,
};

interface SettingsState extends Settings {
  /** GET /models 拉取到的模型列表(不持久化,每次打开重新拉) */
  models: string[];
}

export const useSettingsStore = defineStore('settings', {
  state: (): SettingsState => ({
    ...DEFAULTS,
    models: [],
  }),

  actions: {
    async load() {
      const { settings } = await chrome.storage.sync.get('settings');
      if (settings) this.$patch(settings as Partial<Settings>);
    },

    /** 合并保存设置 */
    async save(partial: Partial<Settings> = {}) {
      this.$patch(partial);
      const { baseUrl, apiKey, model, targetLang, enableFormTools, confirmBeforeFill } = this;
      const settings: Settings = { baseUrl, apiKey, model, targetLang, enableFormTools, confirmBeforeFill };
      await chrome.storage.sync.set({ settings });
    },

    /** 根据当前 baseUrl/Key 刷新模型列表;失败时置空,由界面降级为手填模型 */
    async refreshModels() {
      this.models = await fetchModels({ baseUrl: this.baseUrl, apiKey: this.apiKey });
    },
  },
});
