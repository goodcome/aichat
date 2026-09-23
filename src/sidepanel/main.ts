// main.ts — 侧边栏入口

import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from '@/sidepanel/App.vue';

import '@/sidepanel/styles/theme.css';
import '@/sidepanel/styles/dropdown.css';
import '@/sidepanel/styles/chat.css';
import '@/sidepanel/styles/settings.css';

createApp(App).use(createPinia()).mount('#app');
