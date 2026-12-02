import { streamMessage } from '../api/client.js'
import type { CreateMessageRequest } from '../api/types.js'
import { getContextRounds, getReplyText } from './reply.js'
import type { Message } from './types.js'

/** 估算 token 达到这个数就把更早的轮次换成摘要；阈值刻意压低，方便验证 */
export const COMPRESS_THRESHOLD = 8000
/** 压缩时保留最近几轮原文，避免刚说过的话被摘要吃掉 */
export const KEEP_ROUNDS = 4

const SUMMARY_SYSTEM = [
  '你负责压缩对话上下文：把给定的对话整理成一份可以继续对话的摘要。',
  '要求：',
  '1. 保留用户的目标、已完成的事、做出的决定与理由、约定的约束、未解决的问题；',
  '2. 保留关键事实、数字、文件路径与代码名；',
  '3. 丢掉寒暄与重复内容，不要评价，不要编造；',
  '4. 用中文无序列表输出，不超过 800 字。',
].join('\n')

/** 粗估 token：CJK 等宽字符按 1 token，其余按 4 字符 1 token */
export const estimateTokens = (text: string): number => {
  let wide = 0
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) >= 0x2e80) wide += 1
  }
  return Math.ceil(wide + (text.length - wide) / 4)
}

const roundText = (rounds: ReturnType<typeof getContextRounds>): string =>
  rounds
    .map(([user, reply]) => `用户：${user.content}\n助手：${getReplyText(reply)}`)
    .join('\n\n')

type CompressState = {
  /** 已被摘要覆盖的轮次数 */
  rounds: number
  summary: string
}

/** 每个会话一条增量摘要，避免每轮都把全文重新摘一遍 */
const states = new Map<string, CompressState>()

const requestSummary = async (
  apiKey: string,
  previous: string,
  rounds: ReturnType<typeof getContextRounds>,
  signal: AbortSignal
): Promise<string> => {
  const transcript = roundText(rounds)
  const content = previous
    ? `已有的摘要：\n${previous}\n\n以下是需要并入摘要的新对话：\n\n${transcript}`
    : transcript
  const request: CreateMessageRequest = {
    model: 'deepseek-flash',
    system: SUMMARY_SYSTEM,
    messages: [{ role: 'user', content }],
    thinking: { type: 'disabled' },
    safety_check: { level: 'high' },
    tools: [],
  }
  let text = ''
  for await (const event of streamMessage(apiKey, request, signal)) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      text += event.delta.text
    } else if (event.type === 'content_block_start' && event.content_block.type === 'text') {
      text += event.content_block.text
    }
  }
  return text.trim()
}

/** 压缩结果：摘要文本 + 已被摘要替代的轮次数，调用方据此丢掉旧原文 */
export type Compressed = { summary: string; covered: number }

/**
 * 真压缩：历史轮次过多或估算 token 超阈值时，把 KEEP_ROUNDS 之前的轮次交给模型摘要，
 * 返回摘要与已覆盖轮次数；不需要压缩或摘要失败时返回 undefined（此时按原文发送，不阻断对话）。
 */
export const compressContext = async (
  history: Message[],
  apiKey: string,
  signal: AbortSignal
): Promise<Compressed | undefined> => {
  const rounds = getContextRounds(history)
  if (rounds.length <= KEEP_ROUNDS) return undefined

  const key = history[0]?.id ?? ''
  const state = states.get(key)
  const covered = rounds.length - KEEP_ROUNDS
  if (state && state.rounds >= covered) return { summary: state.summary, covered: state.rounds }

  const older = rounds.slice(0, covered)
  const totalTokens = older.reduce(
    (sum, [user, reply]) => sum + estimateTokens(user.content + getReplyText(reply)),
    0
  )
  if (state && totalTokens < COMPRESS_THRESHOLD) {
    return { summary: state.summary, covered: state.rounds }
  }
  if (totalTokens < COMPRESS_THRESHOLD) return undefined
  if (!apiKey) return undefined

  try {
    const fresh = state ? older.slice(state.rounds) : older
    const summary = await requestSummary(apiKey, state?.summary ?? '', fresh, signal)
    if (!summary) return state ? { summary: state.summary, covered: state.rounds } : undefined
    states.set(key, { rounds: covered, summary })
    return { summary, covered }
  } catch {
    // 摘要失败就按原文发送；下一轮会再试。
    return state ? { summary: state.summary, covered: state.rounds } : undefined
  }
}
