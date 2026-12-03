// types.ts — 全局共享类型(侧边栏与 background 共用)

export type Role = 'user' | 'assistant' | 'system';

/** 一次页面操作工具调用的记录(挂在 assistant 消息上,展示 + 历史摘要共用) */
export interface ToolCallRecord {
  /** 模型返回的 tool_call_id */
  id: string;
  /** 工具名:read_form / fill / select_option / set_checked / click */
  name: string;
  /** 原始参数 JSON 字符串 */
  args: string;
  /** 执行是否成功 */
  ok?: boolean;
  /** 展示用摘要,如「姓名 ← 张三」 */
  summary?: string;
}

/** 填写计划里的一项(先看后填:执行前展示给用户确认) */
export interface FillPlanItem {
  ref: number;
  /** 字段名(优先取快照里的 label) */
  label: string;
  /** 将执行的操作:fill / select_option / set_checked / click */
  action: string;
  /** 将填入/选择的值(set_checked 为「勾选/取消勾选」) */
  value: string;
}

/** 一次填写计划及其确认状态 */
export interface FillPlan {
  items: FillPlanItem[];
  /** 模型的补充说明,如哪些字段缺信息跳过 */
  note?: string;
  /** pending 等待确认;approved 已确认;rejected 已取消;expired 会话中断已失效 */
  status: 'pending' | 'approved' | 'rejected' | 'expired';
}

/** 一条对话消息 */
export interface Message {
  role: Role;
  content: string;
  /** user 消息实际发给模型的完整内容(可携带网页正文等长上下文) */
  prompt?: string;
  /** 错误提示消息,展示用,不发给模型 */
  error?: boolean;
  /** 流式生成中 */
  loading?: boolean;
  /** 被用户手动停止,可继续回答 */
  stopped?: boolean;
  /** assistant 消息在 agent 过程中执行的页面操作 */
  toolCalls?: ToolCallRecord[];
  /** 本条回复中 AI 填写内容的撤销定位(填表后可一键恢复原值) */
  undo?: { tabId: number; frameIds: number[]; runId?: string };
  /** 先看后填:待确认/已处理的填写计划 */
  plan?: FillPlan;
}

/** 一个会话 */
export interface Session {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}

/** 接口设置 */
export interface Settings {
  baseUrl: string;
  apiKey: string;
  model: string;
  targetLang: string;
  /** 是否启用 AI 填表工具(需模型支持 tool calling;误报错时可关闭) */
  enableFormTools: boolean;
  /** 先看后填:填写前先展示计划,经确认后再执行 */
  confirmBeforeFill: boolean;
}

/** 提取到的网页内容 */
export interface PageContent {
  title: string;
  url: string;
  text: string;
}

/** 右键菜单产生的待处理动作(background → 侧边栏) */
export interface PendingAction {
  type: 'explain' | 'translate' | 'summarize';
  text?: string;
  ts: number;
  tabId: number;
}

/** 下拉组件选项 */
export interface DropdownItem {
  value: string;
  label: string;
}

/* ================= 个人档案(AI 填表数据源) ================= */

/** 档案里的一个常用字段 */
export interface ProfileField {
  label: string;
  value: string;
}

/** 个人档案:常用字段 + 自由文本简历,存 chrome.storage.local,仅本地 */
export interface Profile {
  fields: ProfileField[];
  /** 完整简历/补充资料(自由文本,模型自行取用) */
  resume: string;
}

/* ================= 表单快照(注入脚本 → 模型) ================= */

/** 快照里的一个表单字段 */
export interface FormField {
  ref: number;
  /** 控件类型:text/textarea/select/checkbox/radio/date/contenteditable... */
  type: string;
  /** 关联到的可读名称(label/placeholder/aria-label 等) */
  label: string;
  /** 当前值(checkbox/radio 为 checked 状态) */
  value: string;
  /** 原生 select 的可选项文本 */
  options?: string[];
  /** radio/checkbox 的分组名(同组互斥) */
  group?: string;
  required?: boolean;
  placeholder?: string;
}

/** 一次页面表单快照 */
export interface FormSnapshot {
  url: string;
  title: string;
  fields: FormField[];
  /** 当前可见的弹层选项(自定义下拉展开后出现,可 click 选择) */
  popupOptions?: { ref: number; text: string }[];
  /** 因数量限制被截断的字段数 */
  truncated?: number;
}

/** 注入操作脚本的执行结果 */
export interface ActionResult {
  ok: boolean;
  /** 成功时的简述或失败原因(回传给模型) */
  message: string;
}
