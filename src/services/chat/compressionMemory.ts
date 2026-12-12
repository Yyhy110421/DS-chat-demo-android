import { contextPartEnd } from './contextText.js'
import { getReplyText, type ContextRound } from './reply.js'
import type {
  ContextCheckpoint,
  ContextMemoryIndex,
  ContextMemorySection,
  MemoryFacts,
} from './types.js'

const MAX_CHARS = 50_000
const RECENT_ROUNDS = 3
const MEMORY_SECTIONS = [
  { key: 'profile', title: '一、用户的基本信息' },
  { key: 'preferences', title: '二、用户的聊天习惯和偏好' },
  { key: 'replyExamples', title: '三、AI 的回复特点及真实例子' },
  { key: 'ongoing', title: '五、更早仍需接续的事项' },
] as const

const factKeys = ['profile', 'preferences', 'ongoing'] as const
const emptyFacts = (): MemoryFacts => ({ profile: '', preferences: '', ongoing: '' })

export const readFacts = (checkpoint?: ContextCheckpoint): MemoryFacts => {
  const facts = emptyFacts()
  if (!checkpoint) {
    return facts
  }
  for (const key of factKeys) {
    const [start, end] = checkpoint.memoryIndex?.[key] ?? [-1, -1]
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > checkpoint.summary.length
    ) {
      // 没有索引的旧版摘要仍可使用，不能因此重送全部历史。
      return { ...emptyFacts(), ongoing: checkpoint.summary }
    }
    facts[key] = checkpoint.summary.slice(start, end)
  }
  return facts
}

/** 只合并相同的事实，保留先后顺序。跨批次更正以最后一次明确说明为准。 */
export const combineFacts = (inputs: MemoryFacts[]) => {
  const facts = emptyFacts()
  for (const key of factKeys) {
    const lines = new Set<string>()
    for (const input of inputs) {
      for (const line of input[key].split('\n')) {
        const value = line.trimEnd()
        if (!value.trim()) {
          continue
        }
        lines.delete(value)
        lines.add(value)
      }
    }
    facts[key] = [...lines].join('\n')
  }
  return facts
}

const excerpt = (text: string, chars: number) => {
  const trimmed = text.trim()
  if (trimmed.length <= chars) {
    return trimmed
  }
  const stop = contextPartEnd(trimmed, 0, chars)
  const sentence = Math.max(
    ...['\n', '。', '！', '？', '. '].map((c) => trimmed.lastIndexOf(c, stop - 1))
  )
  return trimmed.slice(0, sentence > stop / 2 ? sentence + 1 : stop).trimEnd()
}

const styleOf = (text: string) => {
  if (text.includes('```')) {
    return '用代码块展示内容'
  }
  if (/^\s*\|.+\|/m.test(text)) {
    return '用表格组织信息'
  }
  if (/^\s*\d+[.、)]\s*/m.test(text)) {
    return '按编号分步说明'
  }
  if (/^\s*[-*] /m.test(text)) {
    return '分点列出要点'
  }
  if (/^#{1,4} /m.test(text)) {
    return '用小标题分段说明'
  }
  if (text.length <= 120) {
    return '简短直接地回答'
  }
  return '用段落展开说明'
}

const praise =
  /^(很好|不错|没错|可以的|非常好|对的|太好了|就是这样|这才是|满意|perfect|great|exactly)/i
const correction = /^(不对|不是|不需要|不要|改成|我说|应该|请改|纠正|wrong|instead)/i

/** 只引用当前路径上已完成的真实回复。用户反馈也必须来自压缩边界之内。 */
export const selectExamples = (rounds: ContextRound[], covered: number) => {
  const candidates = []
  for (let index = 0; index < covered; index++) {
    const [user, reply] = rounds[index]
    if (
      reply.status !== 'done' ||
      reply.stopReason === 'refusal' ||
      reply.stopReason === 'max_tokens'
    ) {
      continue
    }
    const text = getReplyText(reply).trim()
    if (!text) {
      continue
    }
    const next = index + 1 < covered ? rounds[index + 1][0].content.trim() : ''
    const approved = praise.test(next)
    const corrected = correction.test(user.content.trim())
    const feedback = approved || correction.test(next) ? excerpt(next, 100) : ''
    const score =
      (approved ? 8 : 0) +
      (corrected ? 4 : 0) +
      (text.length >= 40 ? 2 : 0) +
      (user.content.trim().length > 5 ? 1 : 0) -
      (correction.test(next) ? 4 : 0)
    candidates.push({ index, text, style: styleOf(text), score, feedback })
  }
  candidates.sort((a, b) => b.score - a.score || b.index - a.index)
  const selected: typeof candidates = []
  const styles = new Set<string>()
  const quotes = new Set<string>()
  for (const uniqueStyle of [true, false]) {
    for (const item of candidates) {
      if (selected.length >= 5) {
        break
      }
      if (uniqueStyle && styles.has(item.style)) {
        continue
      }
      const quote = excerpt(item.text, 360)
      if (quotes.has(quote)) {
        continue
      }
      quotes.add(quote)
      styles.add(item.style)
      selected.push(item)
    }
  }
  return selected
    .sort((a, b) => a.index - b.index)
    .map(({ index, text, style, feedback }) => {
      const user = rounds[index][0]
      const question = excerpt(user.content || user.files.map((file) => file.name).join('、'), 160)
      return [
        `第 ${index + 1} 轮 · ${style}`,
        `用户：${question}`,
        `助手原文摘录：\n${excerpt(text, 360)}`,
        ...(feedback ? [`用户随后说：${feedback}`] : []),
      ].join('\n')
    })
    .join('\n\n')
}

type RecentDetail = { round: number; question: string; answer: string }
type Sections = Record<ContextMemorySection, string>

const formatSummary = (sections: Sections, recent: RecentDetail[]) => {
  let summary = '以下按时间先后整理，如有更正，以用户最后一次明确说明为准。\n\n'
  const memoryIndex = {} as ContextMemoryIndex
  for (const { key, title } of MEMORY_SECTIONS) {
    if (key === 'ongoing') {
      const details = recent.map(
        ({ round, question, answer }) => `### 第 ${round} 轮\n\n用户：${question}\n助手：${answer}`
      )
      summary += '## 四、最近三轮完整对话\n\n' + details.join('\n\n') + '\n\n'
    }
    summary += '## ' + title + '\n\n'
    const content = sections[key]
    memoryIndex[key] = [summary.length, summary.length + content.length]
    summary += (content || '暂无明确记录。') + '\n\n'
  }
  return { summary: summary.trimEnd(), memoryIndex }
}

const omission = '\n…（中间内容见原对话）…\n'

/** 仅整份超限时分摊，先保留短条目，长内容同时保留开头和结尾。 */
const shorten = (text: string, chars: number) => {
  if (text.length <= chars) {
    return text
  }
  const room = chars - omission.length
  const left = contextPartEnd(text, 0, Math.floor(room / 2))
  let right = text.length - (room - left)
  if (text.charCodeAt(right) >= 0xdc00 && text.charCodeAt(right) <= 0xdfff) {
    right++
  }
  return text.slice(0, left) + omission + text.slice(right)
}

export const buildMemory = (
  facts: MemoryFacts,
  examples: string,
  rounds: ContextRound[],
  covered: number
) => {
  const sections: Sections = { ...facts, replyExamples: examples }
  const start = Math.max(0, covered - RECENT_ROUNDS)
  const recent = rounds.slice(start, covered).map(([user, reply], index) => ({
    round: start + index + 1,
    question: [user.content, ...user.files.map((file) => '附件：' + file.name)].join('\n'),
    answer: getReplyText(reply),
  }))
  const original = formatSummary(sections, recent)
  if (original.summary.length <= MAX_CHARS) {
    return { ...original, shortened: false }
  }

  const fields = [
    ...factKeys.map((key) => ({
      text: sections[key],
      set: (value: string) => {
        sections[key] = value
      },
    })),
    ...recent.flatMap((detail) =>
      (['question', 'answer'] as const).map((key) => ({
        text: detail[key],
        set: (value: string) => {
          detail[key] = value
        },
      }))
    ),
  ].sort((a, b) => a.text.length - b.text.length)
  let available =
    MAX_CHARS - original.summary.length + fields.reduce((sum, field) => sum + field.text.length, 0)
  for (const [index, field] of fields.entries()) {
    const chars = Math.floor(available / (fields.length - index))
    const value = shorten(field.text, chars)
    field.set(value)
    available -= value.length
  }
  return { ...formatSummary(sections, recent), shortened: true }
}
