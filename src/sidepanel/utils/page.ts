// utils/page.ts — 提取当前活动标签页正文(总结功能使用)

import type { PageContent } from '@/types';

const MAX_CHARS = 12000; // 控制发送给模型的正文长度,避免超出上下文

/** 可注入脚本的协议白名单 */
const INJECTABLE_PROTOCOLS = ['http:', 'https:', 'file:'];

/**
 * 读取当前活动标签页的标题、地址与正文
 * @throws {Error} 内置页面 / 受保护页面 / 提取失败时抛出带友好文案的错误
 */
export async function extractActivePageText(): Promise<PageContent> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error('未找到活动标签页。');
  }

  // activeTab 模式下,未授权标签页的 url 不可见(undefined),
  // 此时不能预判是内置页面,直接尝试注入,由注入结果给出准确提示
  if (tab.url) {
    let protocol = '';
    try {
      protocol = new URL(tab.url).protocol;
    } catch {
      /* 解析失败则交给下方注入结果判断 */
    }
    if (protocol && !INJECTABLE_PROTOCOLS.includes(protocol)) {
      throw new Error(
        '当前是浏览器内置页面(如 chrome:// 设置页、新标签页),无法读取内容。请切换到普通网页后再试。'
      );
    }
  }

  let results: chrome.scripting.InjectionResult<PageContent>[];
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: grabText,
      args: [MAX_CHARS],
    });
  } catch {
    throw new Error(
      '暂时无权读取此页面。请点击浏览器工具栏上的问渠图标、或在网页上右键选择「AI 总结当前网页」,授权本页后重试。(chrome:// 内置页面与应用商店等受保护页面始终无法读取)'
    );
  }

  const page = results?.[0]?.result;
  if (!page?.text) {
    throw new Error('未能提取到页面正文,该页面可能没有文本内容。');
  }
  return page;
}

/** 在目标页面上下文中执行:提取正文文本(必须自包含,不能引用外部变量) */
function grabText(maxChars: number): PageContent {
  const root =
    document.querySelector('article') ||
    document.querySelector('main') ||
    document.body;
  const text = (root?.innerText ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);
  return { title: document.title, url: location.href, text };
}
