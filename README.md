# 问渠 AI v3 (Chrome 插件)

> 问渠那得清如许,为有源头活水来 —— 随问随答、还能动手填表的 AI 侧边栏。

基于 **Vue3 + TypeScript + Vite + CRXJS** 的 Chrome Side Panel AI 侧边栏插件,支持任意 **OpenAI 兼容 API**(OpenAI / DeepSeek / 通义千问 / Moonshot / 本地 Ollama 等)。UI 风格参考 Claude 官网。

## 功能

- 📋 **AI 填表(v3 新增)**:对话即可自动填写当前网页表单——AI 读取页面表单结构,结合「个人档案」智能匹配字段并逐个填写,全程高亮可见;缺失信息会汇总询问,绝不代替用户点击提交
- 👤 **个人档案(v3 新增)**:本地维护常用字段(姓名/电话/邮箱…)+ 简历全文,说一句「用我的档案填这个表」即可,数据仅存本地
- 💬 **多轮对话**:多会话管理,历史记录本地保存,可切换/删除
- 📝 **总结当前网页**:一键提取当前标签页正文,让 AI 总结要点
- 🔍 **划词解释** / 🌐 **划词翻译**:选中网页文字 → 右键发送到侧边栏
- 🎛 **模型下拉**:根据 Base URL 动态请求 `GET /models` 渲染,切换即时保存
- Markdown 渲染 + 代码语法高亮(highlight.js)+ 代码块/消息一键复制
- 流式输出、可中途停止、深色模式自适应

## AI 填表使用说明

1. 点击聊天页顶栏的「个人档案」图标,录入常用字段和简历资料(可选但推荐)
2. 打开要填写的网页表单,在侧边栏点击「AI 填表」,或直接对话:「帮我填这个表,姓名张三,电话 138…」
3. AI 会先读取表单结构,再逐个字段填写,聊天里实时显示每步操作卡片,页面上同步高亮
4. 填写完成后 AI 汇报结果;**提交按钮永远由你手动点击**(工具层强制拒绝提交类点击)

> 要求所配模型支持 tool calling(DeepSeek-V3 / GPT-4o / 通义 qwen-plus 及以上均可)。若模型不支持导致普通对话报错,可到设置页关闭「启用 AI 填表」。
>
> 第一期支持原生表单控件(输入框/textarea/select/勾选/单选/富文本);Element Plus 等自定义下拉可通过「点击展开 → 选择弹层选项」处理部分场景,复杂组件(级联/日期面板)暂需手动。

## 开发

```bash
npm install       # 安装依赖
npm run dev       # 开发模式(HMR 热更新)
npm run build     # 类型检查(vue-tsc)+ 生产构建,输出到 dist/
npm run typecheck # 仅类型检查
```

## 安装到 Chrome

1. 先执行 `npm run build`
2. 打开 `chrome://extensions/` → 开启右上角 **「开发者模式」**
3. 点 **「加载已解压的扩展程序」** → 选择 **`dist` 文件夹**(不是项目根目录!)
4. 点工具栏插件图标打开侧边栏

> 开发时用 `npm run dev` 也加载 `dist` 文件夹,代码改动会热更新到插件。

## 配置

首次打开侧边栏会自动进入设置页,填写:

| 配置项 | 说明 | 示例 |
|---|---|---|
| Base URL | OpenAI 兼容接口地址(不含 `/chat/completions`) | `https://api.deepseek.com/v1` |
| API Key | 对应平台的密钥,仅保存在本地浏览器 | `sk-...` |
| 默认模型 | `/models` 拉取失败时使用 | `deepseek-chat` |
| 翻译目标语言 | 划词翻译的目标语言 | `中文` |

常用平台 Base URL:

- OpenAI:`https://api.openai.com/v1`
- DeepSeek:`https://api.deepseek.com/v1`
- 通义千问:`https://dashscope.aliyuncs.com/compatible-mode/v1`
- Moonshot:`https://api.moonshot.cn/v1`
- 本地 Ollama:`http://localhost:11434/v1`(Key 随便填)

## 项目结构

```
ai-sidebar-extension-v3/
├── manifest.json                # MV3 清单(CRXJS 构建时处理路径)
├── sidepanel.html               # 侧边栏 HTML 入口
├── vite.config.js               # Vite + @crxjs/vite-plugin + @ 别名
├── tsconfig.json                # TypeScript 配置(strict)
├── icons/                       # 插件图标 PNG
└── src/
    ├── types.ts                 # 全局共享类型(Message/Session/Profile/FormSnapshot...)
    ├── env.d.ts                 # Vite 客户端类型 + .vue 模块声明
    ├── background.ts            # Service Worker:右键菜单、打开侧边栏
    └── sidepanel/
        ├── main.ts              # 入口:createApp + Pinia + 全局样式
        ├── App.vue              # 根组件:视图切换、划词动作分发
        ├── views/
        │   ├── ChatView.vue     # 聊天视图(含 AI 填表入口)
        │   ├── SettingsView.vue # 设置视图(含填表工具开关)
        │   └── ProfileView.vue  # 个人档案编辑(v3 新增)
        ├── components/
        │   ├── Dropdown.vue     # 自定义下拉(会话/模型共用)
        │   └── MessageItem.vue  # 单条消息(气泡/Markdown/工具操作卡片)
        ├── agent/               # v3 新增:AI 填表 agent
        │   ├── formScripts.ts   # 注入页面的自包含脚本:表单快照 + 执行操作
        │   └── tools.ts         # 工具 Schema 定义 + 执行分发(ToolRuntime)
        ├── stores/
        │   ├── settings.ts      # 接口设置(chrome.storage.sync)
        │   ├── sessions.ts      # 会话 + agent 循环(chrome.storage.local)
        │   └── profile.ts       # 个人档案(v3 新增,chrome.storage.local)
        ├── api/openai.ts        # OpenAI 兼容接口(流式/tool calling/模型列表)
        ├── utils/
        │   ├── markdown.ts      # markdown-it + highlight.js
        │   ├── page.ts          # 提取当前标签页正文
        │   └── summarize.ts     # 总结当前网页
        └── styles/              # 全局样式(Claude 风格主题)
```

## 技术栈

- **Vue 3.5**(Composition API + `<script setup lang="ts">`)+ **Pinia** 状态管理
- **TypeScript**(strict 模式,`vue-tsc` 类型检查,`@types/chrome` 提供扩展 API 类型)
- **Vite 5** + **@crxjs/vite-plugin**(manifest 处理 + HMR)
- **lucide-vue-next** 图标、**markdown-it** 渲染、**highlight.js** 代码高亮

## 注意事项

- `chrome://`、新标签页、Chrome 商店等浏览器内置/受保护页面无法提取正文或填表(会给出友好提示)
- AI 填表依赖 `activeTab` 授权:若切换过标签页后操作失败,点击一次工具栏的问渠图标即可重新授权
- 个人档案、会话记录均只保存在本地浏览器(`chrome.storage`),不会上传到任何服务器;档案内容仅在你发起填表/对话时,作为上下文发给你自己配置的模型接口
- 网页正文最多截取 12000 字符发送给模型;单次表单快照最多收集 120 个字段
- 单次回复最多执行 20 轮工具调用(防止死循环),超出后可再发一条消息继续
- 最多保留 30 个会话,自动清理最旧的
