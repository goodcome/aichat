// utils/markdown.ts — 基于 markdown-it + highlight.js 的渲染
// html:false 禁止原始 HTML 注入,天然防 XSS;代码块自定义为带语言标签 + 复制按钮

import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js/lib/common';

// 复制按钮里的 Lucide copy 图标(HTML 字符串场景,组件用不了)
const COPY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';

const md: MarkdownIt = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

type RenderRule = NonNullable<typeof md.renderer.rules.link_open>;

// 链接在新标签页打开
const defaultLinkOpen: RenderRule =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// 代码围栏:语言标签头部 + 复制按钮 + 语法高亮
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const lang = (token.info || '').trim().split(/\s+/)[0];

  let highlighted: string | null = null;
  if (lang && hljs.getLanguage(lang)) {
    try {
      highlighted = hljs.highlight(token.content, {
        language: lang,
        ignoreIllegals: true,
      }).value;
    } catch {
      /* 高亮失败退回转义 */
    }
  }
  if (highlighted == null) highlighted = md.utils.escapeHtml(token.content);

  return (
    `<div class="code-block">` +
    `<div class="code-header">` +
    `<span class="code-lang">${md.utils.escapeHtml(lang || 'code')}</span>` +
    `<button class="code-copy-btn" type="button">${COPY_SVG}<span>复制</span></button>` +
    `</div>` +
    `<pre><code class="hljs">${highlighted}</code></pre>` +
    `</div>`
  );
};

/** 渲染 Markdown 为 HTML 字符串(配合 v-html 使用) */
export function renderMarkdown(text: string): string {
  return md.render(String(text ?? ''));
}
