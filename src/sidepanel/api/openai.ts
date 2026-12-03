// api/openai.ts — OpenAI 兼容接口封装(流式对话 / tool calling / 模型列表)

/** 发给接口的一次工具调用(assistant 消息携带) */
export interface ApiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** 对话协议消息(含 tool calling 的完整形态) */
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ApiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/** 注册给模型的工具定义(OpenAI function 格式) */
export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface StreamChatOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  /** 可选:注册工具,模型可返回 tool_calls */
  tools?: ToolDef[];
}

/** 流式事件:增量文本,或流结束时聚合好的一批工具调用 */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_calls'; calls: ApiToolCall[] };

/** SSE 数据行的结构(只取用到的字段) */
interface ChatChunk {
  /** 流中途出错时,接口以携带 error 的数据帧报告(此时 HTTP 状态仍是 200) */
  error?: string | { message?: string };
  choices?: {
    delta?: {
      content?: string;
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
}

/**
 * 流式对话:文本增量逐段 yield;
 * 模型发起工具调用时,增量参数按 index 累积,流结束后一次性 yield tool_calls 事件。
 */
export async function* streamChat({
  baseUrl,
  apiKey,
  model,
  messages,
  signal,
  tools,
}: StreamChatOptions): AsyncGenerator<StreamEvent, void, unknown> {
  const body: Record<string, unknown> = { model, messages, stream: true };
  if (tools?.length) body.tools = tools;

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`接口返回 ${resp.status}:${errText.slice(0, 300)}`);
  }
  if (!resp.body) {
    throw new Error('接口响应没有内容流。');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // 按 index 累积的工具调用(id/name 首帧给出,arguments 逐帧追加)
  const pending = new Map<number, ApiToolCall>();

  /** 把累积完成的工具调用整理成事件(过滤无名的残缺帧) */
  function flushToolCalls(): ApiToolCall[] {
    return [...pending.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c)
      .filter((c) => c.function.name);
  }

  /** 消费一帧 delta:累积工具调用,返回其中的文本增量 */
  function handleChunk(chunk: ChatChunk): string | undefined {
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return undefined;
    for (const tc of delta.tool_calls ?? []) {
      const idx = tc.index ?? 0;
      let call = pending.get(idx);
      if (!call) {
        call = { id: '', type: 'function', function: { name: '', arguments: '' } };
        pending.set(idx, call);
      }
      if (tc.id) call.id = tc.id;
      if (tc.function?.name) call.function.name += tc.function.name;
      if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
    }
    return delta.content;
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? ''; // 末行可能不完整,留到下一轮
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') {
        const calls = flushToolCalls();
        if (calls.length) yield { type: 'tool_calls', calls };
        return;
      }
      let chunk: ChatChunk | null;
      try {
        chunk = JSON.parse(data) as ChatChunk | null;
      } catch {
        continue; // 忽略无法解析的行
      }
      if (!chunk) continue;
      if (chunk.error) {
        const detail =
          typeof chunk.error === 'string'
            ? chunk.error
            : chunk.error.message || JSON.stringify(chunk.error);
        throw new Error(`接口返回错误:${detail.slice(0, 300)}`);
      }
      const text = handleChunk(chunk);
      if (text) yield { type: 'text', text };
    }
  }

  // 部分实现不发 [DONE] 直接断流,收尾时同样聚合工具调用
  const calls = flushToolCalls();
  if (calls.length) yield { type: 'tool_calls', calls };
}

/**
 * 拉取模型列表(GET {baseUrl}/models)
 * 失败时返回空数组,由调用方降级为设置里手填的默认模型
 */
export async function fetchModels({
  baseUrl,
  apiKey,
}: {
  baseUrl: string;
  apiKey: string;
}): Promise<string[]> {
  if (!apiKey) return [];
  try {
    const resp = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as { data?: { id?: string }[] };
    return (json.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id))
      .sort();
  } catch {
    return [];
  }
}
