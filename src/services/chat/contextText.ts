/** 每条摘要消息的字符预算，也用于长对话输入的分段。 */
export const CONTEXT_PART_CHARS = 9_000

export const contextPartEnd = (text: string, start: number, limit: number) => {
  const end = Math.min(start + limit, text.length)
  if (end > start && end < text.length) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) {
      return end - 1
    }
  }
  return end
}

export const splitContextText = (text: string): string[] => {
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    const end = contextPartEnd(text, start, CONTEXT_PART_CHARS)
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}
