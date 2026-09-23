// utils/summarize.ts — 总结当前网页(聊天视图按钮与右键菜单共用)

import { useSessionsStore } from '@/sidepanel/stores/sessions';
import { extractActivePageText } from '@/sidepanel/utils/page';
import type { PageContent } from '@/types';

export async function summarizeCurrentPage(): Promise<void> {
  const sessions = useSessionsStore();
  if (sessions.generating) return;

  let page: PageContent;
  try {
    page = await extractActivePageText();
  } catch (err) {
    sessions.pushError((err as Error).message);
    return;
  }

  await sessions.send(
    `📝 请总结当前网页:${page.title}`,
    `请用中文总结下面这个网页的核心内容,先给出一句话概括,再列出 3-6 个要点。\n` +
      `标题:${page.title}\n地址:${page.url}\n\n正文内容:\n${page.text}`
  );
}
