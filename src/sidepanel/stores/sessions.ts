// stores/sessions.ts — 会话与对话逻辑(agent 循环 + 持久化到 chrome.storage.local)

import { defineStore } from 'pinia';
import {
  streamChat,
  type ChatMessage,
  type ApiToolCall,
} from '@/sidepanel/api/openai';
import { useSettingsStore } from '@/sidepanel/stores/settings';
import { useProfileStore } from '@/sidepanel/stores/profile';
import { FORM_TOOLS, ToolRuntime, undoFormFill } from '@/sidepanel/agent/tools';
import { ensureHostPermission } from '@/sidepanel/utils/permissions';
import type { FillPlanItem, Message, Session, ToolCallRecord } from '@/types';

const MAX_SESSIONS = 30; // 最多保留的会话数,避免存储无限膨胀
const HISTORY_LIMIT = 20; // 每次请求携带的最大历史条数
const MAX_TOOL_ROUNDS = 20; // 单次回复的最大工具轮数,防止模型死循环

const SYSTEM_PROMPT =
  '你是浏览器侧边栏里的 AI 助手,回答请简洁、准确,默认使用中文。';

/** 启用填表工具时追加的 agent 规则 */
const FORM_AGENT_PROMPT = `

你拥有读取和操作当前网页表单的工具(read_form / propose_fill_plan / fill / select_option / set_checked / click / update_profile)。当用户要求填写表单、录入信息时,按以下流程工作:
1. 先调用 read_form 获取表单快照(含 iframe 内的表单),了解页面上有哪些字段;
2. 根据用户提供的信息和下方【用户档案】确定每个字段要填什么;字段名不必与档案键名完全一致,靠语义匹配(如页面的「联系方式」对应档案的「手机号」);
3. 先看后填:确定好后,把全部填写项(含自定义下拉将选的选项)一次性通过 propose_fill_plan 提交等待用户确认;确认通过后按计划一次性执行,不要每项单独确认;被取消则不执行,询问用户想怎么调整;
4. 原生下拉(type=select)用 select_option;标记为 readonly 的输入框通常是自定义下拉组件,先 click 展开,再 read_form 查看 popupOptions,然后 click 目标选项;若两次尝试仍无法操作,跳过并在最后告知用户手动处理;
5. 档案里没有、用户也没提供的信息,绝不编造,直接跳过,并在计划的 note 里说明;
6. 分步向导表单:填完当前步骤后,可以 click「下一步 / 继续」类按钮进入下一步,重新 read_form 后为新步骤再提交一次填写计划;
7. 绝不点击提交/保存/登录/支付等最终按钮(工具也会拒绝执行),这类操作必须由用户完成;
8. 当用户明确要求「记住某些信息」或「把这个网页里的资料存入档案」时,先 read_form 读取页面上已填的真实值(区分占位符与真实内容),整理成字段调用 update_profile 保存,并在回复中列出保存了什么;未经用户要求不得擅自保存;
9. 全部操作结束后,简要汇报:已填写哪些字段、哪些字段缺信息或无法操作,并提醒用户检查后手动提交。`;

const PROFILE_EMPTY_HINT =
  '\n\n【用户档案】\n(用户尚未录入档案。如需使用档案填表,请提示用户到「个人档案」页录入常用信息。)';

/** 每个会话独立的 AbortController(不放进响应式 state,避免被 Proxy 包装) */
const abortControllers = new Map<string, AbortController>();

/** 每个会话待确认填写计划的 resolver(先看后填,用户点确认/取消时调用) */
const planResolvers = new Map<string, (approved: boolean) => void>();

function newSession(): Session {
  return {
    id: 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    title: '新会话',
    messages: [],
    updatedAt: Date.now(),
  };
}

/** 历史重放时一条消息的文本:user 用完整 prompt;带工具操作的回复附上操作摘要 */
function historyContent(m: Message): string {
  const base = m.role === 'user' && m.prompt ? m.prompt : m.content;
  if (m.role === 'assistant' && m.toolCalls?.length) {
    const ops = m.toolCalls
      .map((tc) => (tc.ok ? '✓' : '✗') + (tc.summary || tc.name))
      .join(';');
    return `${base}\n\n[该回复过程中执行过的页面操作:${ops}]`;
  }
  return base;
}

interface SessionsState {
  sessions: Session[];
  currentId: string | null;
  /** 正在生成回复的会话 id 列表(生成按会话隔离,切换会话互不影响) */
  generatingIds: string[];
}

export const useSessionsStore = defineStore('sessions', {
  state: (): SessionsState => ({
    sessions: [],
    currentId: null,
    generatingIds: [],
  }),

  getters: {
    current: (s): Session | undefined =>
      s.sessions.find((x) => x.id === s.currentId),
    /** 当前会话是否正在生成(仅约束当前会话的操作,其他会话可并行提问) */
    generating: (s): boolean =>
      s.currentId !== null && s.generatingIds.includes(s.currentId),
  },

  actions: {
    async load() {
      const { sessions, currentSessionId } = await chrome.storage.local.get([
        'sessions',
        'currentSessionId',
      ]);
      this.sessions = Array.isArray(sessions) ? (sessions as Session[]) : [];
      this.currentId = (currentSessionId as string | undefined) ?? null;

      if (!this.sessions.length) this.sessions.unshift(newSession());
      if (!this.sessions.some((s) => s.id === this.currentId)) {
        this.currentId = this.sessions[0].id;
      }
      // 面板关闭会中断生成,存盘里可能留有生成中的回复和待确认计划,处理方式与手动停止一致:
      // 空占位移除,有内容的转为已停止(可继续回答),计划标记为失效
      for (const s of this.sessions) {
        s.messages = s.messages.filter(
          (m) => !m.loading || m.content || m.toolCalls?.length
        );
        for (const m of s.messages) {
          if (m.plan?.status === 'pending') m.plan.status = 'expired';
          if (m.loading) {
            m.loading = false;
            m.stopped = true;
          }
        }
      }
    },

    persist() {
      this.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
      this.sessions = this.sessions.slice(0, MAX_SESSIONS);
      chrome.storage.local.set({
        // 响应式代理不能直接写入 chrome.storage,深拷贝为普通对象
        sessions: JSON.parse(JSON.stringify(this.sessions)) as Session[],
        currentSessionId: this.currentId,
      });
    },

    create() {
      const session = newSession();
      this.sessions.unshift(session);
      this.currentId = session.id;
      this.persist();
    },

    remove() {
      const idx = this.sessions.findIndex((s) => s.id === this.currentId);
      if (idx === -1) return;
      const [removed] = this.sessions.splice(idx, 1);
      abortControllers.get(removed.id)?.abort();
      if (!this.sessions.length) this.sessions.unshift(newSession());
      this.currentId = this.sessions[0].id;
      this.persist();
    },

    select(id: string) {
      this.currentId = id;
      this.persist();
    },

    stop() {
      // 只停止当前会话的生成,其他会话的回复不受影响
      if (this.currentId) abortControllers.get(this.currentId)?.abort();
    },

    /** 在当前会话追加一条错误提示(不会发给模型) */
    pushError(message: string) {
      const session = this.current;
      if (!session) return;
      session.messages.push({ role: 'assistant', content: message, error: true });
      session.updatedAt = Date.now();
      this.persist();
    },

    /**
     * 发送一条用户消息并流式接收回复
     * @param displayText 气泡里展示的内容
     * @param promptText  实际发给模型的内容(可携带网页正文等长上下文)
     */
    async send(displayText: string, promptText: string = displayText) {
      if (this.generating) return;
      const session = this.current;
      if (!session) return;

      session.messages.push({ role: 'user', content: displayText, prompt: promptText });
      if (session.title === '新会话') {
        session.title = displayText.slice(0, 20) || '新会话';
      }
      session.updatedAt = Date.now();
      this.persist();

      await this._streamReply(session);
    },

    /**
     * 重新回答:丢弃 index 处消息对应回复及其后的所有消息,重新生成
     * - index 是 assistant/错误消息:删除它(含)之后的所有消息
     * - index 是 user 消息:删除它之后的所有消息
     */
    async regenerateAt(index: number) {
      if (this.generating) return;
      const session = this.current;
      if (!session) return;
      const msg = session.messages[index];
      if (!msg) return;

      const cut = msg.role === 'user' ? index + 1 : index;
      // 截断后最后一条必须是 user 消息才能生成
      if (session.messages[cut - 1]?.role !== 'user') return;
      session.messages.splice(cut);
      session.updatedAt = Date.now();
      this.persist();

      await this._streamReply(session);
    },

    /** 编辑用户消息并重新发送(其后的消息全部丢弃) */
    async editAndResend(index: number, newText: string) {
      if (this.generating) return;
      const session = this.current;
      if (!session) return;
      const msg = session.messages[index];
      if (!msg || msg.role !== 'user') return;
      const text = newText.trim();
      if (!text) return;

      msg.content = text;
      msg.prompt = text;
      session.messages.splice(index + 1);
      session.updatedAt = Date.now();
      this.persist();

      await this._streamReply(session);
    },

    /** 继续被停止的回答:携带已生成的部分内容,让模型从断点续写 */
    async continueReply() {
      if (this.generating) return;
      const session = this.current;
      if (!session) return;
      const last = session.messages[session.messages.length - 1];
      if (!last || last.role !== 'assistant' || !last.stopped) return;

      await this._streamReply(session, { continueLast: true });
    },

    async _streamReply(session: Session, opts: { continueLast?: boolean } = {}) {
      const settings = useSettingsStore();
      const profile = useProfileStore();
      this.generatingIds.push(session.id);
      const abortController = new AbortController();
      abortControllers.set(session.id, abortController);
      const signal = abortController.signal;
      // 接口域名未授权时弹出授权请求(点击/回车链里有效);失败不阻断,由 fetch 错误提示兜底
      await ensureHostPermission(settings.baseUrl);

      let reply: Message;
      if (opts.continueLast) {
        // 续写:复用最后一条被停止的回复,增量追加
        reply = session.messages[session.messages.length - 1];
        reply.loading = true;
        reply.stopped = false;
      } else {
        session.messages.push({ role: 'assistant', content: '', loading: true });
        reply = session.messages[session.messages.length - 1];
      }

      // 是否启用填表工具(需模型支持 tool calling,设置页可关)
      const useTools = settings.enableFormTools;
      let systemPrompt = SYSTEM_PROMPT;
      if (useTools) {
        systemPrompt +=
          FORM_AGENT_PROMPT +
          (profile.isEmpty
            ? PROFILE_EMPTY_HINT
            : '\n\n【用户档案】\n' + profile.promptText);
      }

      // 组装上下文:system + 最近 N 条(排除错误提示;user 消息用完整 prompt)
      // 续写时包含带部分内容的回复本身;新回复时排除空占位
      const source = opts.continueLast
        ? session.messages
        : session.messages.slice(0, -1);
      const history: ChatMessage[] = source
        .filter((m) => !m.error)
        .slice(-HISTORY_LIMIT)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: historyContent(m),
        }));
      const agentMessages: ChatMessage[] = [
        { role: 'system', content: systemPrompt },
        ...history,
      ];
      if (opts.continueLast) {
        agentMessages.push({
          role: 'user',
          content:
            '你上一条回答被中断了。请从中断处直接继续输出剩余内容,衔接自然,不要重复已经输出过的内容,也不要加任何开场白。',
        });
      }

      // agent 循环:模型返回工具调用 → 执行并回传 → 模型继续,直到输出纯文本
      // 先看后填:确认回调把计划挂到回复消息上渲染,等用户点确认/取消;点「停止」视为取消
      const confirmPlan = settings.confirmBeforeFill
        ? (items: FillPlanItem[], note: string) =>
            new Promise<boolean>((resolve) => {
              reply.plan = { items, note: note || undefined, status: 'pending' };
              this.persist();
              planResolvers.set(session.id, (approved) => {
                if (reply.plan) reply.plan.status = approved ? 'approved' : 'rejected';
                resolve(approved);
              });
              signal.addEventListener(
                'abort',
                () => {
                  if (reply.plan?.status === 'pending') {
                    reply.plan.status = 'expired';
                    planResolvers.delete(session.id);
                    resolve(false);
                  }
                },
                { once: true }
              );
            })
        : undefined;
      const runtime = new ToolRuntime({ confirmPlan });
      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          let roundText = '';
          let toolCalls: ApiToolCall[] = [];

          for await (const ev of streamChat({
            baseUrl: settings.baseUrl,
            apiKey: settings.apiKey,
            model: settings.model,
            messages: agentMessages,
            signal,
            tools: useTools ? FORM_TOOLS : undefined,
          })) {
            if (ev.type === 'text') {
              roundText += ev.text;
              reply.content += ev.text;
            } else {
              toolCalls = ev.calls;
            }
          }

          if (!toolCalls.length) break; // 纯文本回复,本轮对话完成

          agentMessages.push({
            role: 'assistant',
            content: roundText || null,
            tool_calls: toolCalls,
          });
          // 工具执行后模型还会继续输出,文本之间留出段落分隔
          if (roundText) reply.content += '\n\n';

          for (const tc of toolCalls) {
            if (signal.aborted) {
              throw Object.assign(new Error('aborted'), { name: 'AbortError' });
            }
            const rec: ToolCallRecord = {
              id: tc.id,
              name: tc.function.name,
              args: tc.function.arguments,
            };
            (reply.toolCalls ??= []).push(rec);
            const exec = await runtime.execute(tc);
            rec.ok = exec.ok;
            rec.summary = exec.summary;
            agentMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: exec.result,
            });
            this.persist();
          }

          if (round === MAX_TOOL_ROUNDS - 1) {
            reply.content +=
              '\n\n(已达到单次回复的操作轮数上限,如需继续请再发一条消息。)';
          }
        }

        if (!reply.content) {
          reply.content = reply.toolCalls?.length ? '(操作完成)' : '(空回复)';
        }
        reply.stopped = false;
      } catch (err) {
        const e = err as Error;
        if (e.name === 'AbortError') {
          // 有部分内容(文本或已执行的操作)则标记为已停止(可继续),否则直接移除空占位
          if (reply.content || reply.toolCalls?.length) {
            reply.stopped = true;
          } else {
            session.messages.pop();
          }
        } else {
          // 无内容的占位回复直接移除,追加错误提示
          if (!reply.content && !reply.toolCalls?.length) session.messages.pop();
          // fetch 网络层失败只抛 TypeError: Failed to fetch,翻译成可排查的提示
          const detail =
            e instanceof TypeError
              ? '无法连接到接口。请检查:接口地址是否正确、网络或代理是否可用、本地服务(如 Ollama)是否已启动;或到设置页重新保存一次以完成站点访问授权。'
              : e.message;
          session.messages.push({
            role: 'assistant',
            content: '请求失败:' + detail,
            error: true,
          });
        }
      } finally {
        reply.loading = false;
        // 本轮有成功的填写操作时,记录撤销定位(中途停止的也可撤销)
        const undo = runtime.undoTarget();
        if (undo && (reply.content || reply.toolCalls?.length)) reply.undo = undo;
        this.generatingIds = this.generatingIds.filter((id) => id !== session.id);
        abortControllers.delete(session.id);
        planResolvers.delete(session.id);
        session.updatedAt = Date.now();
        this.persist();
      }
    },

    /** 先看后填:用户对填写计划做出决定(确认 / 取消) */
    resolvePlan(index: number, approved: boolean) {
      const session = this.current;
      const msg = session?.messages[index];
      if (!session || msg?.plan?.status !== 'pending') return;
      const resolver = planResolvers.get(session.id);
      if (!resolver) {
        // 生成流程已不在(如面板重载),计划无法继续执行
        msg.plan.status = 'expired';
        this.persist();
        return;
      }
      planResolvers.delete(session.id);
      resolver(approved); // resolver 内部更新 plan.status
      this.persist();
    },

    /** 撤销某条回复里 AI 填写的内容(把页面控件恢复为填写前的原值) */
    async undoFill(index: number) {
      const session = this.current;
      const msg = session?.messages[index];
      if (!session || !msg?.undo) return;
      const target = msg.undo;
      // 先摘掉撤销入口,避免执行期间重复点击
      msg.undo = undefined;
      try {
        const restored = await undoFormFill(target);
        msg.content += restored
          ? `\n\n> ↩️ 已撤销本次填写,${restored} 处控件恢复了原值,请到页面上确认。`
          : '\n\n> ⚠️ 没有可恢复的内容:页面可能已刷新或跳转,或此后又进行过新一轮填写,填写前的原值记录已丢失。';
      } catch {
        msg.content +=
          '\n\n> ⚠️ 撤销失败:页面可能已关闭、刷新或跳转,请手动检查修改。';
      }
      session.updatedAt = Date.now();
      this.persist();
    },
  },
});
