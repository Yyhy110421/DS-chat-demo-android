import { streamMessage } from '../api/client.js'
import type { CreateMessageRequest } from '../api/types.js'
import { getContextRounds, getReplyText } from './reply.js'
import type { Message } from './types.js'

/** 上下文上限：按 100 万 token 估算，到达就自动压缩（用户指定） */
export const CONTEXT_LIMIT = 1_000_000
/** 自动压缩后保留的最近轮次上限：十条对话 */
export const KEEP_ROUNDS = 10
/** 自动压缩后保留的最近轮次 token 上限：十万 */
export const KEEP_TOKENS = 100_000
/** 兼容旧引用：自动压缩阈值 */
export const COMPRESS_THRESHOLD = CONTEXT_LIMIT
/**
 * 单次摘要请求的输入预算（估算 token）。接口对单条 user 消息有 32768 token 的硬上限，
 * 超了直接回 "user input too long"，所以留足余量分段摘要、逐段合并。
 */
export const SUMMARY_CHUNK_TOKENS = 20_000
/** 每段摘要文本的字符上限，防止估算偏低时又撞上单条消息上限 */
const SUMMARY_CHUNK_CHARS = 20_000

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

type Rounds = ReturnType<typeof getContextRounds>

/** 超长文本截断，避免单轮就撑爆一次请求 */
const clip = (text: string, maxChars: number): string =>
  text.length <= maxChars ? text : `${text.slice(0, maxChars)}\n…（内容过长，此处已截断）`

const roundText = (rounds: Rounds, maxChars = Number.POSITIVE_INFINITY): string =>
  clip(
    rounds.map(([user, reply]) => `用户：${user.content}\n助手：${getReplyText(reply)}`).join('\n\n'),
    maxChars
  )

const roundCost = ([user, reply]: Rounds[number]): number =>
  estimateTokens(user.content + getReplyText(reply))

export const roundsTokens = (rounds: Rounds): number =>
  rounds.reduce((sum, round) => sum + roundCost(round), 0)

/** 会话当前上下文的估算 token 数（只算可用的问答轮次） */
export const contextTokens = (history: Message[]): number =>
  roundsTokens(getContextRounds(history))

/** 按「最近 KEEP_ROUNDS 轮 / KEEP_TOKENS token 以内」保留时，需要被摘要覆盖的轮次数 */
export const coveredCount = (rounds: Rounds): number => {
  let kept = 0
  let tokens = 0
  for (let index = rounds.length - 1; index >= 0; index -= 1) {
    const cost = roundCost(rounds[index])
    if (kept >= KEEP_ROUNDS || tokens + cost > KEEP_TOKENS) break
    kept += 1
    tokens += cost
  }
  return rounds.length - kept
}

/** 把待摘要轮次按 SUMMARY_CHUNK_TOKENS 切成多段，单轮超预算时自己单独成段 */
export const chunkRounds = (rounds: Rounds, budget = SUMMARY_CHUNK_TOKENS): Rounds[] => {
  const chunks: Rounds[] = []
  let current: Rounds = []
  let tokens = 0
  for (const round of rounds) {
    const cost = roundCost(round)
    if (cost > budget) {
      if (current.length > 0) {
        chunks.push(current)
        current = []
        tokens = 0
      }
      chunks.push([round])
      continue
    }
    if (current.length > 0 && tokens + cost > budget) {
      chunks.push(current)
      current = []
      tokens = 0
    }
    current.push(round)
    tokens += cost
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

const requestSummary = async (
  apiKey: string,
  previous: string,
  rounds: Rounds,
  signal: AbortSignal
): Promise<string> => {
  const transcript = roundText(rounds, SUMMARY_CHUNK_CHARS)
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

/** 压缩成败：成功带结果，失败带真实错误原文，面板据此展示 */
export type CompressResult =
  | { ok: true; result: Compressed }
  | { ok: false; error: string }

const errorText = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error)
  return text.trim().slice(0, 500) || '摘要请求失败'
}

/** 摘要一段；失败时（多半是这一段还是太长）对半拆开重试，最多拆 4 层 */
const summarizeChunk = async (
  apiKey: string,
  previous: string,
  rounds: Rounds,
  signal: AbortSignal,
  depth = 0
): Promise<string> => {
  try {
    const part = await requestSummary(apiKey, previous, rounds, signal)
    if (!part) throw new Error('模型没有返回摘要内容')
    return part
  } catch (error) {
    if (signal.aborted) throw error
    if (depth >= 4 || rounds.length <= 1) throw error
    const mid = Math.ceil(rounds.length / 2)
    const left = await summarizeChunk(apiKey, previous, rounds.slice(0, mid), signal, depth + 1)
    return summarizeChunk(apiKey, left, rounds.slice(mid), signal, depth + 1)
  }
}

/** 摘要进度：(已完成段数, 总段数) */
export type CompressProgress = (done: number, total: number) => void

/**
 * 把前 covered 轮交给模型摘要（已有摘要做增量合并），结果带失败原因。
 * 待摘要内容按 SUMMARY_CHUNK_TOKENS 分段逐段合并，单段失败自动对半拆开重试。
 */
export const compressUpToResult = async (
  history: Message[],
  apiKey: string,
  signal: AbortSignal,
  covered: number,
  previous?: Compressed,
  onProgress?: CompressProgress
): Promise<CompressResult> => {
  const rounds = getContextRounds(history)
  if (covered <= 0 || covered > rounds.length) {
    return { ok: false, error: '没有可压缩的内容' }
  }
  if (previous && previous.covered >= covered) {
    return { ok: false, error: `第 ${covered} 轮之前已经压缩过了` }
  }
  const fresh = previous ? rounds.slice(previous.covered, covered) : rounds.slice(0, covered)
  if (fresh.length === 0) return { ok: false, error: '没有可压缩的内容' }
  if (!apiKey) return { ok: false, error: '还没有填 API Key，无法生成摘要' }
  try {
    let summary = previous?.summary ?? ''
    const chunks = chunkRounds(fresh)
    onProgress?.(0, chunks.length)
    for (let index = 0; index < chunks.length; index += 1) {
      summary = await summarizeChunk(apiKey, summary, chunks[index], signal)
      onProgress?.(index + 1, chunks.length)
    }
    return { ok: true, result: { summary, covered } }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

/**
 * 把前 covered 轮交给模型摘要（已有摘要做增量合并）。
 * 失败时返回上一次的结果，不阻断对话；需要错误原文请用 compressUpToResult。
 */
export const compressUpTo = async (
  history: Message[],
  apiKey: string,
  signal: AbortSignal,
  covered: number,
  previous?: Compressed
): Promise<Compressed | undefined> => {
  const result = await compressUpToResult(history, apiKey, signal, covered, previous)
  return result.ok ? result.result : previous
}

/**
 * 自动压缩：估算 token 到 100 万才触发，压缩时保留最近十条对话 / 十万 token 以内。
 * 未到阈值或摘要失败时返回上一次的结果（为空则不压缩，按原文发送）。
 */
export const compressContext = async (
  history: Message[],
  apiKey: string,
  signal: AbortSignal,
  previous?: Compressed
): Promise<Compressed | undefined> => {
  const rounds = getContextRounds(history)
  const covered = coveredCount(rounds)
  if (covered <= 0) return previous
  if (previous && previous.covered >= covered) return previous
  if (roundsTokens(rounds) < CONTEXT_LIMIT) return previous
  return compressUpTo(history, apiKey, signal, covered, previous)
}
