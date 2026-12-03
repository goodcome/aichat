// agent/tools.ts — AI 填表工具:注册给模型的 Schema 定义 + 执行分发

import type { ToolDef, ApiToolCall } from '@/sidepanel/api/openai';
import type { FormSnapshot, ActionResult, FillPlanItem } from '@/types';
import { useProfileStore } from '@/sidepanel/stores/profile';
import {
  snapshotFormsInPage,
  performFormAction,
  undoFormActions,
  type FormAction,
} from '@/sidepanel/agent/formScripts';

/** 单次快照收集的最大字段数(防止巨型后台页面撑爆上下文,allFrames 下按 frame 各自计) */
const MAX_FIELDS = 120;

/** 子 frame 字段的全局编号从此开始,避免与顶层 frame 的本地编号冲突 */
const SUBFRAME_REF_BASE = 100000;

/** 注册给模型的工具列表 */
export const FORM_TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'read_form',
      description:
        '读取当前网页上所有可见的表单控件(含 iframe 内的表单),返回结构化快照:每个字段有编号 ref、名称 label、类型 type、当前值 value、下拉可选项 options。' +
        '填写任何表单前必须先调用它;页面发生变化(如点击展开了弹层、进入下一步)后应再次调用观察。' +
        '返回中的 popupOptions 是当前可见的自定义下拉弹层选项,可用 click 选择。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fill',
      description:
        '向文本类输入控件(input/textarea/富文本)填写内容,会覆盖原值。日期输入框(type=date)使用 YYYY-MM-DD 格式。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'number', description: 'read_form 返回的字段编号' },
          value: { type: 'string', description: '要填写的内容' },
        },
        required: ['ref', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'select_option',
      description: '在原生下拉框(select)中按选项文本选择一项。仅适用于 type=select 的字段。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'number', description: 'read_form 返回的字段编号' },
          option: { type: 'string', description: '目标选项的文本(支持模糊包含匹配)' },
        },
        required: ['ref', 'option'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_checked',
      description: '勾选或取消勾选 checkbox / 选中 radio 单选项。同 group 的 radio 互斥。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'number', description: 'read_form 返回的字段编号' },
          checked: { type: 'boolean', description: 'true 勾选,false 取消' },
        },
        required: ['ref', 'checked'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'click',
      description:
        '点击一个控件或弹层选项。用于:展开自定义下拉(readonly 输入框)、选择 popupOptions 中的选项、点击分步表单的「下一步/继续」进入下一步。' +
        '提交/保存/登录等敏感按钮会被拒绝,最终提交必须由用户手动完成。点击引起页面变化后请重新 read_form。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'number', description: '目标元素编号(字段或 popupOptions 里的 ref)' },
        },
        required: ['ref'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_fill_plan',
      description:
        '提交填写计划,等待用户确认(先看后填)。在执行任何 fill / select_option / set_checked 之前必须先调用它,' +
        '把打算填写的全部字段与值一次性列出(含自定义下拉将要选择的选项);未经确认的填写会被拒绝执行。' +
        '用户确认后按计划一次性执行完,不要每个字段单独请求确认;分步向导表单每个步骤提交一次计划。',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: '计划执行的填写项列表',
            items: {
              type: 'object',
              properties: {
                ref: { type: 'number', description: 'read_form 返回的字段编号' },
                label: { type: 'string', description: '字段名称' },
                action: {
                  type: 'string',
                  description: '将执行的操作:fill / select_option / set_checked / click',
                },
                value: {
                  type: 'string',
                  description: '将填入或选择的值;set_checked 写「勾选」或「取消勾选」',
                },
              },
              required: ['ref', 'label', 'action', 'value'],
            },
          },
          note: {
            type: 'string',
            description: '给用户的补充说明,如哪些字段因缺信息跳过、有什么需要注意',
          },
        },
        required: ['items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_profile',
      description:
        '把用户的个人信息字段保存/更新到本地档案(仅存在用户本机,是 AI 填表的数据源)。' +
        '仅在用户明确要求时使用:如「记住我的手机号」,或要求把当前网页里已填的资料存入档案。' +
        '同名字段会更新值,新字段会追加。禁止保存密码、验证码等敏感凭据。',
      parameters: {
        type: 'object',
        properties: {
          fields: {
            type: 'array',
            description: '要保存的字段列表',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: '字段名,如「姓名」「手机号」' },
                value: { type: 'string', description: '字段值' },
              },
              required: ['label', 'value'],
            },
          },
        },
        required: ['fields'],
      },
    },
  },
];

/** 可注入脚本的协议白名单(与 utils/page.ts 保持一致) */
const INJECTABLE_PROTOCOLS = ['http:', 'https:', 'file:'];

/** 锁定当前活动标签页并校验可注入性,返回 tabId */
async function lockActiveTab(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('未找到活动标签页。');
  if (tab.url) {
    let protocol = '';
    try {
      protocol = new URL(tab.url).protocol;
    } catch {
      /* 交给注入结果判断 */
    }
    if (protocol && !INJECTABLE_PROTOCOLS.includes(protocol)) {
      throw new Error('当前是浏览器内置页面(如 chrome:// 或新标签页),无法操作。请切换到普通网页后再试。');
    }
  }
  return tab.id;
}

/** 一次工具执行的结果(给 agent 循环) */
export interface ToolExecution {
  /** 回传给模型的内容(JSON 或文本) */
  result: string;
  ok: boolean;
  /** 展示用摘要,如「姓名 ← 张三」 */
  summary: string;
}

/** 一条回复里填写操作的撤销定位 */
export interface UndoTarget {
  tabId: number;
  frameIds: number[];
  /** 填写轮次标识;缺省(旧版本存下的记录)时撤销不校验轮次 */
  runId?: string;
}

/**
 * 撤销一轮填表:让页面把记录的原值写回控件。
 * 页面已刷新/关闭时抛错,由调用方给出提示。
 */
export async function undoFormFill(target: UndoTarget): Promise<number> {
  const results = await chrome.scripting.executeScript({
    target: { tabId: target.tabId, frameIds: target.frameIds },
    func: undoFormActions,
    args: [target.runId ?? null],
  });
  return results.reduce(
    (n, r) => n + ((r.result as { restored: number } | null)?.restored ?? 0),
    0
  );
}

/** ToolRuntime 的可选依赖 */
export interface ToolRuntimeOptions {
  /**
   * 先看后填的确认回调:渲染计划给用户,resolve true=确认 / false=取消。
   * 不提供时视为用户关闭了确认开关,计划自动通过。
   */
  confirmPlan?: (items: FillPlanItem[], note: string) => Promise<boolean>;
}

/**
 * 工具执行器:首次执行时锁定活动标签页(避免用户中途切换标签页导致填错页面),
 * 缓存最近一次快照的 ref→label 映射,用于生成人类可读的操作摘要。
 * 快照通过 allFrames 覆盖 iframe:子 frame 的字段编号会映射为全局唯一 ref,
 * 执行操作时再换算回目标 frame 的本地编号。
 * 先看后填:fill/select_option/set_checked 必须在 propose_fill_plan 获用户确认后才放行。
 * execute 不抛错:所有失败都转成结果回传给模型,由模型向用户解释。
 */
export class ToolRuntime {
  private tabId: number | null = null;
  private labelByRef = new Map<number, string>();
  /** 全局 ref → 所在 frame 与该 frame 内的本地 ref */
  private frameByRef = new Map<number, { frameId: number; localRef: number }>();
  /** `${frameId}:${localRef}` → 全局 ref,保证多次快照间编号稳定 */
  private globalRefBySub = new Map<string, number>();
  private nextSubRef = SUBFRAME_REF_BASE + 1;
  /** 发生过成功填写/选择/勾选的 frame(撤销用) */
  private mutatedFrames = new Set<number>();
  /** 撤销记录的轮次标识:页面据此区分本轮填写与上一轮的残留记录 */
  private runId = 'run_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  /** 当前是否允许执行填写(无确认回调时恒为 true) */
  private planApproved: boolean;

  constructor(private opts: ToolRuntimeOptions = {}) {
    this.planApproved = !opts.confirmPlan;
  }

  private async ensureTab(): Promise<number> {
    if (this.tabId === null) this.tabId = await lockActiveTab();
    return this.tabId;
  }

  /** 本轮若有可撤销的填写,返回撤销定位;否则 null */
  undoTarget(): UndoTarget | null {
    if (this.tabId === null || !this.mutatedFrames.size) return null;
    return { tabId: this.tabId, frameIds: [...this.mutatedFrames], runId: this.runId };
  }

  private toGlobalRef(frameId: number, localRef: number): number {
    if (frameId === 0) {
      this.frameByRef.set(localRef, { frameId: 0, localRef });
      return localRef;
    }
    const key = `${frameId}:${localRef}`;
    let ref = this.globalRefBySub.get(key);
    if (ref === undefined) {
      ref = this.nextSubRef++;
      this.globalRefBySub.set(key, ref);
    }
    this.frameByRef.set(ref, { frameId, localRef });
    return ref;
  }

  async execute(call: ApiToolCall): Promise<ToolExecution> {
    let args: Record<string, unknown>;
    try {
      args = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
    } catch {
      return {
        result: '参数不是合法 JSON,请重新调用',
        ok: false,
        summary: `${call.function.name}:参数解析失败`,
      };
    }

    try {
      switch (call.function.name) {
        case 'read_form':
          return await this.readForm();
        case 'fill':
          return await this.runAction(
            { type: 'fill', ref: Number(args.ref), value: String(args.value ?? '') },
            (label) => `${label} ← ${String(args.value ?? '').slice(0, 40)}`
          );
        case 'select_option':
          return await this.runAction(
            { type: 'select_option', ref: Number(args.ref), option: String(args.option ?? '') },
            (label) => `${label} ← ${String(args.option ?? '')}`
          );
        case 'set_checked':
          return await this.runAction(
            { type: 'set_checked', ref: Number(args.ref), checked: Boolean(args.checked) },
            (label) => `${args.checked ? '勾选' : '取消勾选'} ${label}`
          );
        case 'click':
          return await this.runAction(
            { type: 'click', ref: Number(args.ref) },
            (label) => `点击 ${label}`
          );
        case 'update_profile':
          return await this.updateProfile(args.fields);
        case 'propose_fill_plan':
          return await this.proposePlan(args.items, String(args.note ?? ''));
        default:
          return {
            result: `未知工具:${call.function.name}`,
            ok: false,
            summary: `未知工具 ${call.function.name}`,
          };
      }
    } catch (err) {
      // ensureTab / executeScript 的失败统一转为结果回传(权限失效、受保护页面、标签页关闭等)
      const msg = (err as Error).message || '未知错误';
      const hint =
        msg.includes('内置页面') || msg.includes('活动标签页')
          ? msg
          : '无法在页面执行脚本:' + msg + '。可能是页面未授权(请点击工具栏问渠图标重新授权)或页面已关闭。';
      return { result: hint, ok: false, summary: `${call.function.name}:执行失败` };
    }
  }

  private async readForm(): Promise<ToolExecution> {
    const tabId = await this.ensureTab();
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: snapshotFormsInPage,
      args: [MAX_FIELDS],
    });
    // 顶层 frame 在前,其余按 frameId 排序,保证多次快照的合并顺序稳定
    const frames = results
      .filter((r) => r.result)
      .sort((a, b) => a.frameId - b.frameId);
    if (!frames.length) {
      return { result: '快照失败:页面未返回数据', ok: false, summary: '读取表单失败' };
    }

    this.labelByRef.clear();
    const merged: FormSnapshot = { url: '', title: '', fields: [] };
    const popupOptions: { ref: number; text: string }[] = [];
    let truncated = 0;
    let framesWithFields = 0;

    for (const fr of frames) {
      const snap = fr.result as FormSnapshot;
      if (fr.frameId === 0 || !merged.url) {
        merged.url = snap.url;
        merged.title = snap.title;
      }
      if (snap.fields.length) framesWithFields++;
      for (const f of snap.fields) {
        const ref = this.toGlobalRef(fr.frameId, f.ref);
        merged.fields.push({ ...f, ref });
        this.labelByRef.set(ref, f.label || `#${ref}`);
      }
      for (const o of snap.popupOptions ?? []) {
        const ref = this.toGlobalRef(fr.frameId, o.ref);
        popupOptions.push({ ref, text: o.text });
        this.labelByRef.set(ref, `选项「${o.text}」`);
      }
      truncated += snap.truncated ?? 0;
    }
    if (popupOptions.length) merged.popupOptions = popupOptions;
    if (truncated) merged.truncated = truncated;

    return {
      result: JSON.stringify(merged),
      ok: true,
      summary:
        `读取表单:${merged.fields.length} 个字段` +
        (framesWithFields > 1 ? `(跨 ${framesWithFields} 个框架)` : '') +
        (popupOptions.length ? `,${popupOptions.length} 个弹层选项` : '') +
        (truncated ? `(另有 ${truncated} 个超出上限未收集)` : ''),
    };
  }

  private async runAction(
    action: FormAction,
    makeSummary: (label: string) => string
  ): Promise<ToolExecution> {
    if (!Number.isFinite(action.ref)) {
      return { result: 'ref 参数缺失或不是数字', ok: false, summary: '参数错误' };
    }
    // 先看后填闸门:click 用于展开弹层/翻步,放行;三类真正写值的操作必须先经用户确认
    if (action.type !== 'click' && !this.planApproved) {
      return {
        result:
          '操作被拒绝:尚未获得用户确认。请先调用 propose_fill_plan 提交完整填写计划,待用户确认后再执行。',
        ok: false,
        summary: `${makeSummary(this.labelByRef.get(action.ref) ?? `#${action.ref}`)}(未经确认,已拦截)`,
      };
    }
    const tabId = await this.ensureTab();
    const loc = this.frameByRef.get(action.ref) ?? { frameId: 0, localRef: action.ref };
    const [res] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [loc.frameId] },
      func: performFormAction,
      args: [{ ...action, ref: loc.localRef }, this.runId],
    });
    const outcome = (res?.result as ActionResult | undefined) ?? {
      ok: false,
      message: '页面未返回执行结果',
    };
    if (outcome.ok && action.type !== 'click') this.mutatedFrames.add(loc.frameId);
    const label = this.labelByRef.get(action.ref) ?? `#${action.ref}`;
    return {
      result: outcome.message,
      ok: outcome.ok,
      summary: outcome.ok ? makeSummary(label) : `${makeSummary(label)}(失败:${outcome.message.slice(0, 60)})`,
    };
  }

  private async proposePlan(rawItems: unknown, note: string): Promise<ToolExecution> {
    const items: FillPlanItem[] = Array.isArray(rawItems)
      ? (rawItems as Record<string, unknown>[])
          .map((it) => {
            const ref = Number(it?.ref);
            return {
              ref,
              // 展示名以快照里推断的 label 为准,模型给的作兜底
              label: this.labelByRef.get(ref) || String(it?.label ?? '').trim() || `#${ref}`,
              action: String(it?.action ?? 'fill').trim(),
              value: String(it?.value ?? '').trim(),
            };
          })
          .filter((it) => Number.isFinite(it.ref) && it.value)
      : [];
    if (!items.length) {
      return {
        result: 'items 参数为空或格式不对,应为 [{ref, label, action, value}] 数组',
        ok: false,
        summary: '填写计划:参数错误',
      };
    }

    if (!this.opts.confirmPlan) {
      this.planApproved = true;
      return {
        result: '用户已关闭「先看后填」确认,计划自动通过,请直接按计划执行填写。',
        ok: true,
        summary: `填写计划:${items.length} 项(自动通过)`,
      };
    }

    // 新计划提交后,旧的确认作废,等待用户重新决定
    this.planApproved = false;
    const approved = await this.opts.confirmPlan(items, note);
    this.planApproved = approved;
    return approved
      ? {
          result: '用户已确认计划,请立即按计划一次性执行所有填写,完成后汇报结果。',
          ok: true,
          summary: `填写计划已确认(${items.length} 项)`,
        }
      : {
          result:
            '用户取消了本次填写计划,禁止执行任何填写操作。请询问用户希望如何调整(如修改某些值、跳过某些字段)。',
          ok: false,
          summary: '填写计划被用户取消',
        };
  }

  private async updateProfile(raw: unknown): Promise<ToolExecution> {
    const items = Array.isArray(raw)
      ? (raw as { label?: unknown; value?: unknown }[])
          .map((f) => ({
            label: String(f?.label ?? '').trim(),
            value: String(f?.value ?? '').trim(),
          }))
          .filter((f) => f.label && f.value)
      : [];
    if (!items.length) {
      return {
        result: 'fields 参数为空或格式不对,应为 [{label, value}] 数组',
        ok: false,
        summary: '保存档案:参数错误',
      };
    }

    const profile = useProfileStore();
    let added = 0;
    let updated = 0;
    for (const item of items) {
      const existing = profile.fields.find((f) => f.label.trim() === item.label);
      if (existing) {
        existing.value = item.value;
        updated++;
      } else {
        profile.fields.push({ label: item.label, value: item.value });
        added++;
      }
    }
    await profile.save();

    const names = items.map((f) => f.label).join('、');
    return {
      result: `已保存到本地档案(新增 ${added} 项、更新 ${updated} 项):${names}。用户可在「个人档案」页查看和修改。`,
      ok: true,
      summary: `档案 ← ${names}`.slice(0, 60),
    };
  }
}
