// agent/formScripts.ts — 注入到目标页面执行的脚本(通过 chrome.scripting.executeScript)
//
// ⚠️ 这里的每个函数都会被序列化后在页面上下文中运行,
//    必须完全自包含:不能引用本文件的其他函数、导入的变量或闭包。
//    类型引用(import type)编译后会被擦除,不影响自包含性。

import type { FormSnapshot, FormField, ActionResult } from '@/types';

/** performFormAction 的入参 */
export interface FormAction {
  type: 'fill' | 'select_option' | 'set_checked' | 'click';
  ref: number;
  value?: string;
  option?: string;
  checked?: boolean;
}

/**
 * 【注入函数】扫描页面上可见的表单控件,生成结构化快照。
 * - 给每个控件打稳定编号 data-wq-ref(全页计数器挂在 window 上,两次快照间编号不变)
 * - 同时收集当前可见的弹层选项(自定义下拉展开后的 [role=option] 等),供 click 选择
 */
export function snapshotFormsInPage(maxFields: number): FormSnapshot {
  const w = window as unknown as { __wqRefCounter?: number };
  if (!w.__wqRefCounter) w.__wqRefCounter = 0;

  const assignRef = (el: Element): number => {
    const existing = el.getAttribute('data-wq-ref');
    if (existing) return Number(existing);
    const ref = ++w.__wqRefCounter!;
    el.setAttribute('data-wq-ref', String(ref));
    return ref;
  };

  const isVisible = (el: HTMLElement): boolean => {
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };

  const clean = (s: string | null | undefined): string =>
    (s ?? '').replace(/\s+/g, ' ').trim();

  /** 为控件找一个人类可读的名称 */
  const findLabel = (el: HTMLElement): string => {
    // 1) label[for] 精确关联
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        const t = clean(lab?.textContent);
        if (t) return t.slice(0, 60);
      } catch {
        /* 非法 id 忽略 */
      }
    }
    // 2) 包裹式 label(去掉内部控件自身的文本)
    const wrap = el.closest('label');
    if (wrap) {
      const copy = wrap.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('input,select,textarea').forEach((n) => n.remove());
      const t = clean(copy.textContent);
      if (t) return t.slice(0, 60);
    }
    // 3) aria-label / aria-labelledby
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria.slice(0, 60);
    const lby = el.getAttribute('aria-labelledby');
    if (lby) {
      const t = clean(
        lby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
      );
      if (t) return t.slice(0, 60);
    }
    // 4) placeholder
    const ph = clean(el.getAttribute('placeholder'));
    if (ph) return ph.slice(0, 60);
    // 5) 表格布局:所在单元格的前一格文本(常见于老式后台/政务表单)
    const td = el.closest('td');
    const prevCell = td?.previousElementSibling;
    if (prevCell) {
      const t = clean(prevCell.textContent);
      if (t && t.length <= 40) return t;
    }
    // 6) 逐层向上找前面的兄弟节点文本(div.label + div.control 的常见结构)
    let node: HTMLElement | null = el;
    for (let depth = 0; depth < 3 && node; depth++) {
      let sib = node.previousElementSibling as HTMLElement | null;
      for (let hop = 0; sib && hop < 2; hop++) {
        if (!sib.querySelector('input,select,textarea,button')) {
          const t = clean(sib.textContent);
          if (t && t.length <= 40) return t;
        }
        sib = sib.previousElementSibling as HTMLElement | null;
      }
      node = node.parentElement;
    }
    // 7) name 属性兜底
    return clean(el.getAttribute('name')).slice(0, 60);
  };

  const SKIP_TYPES = ['hidden', 'submit', 'button', 'reset', 'image', 'file'];
  const fields: FormField[] = [];
  let truncated = 0;

  const candidates = document.querySelectorAll<HTMLElement>(
    'input, select, textarea, [contenteditable="true"]'
  );
  for (const el of candidates) {
    const tag = el.tagName.toLowerCase();
    let type = tag;
    if (tag === 'input') {
      type = (el as HTMLInputElement).type || 'text';
      if (SKIP_TYPES.includes(type)) continue;
    }
    if (el.hasAttribute('contenteditable')) type = 'contenteditable';
    if ((el as HTMLInputElement).disabled) continue;
    if (!isVisible(el)) continue;
    if (fields.length >= maxFields) {
      truncated++;
      continue;
    }

    const field: FormField = {
      ref: assignRef(el),
      type,
      label: findLabel(el),
      value: '',
    };

    if (tag === 'select') {
      const sel = el as HTMLSelectElement;
      field.value = clean(sel.selectedOptions[0]?.text).slice(0, 60);
      field.options = [...sel.options]
        .map((o) => clean(o.text))
        .filter(Boolean)
        .slice(0, 50);
    } else if (type === 'checkbox' || type === 'radio') {
      const inp = el as HTMLInputElement;
      field.value = inp.checked ? 'checked' : 'unchecked';
      if (inp.name) field.group = inp.name;
    } else if (type === 'contenteditable') {
      field.value = clean(el.innerText).slice(0, 100);
    } else {
      field.value = clean((el as HTMLInputElement).value).slice(0, 100);
      // readonly 的 input 多为自定义下拉的壳(如 Element Plus),提示模型需 click 展开
      if ((el as HTMLInputElement).readOnly) field.type = type + '(readonly,可能是自定义下拉,需 click 展开)';
    }
    if ((el as HTMLInputElement).required) field.required = true;
    const ph = clean(el.getAttribute('placeholder'));
    if (ph) field.placeholder = ph.slice(0, 60);
    fields.push(field);
  }

  // 当前可见的弹层选项(自定义下拉/级联展开后出现在 body 下)
  const popupOptions: { ref: number; text: string }[] = [];
  const optionEls = document.querySelectorAll<HTMLElement>(
    '[role="option"], .el-select-dropdown__item, .ant-select-item-option, .ivu-select-item, li[data-value]'
  );
  for (const el of optionEls) {
    if (popupOptions.length >= 60) break;
    if (!isVisible(el)) continue;
    const text = clean(el.textContent).slice(0, 60);
    if (!text) continue;
    popupOptions.push({ ref: assignRef(el), text });
  }

  const snapshot: FormSnapshot = {
    url: location.href,
    title: document.title,
    fields,
  };
  if (popupOptions.length) snapshot.popupOptions = popupOptions;
  if (truncated) snapshot.truncated = truncated;
  return snapshot;
}

/**
 * 【注入函数】在页面上执行一次表单操作(填写/选择/勾选/点击)。
 * 目标元素通过 data-wq-ref 定位;操作前滚动到可视区并高亮,便于用户看到 AI 在做什么。
 * 首次改动每个控件前把原值记入 window.__wqUndo(按 runId 分轮),供 undoFormActions 恢复。
 */
export function performFormAction(action: FormAction, runId: string): ActionResult {
  const el = document.querySelector<HTMLElement>(`[data-wq-ref="${action.ref}"]`);
  if (!el) {
    return {
      ok: false,
      message: `未找到 ref=${action.ref} 的元素,页面可能已更新,请重新调用 read_form 获取最新快照`,
    };
  }

  // 撤销记录:同一轮(runId)内只记录每个控件第一次改动前的值,即真正的原值
  const w = window as unknown as {
    __wqUndo?: Record<string, { kind: 'value' | 'checked' | 'text'; v: string | boolean }>;
    __wqUndoRun?: string;
  };
  if (w.__wqUndoRun !== runId) {
    w.__wqUndoRun = runId;
    w.__wqUndo = {};
  }
  const undoStore = (w.__wqUndo ??= {});
  const remember = (
    ref: number | string,
    kind: 'value' | 'checked' | 'text',
    v: string | boolean
  ) => {
    if (!(String(ref) in undoStore)) undoStore[String(ref)] = { kind, v };
  };

  const highlight = (target: HTMLElement) => {
    try {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch {
      /* 部分元素不支持,忽略 */
    }
    const prevOutline = target.style.outline;
    const prevOffset = target.style.outlineOffset;
    target.style.outline = '2px solid #d97757';
    target.style.outlineOffset = '1px';
    setTimeout(() => {
      target.style.outline = prevOutline;
      target.style.outlineOffset = prevOffset;
    }, 1200);
  };

  const fireInputEvents = (target: HTMLElement) => {
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  };

  highlight(el);

  switch (action.type) {
    case 'fill': {
      const value = action.value ?? '';
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.readOnly) {
          return {
            ok: false,
            message: '该输入框是只读的(可能是自定义下拉/日期组件的壳),请改用 click 展开后从弹层选项中选择',
          };
        }
        remember(action.ref, 'value', el.value);
        // React/Vue 受控组件必须走原生 setter + input 事件,直接赋值框架感知不到
        const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        el.focus();
        if (setter) setter.call(el, value);
        else el.value = value;
        fireInputEvents(el);
        el.blur();
        return { ok: true, message: `已填写:${value.slice(0, 50)}` };
      }
      if (el.isContentEditable) {
        remember(action.ref, 'text', el.innerText);
        el.focus();
        el.innerText = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        el.blur();
        return { ok: true, message: `已填写(富文本):${value.slice(0, 50)}` };
      }
      return { ok: false, message: '该元素不是可填写的输入框' };
    }

    case 'select_option': {
      const wanted = (action.option ?? action.value ?? '').trim();
      if (!(el instanceof HTMLSelectElement)) {
        return {
          ok: false,
          message: '该元素不是原生下拉框。若是自定义下拉,请先 click 该控件展开,再 read_form 查看 popupOptions,然后 click 目标选项',
        };
      }
      const options = [...el.options];
      const target =
        options.find((o) => o.text.trim() === wanted || o.value === wanted) ??
        options.find((o) => o.text.trim().includes(wanted));
      if (!target) {
        const list = options.map((o) => o.text.trim()).filter(Boolean).slice(0, 30).join(' / ');
        return { ok: false, message: `未找到选项「${wanted}」。可选项:${list}` };
      }
      remember(action.ref, 'value', el.value);
      el.value = target.value;
      fireInputEvents(el);
      return { ok: true, message: `已选择:${target.text.trim()}` };
    }

    case 'set_checked': {
      const wantChecked = action.checked ?? true;
      if (!(el instanceof HTMLInputElement) || (el.type !== 'checkbox' && el.type !== 'radio')) {
        return { ok: false, message: '该元素不是勾选框或单选按钮' };
      }
      // radio 选中会让同组原选项自动取消,把原选项的状态也记下来才能完整还原
      if (el.type === 'radio' && el.name) {
        try {
          const prev = document.querySelector<HTMLInputElement>(
            `input[type="radio"][name="${CSS.escape(el.name)}"]:checked`
          );
          const prevRef = prev?.getAttribute('data-wq-ref');
          if (prev && prevRef && prev !== el) remember(prevRef, 'checked', true);
        } catch {
          /* 非法 name 忽略 */
        }
      }
      remember(action.ref, 'checked', el.checked);
      if (el.checked !== wantChecked) {
        el.click(); // click 走完整的框架事件链,最接近真实交互
        if (el.checked !== wantChecked) {
          // 兜底:极少数被脚本拦截的场景直接改状态
          el.checked = wantChecked;
          fireInputEvents(el);
        }
      }
      return { ok: true, message: wantChecked ? '已勾选' : '已取消勾选' };
    }

    case 'click': {
      // 提交保护:自动化只负责填写,最终提交必须由用户手动完成。
      // 「下一步/继续」类分步向导按钮放行(即使是 type=submit),否则多步表单走不下去
      const text = ((el.textContent ?? '') + ((el as HTMLInputElement).value ?? '')).slice(0, 30);
      const inputType = (el as HTMLInputElement).type;
      const sensitive = /提交|保存|发布|注册|登录|付款|支付|购买|下单|确认订单|send|submit/i.test(text);
      const stepNav = /下一步|上一步|继续|next|previous|back/i.test(text);
      if (sensitive || (inputType === 'submit' && !stepNav)) {
        return {
          ok: false,
          message: '该按钮疑似提交/敏感操作,已拒绝自动点击。请告知用户检查填写结果后手动点击。',
        };
      }
      el.click();
      return { ok: true, message: `已点击:${text || 'ref=' + action.ref}` };
    }

    default:
      return { ok: false, message: '未知操作类型' };
  }
}

/**
 * 【注入函数】撤销本页的一轮填表:把 window.__wqUndo 里记录的原值写回控件。
 * 页面只保留最近一轮的记录:runId 与之不符(该轮记录已被更新的一轮覆盖)时不做任何恢复;
 * runId 为 null 时不校验轮次。
 * 与填写同样走原生 setter + input/change 事件,保证框架感知;恢复后清空记录。
 */
export function undoFormActions(runId: string | null): { restored: number; missed: number } {
  const w = window as unknown as {
    __wqUndo?: Record<string, { kind: 'value' | 'checked' | 'text'; v: string | boolean }>;
    __wqUndoRun?: string;
  };
  if (runId && w.__wqUndoRun !== runId) return { restored: 0, missed: 0 };
  const store = w.__wqUndo ?? {};
  let restored = 0;
  let missed = 0;

  const fire = (t: HTMLElement) => {
    t.dispatchEvent(new Event('input', { bubbles: true }));
    t.dispatchEvent(new Event('change', { bubbles: true }));
  };

  for (const ref of Object.keys(store)) {
    const el = document.querySelector<HTMLElement>(`[data-wq-ref="${ref}"]`);
    const rec = store[ref];
    if (!el) {
      missed++;
      continue;
    }
    try {
      if (rec.kind === 'checked') {
        const inp = el as HTMLInputElement;
        if (inp.checked !== rec.v) {
          inp.checked = rec.v as boolean;
          fire(inp);
        }
      } else if (rec.kind === 'text') {
        el.innerText = String(rec.v);
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      } else {
        const proto =
          el instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : el instanceof HTMLSelectElement
              ? HTMLSelectElement.prototype
              : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const input = el as HTMLInputElement;
        if (setter) setter.call(input, String(rec.v));
        else input.value = String(rec.v);
        fire(input);
      }
      restored++;
    } catch {
      missed++;
    }
  }

  w.__wqUndo = {};
  return { restored, missed };
}
