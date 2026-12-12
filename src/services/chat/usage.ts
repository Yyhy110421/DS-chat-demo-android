import type { MessageUsage } from '../api/types.js'

/** 一次请求的 token 汇总；prompt 含缓存命中与写入，total 为两者之和 */
export type UsageTotals = {
  prompt: number
  completion: number
  total: number
}

export const getUsageTotals = (usage?: MessageUsage): UsageTotals | null => {
  if (!usage) {
    return null
  }
  const prompt =
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  const completion = usage.output_tokens ?? 0
  if (prompt === 0 && completion === 0) {
    return null
  }
  return { prompt, completion, total: prompt + completion }
}

const formatNumber = (value: number): string => value.toLocaleString('en-US')

/** 消息底部的用量脚注文案；没有用量时返回 null */
export const formatUsageLabel = (usage?: MessageUsage): string | null => {
  const totals = getUsageTotals(usage)
  if (!totals) {
    return null
  }
  return `prompt ${formatNumber(totals.prompt)} · completion ${formatNumber(
    totals.completion
  )} · total ${formatNumber(totals.total)}`
}
