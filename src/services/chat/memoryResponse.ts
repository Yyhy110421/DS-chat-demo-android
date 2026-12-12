import type { MemoryFacts } from './types.js'

/** 只接受三项齐全的结果。记录错误类别，绝不把模型原文、聊天内容或密钥写入诊断。 */
export type MemoryFormatIssue = 'empty' | 'syntax' | 'fields' | 'sections'
export type MemoryResponse = { facts: MemoryFacts } | { issue: MemoryFormatIssue }

export const sectionsFormat = `直接输出以下四行标记，在前三个标记下分行填写对应内容，不需要 JSON。
每个标记独占一行且只出现一次，三项都要保留，无内容就空行。最后一行必须是【记忆结束】。
【用户信息】
【聊天偏好】
【接续事项】
【记忆结束】`

export const jsonFormat = `只输出一个 JSON 对象，必须包含三个键。值为字符串，无内容用空字符串。
用 \\n 表示换行，转义引号和反斜杠。格式示例：
{"profile":"","preferences":"","ongoing":""}`

const unwrap = (value: string) => {
  const match = /^(?:[^\n`{}]{0,80}\n)?```(?:json|markdown|md|text)?[ \t]*\n([\s\S]*)\n```$/i.exec(
    value
  )
  return match ? match[1].trim() : value
}

const readSections = (value: string): MemoryResponse => {
  const fields: string[][] = [[], [], []]
  const labels = ['【用户信息】', '【聊天偏好】', '【接续事项】', '【记忆结束】']
  let index = -1
  for (const line of value.split('\n')) {
    const label = line
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
    const position = labels.indexOf(label)
    if (position !== -1) {
      if (position !== index + 1) {
        return { issue: 'sections' }
      }
      index = position
    } else if (index >= 0 && index < fields.length) {
      fields[index].push(line)
    } else if (line.trim()) {
      return { issue: 'sections' }
    }
  }
  if (index !== fields.length) {
    return { issue: 'sections' }
  }
  const [profile, preferences, ongoing] = fields.map((lines) => lines.join('\n').trim())
  return { facts: { profile, preferences, ongoing } }
}

const field = (value: unknown) => {
  if (typeof value === 'string') {
    return value.trim()
  }
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value.join('\n').trim()
  }
  return undefined
}

// 部分回复在 JSON 字符串中直接写换行和制表符。只处理引号内的控制字符，
// 保留原有转义和反斜杠。不补写缺失的引号、括号、键或字段内容。
const escapeControls = (input: string) => {
  let quoted = false
  let escaped = false
  let output = ''
  for (const character of input) {
    if (escaped) {
      escaped = false
    } else if (quoted && character === '\\') {
      escaped = true
    } else if (character === '"') {
      quoted = !quoted
    } else if (quoted && (character === '\n' || character === '\t')) {
      output += character === '\n' ? '\\n' : '\\t'
      continue
    }
    output += character
  }
  return output
}

export const parseMemoryResponse = (text: string): MemoryResponse => {
  const value = unwrap(text.replace(/\r\n?/g, '\n').trim())
  if (!value) {
    return { issue: 'empty' }
  }
  if (!value.startsWith('{')) {
    return readSections(value)
  }
  let data: unknown
  try {
    data = JSON.parse(value)
  } catch {
    try {
      data = JSON.parse(escapeControls(value))
    } catch {
      return { issue: 'syntax' }
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { issue: 'fields' }
  }
  const record = data as Record<string, unknown>
  const profile = field(record.profile)
  const preferences = field(record.preferences)
  const ongoing = field(record.ongoing)
  if (profile === undefined || preferences === undefined || ongoing === undefined) {
    return { issue: 'fields' }
  }
  return { facts: { profile, preferences, ongoing } }
}
