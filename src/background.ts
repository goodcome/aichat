// background.ts — Service Worker:右键菜单、打开侧边栏、转发划词内容

import type { PendingAction } from '@/types';

// 点击工具栏图标时打开侧边栏
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error(err));

// 安装时创建右键菜单
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'ai-explain',
    title: '🤖 AI 解释:"%s"',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'ai-translate',
    title: '🌐 AI 翻译:"%s"',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'ai-summarize-page',
    title: '📝 AI 总结当前网页',
    contexts: ['page'],
  });
});

// 右键菜单点击:打开侧边栏,并把待处理动作写入 session storage
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;

  // 必须在用户手势的同步调用链里打开侧边栏
  chrome.sidePanel.open({ tabId: tab.id }).catch((err) => console.error(err));

  const base = { ts: Date.now(), tabId: tab.id };
  let action: PendingAction | null = null;

  if (info.menuItemId === 'ai-explain') {
    action = { ...base, type: 'explain', text: info.selectionText ?? '' };
  } else if (info.menuItemId === 'ai-translate') {
    action = { ...base, type: 'translate', text: info.selectionText ?? '' };
  } else if (info.menuItemId === 'ai-summarize-page') {
    action = { ...base, type: 'summarize' };
  }
  if (!action) return;

  // 侧边栏可能尚未加载完成,所以用 storage 而不是 message 传递
  await chrome.storage.session.set({ pendingAction: action });
});
