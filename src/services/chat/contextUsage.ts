import type { MessageUsage } from '../api/types.js'

/** 所有模型统一按 100 万 tokens 的上下文上限估算占用（用户指定）。 */
export const CONTEXT_LIMIT = 1_000_000

/** DeepSeek 价格（元 / 百万 tokens），按「空闲时段」折扣价估算（用户指定）。 */
export const CACHE_HIT_PRICE = 0.02
export const CACHE_MISS_PRICE = 1
export const OUTPUT_PRICE = 4

export type ContextLine = {
  /** 明细名称，如「输入」 */
  label: string
  /** 明细副标题，如「缓存命中」；没有则为 null */
  sub: string | null
  /** 单价（元 / 百万 tokens） */
  price: number
  /** 用量（tokens） */
  tokens: number
  /** 金额（元） */
  amount: number
}

export type ContextSnapshot = {
  /** 本轮请求实际发送的上下文 tokens（缓存命中 + 未命中） */
  prompt: number
  completion: number
  total: number
  cacheHit: number
  cacheMiss: number
  /** 预估消费（元） */
  cost: number
  /** 占 1M 上下文的比例，0-1 */
  ratio: number
  /** 逐项明细，顺序与 DeepSeek APP 一致：命中 / 未命中 / 输出 */
  lines: ContextLine[]
}

const amountOf = (tokens: number, price: number): number => (tokens * price) / 1_000_000

export const readContextSnapshot = (usage?: MessageUsage): ContextSnapshot | null => {
  if (!usage) {
    return null
  }
  const cacheHit = usage.cache_read_input_tokens ?? 0
  const cacheMiss = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  const completion = usage.output_tokens ?? 0
  const prompt = cacheHit + cacheMiss
  if (prompt === 0 && completion === 0) {
    return null
  }
  const lines: ContextLine[] = [
    {
      label: '输入',
      sub: '缓命中'.replace('缓命中', '缓存命中'),
      price: CACHE_HIT_PRICE,
      tokens: cacheHit,
      amount: amountOf(cacheHit, CACHE_HIT_PRICE),
    },
    {
      label: '输入',
      sub: '缓存未命中',
      price: CACHE_MISS_PRICE,
      tokens: cacheMiss,
      amount: amountOf(cacheMiss, CACHE_MISS_PRICE),
    },
    {
      label: '输出',
      sub: null,
      price: OUTPUT_PRICE,
      tokens: completion,
      amount: amountOf(completion, OUTPUT_PRICE),
    },
  ]
  const cost = lines.reduce((sum, line) => sum + line.amount, 0)
  return {
    prompt,
    completion,
    total: prompt + completion,
    cacheHit,
    cacheMiss,
    cost,
    ratio: Math.min(1, prompt / CONTEXT_LIMIT),
    lines,
  }
}

/** 金额去掉多余的 0，例如 0.00728700 → 0.007287。 */
export const formatAmount = (value: number): string => {
  if (!value) {
    return '0'
  }
  const text = value.toFixed(8)
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

export const formatTokens = (value: number): string => value.toLocaleString('en-US')

export const formatCost = (value: number): string => `${formatAmount(value)} 元`

export const formatPrice = (value: number): string => `${formatAmount(value)} 元 / 百万 tokens`
