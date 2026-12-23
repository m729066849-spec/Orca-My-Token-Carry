import { isRecord } from './bot-share-crypto.ts'

const invalid = (message: string) => Object.assign(new Error(message), { status: 400 })

export function questionFirstLinePlain(question: string) {
  return (question.split(/\r?\n/, 1)[0] || '').trim()
    .replace(/^(?:(?:#{1,6}|>|[-+*]|\d+[.)])\s+)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|\x60+|\*|_)/g, '').trim()
}

export function ownerCommentFields(input: Record<string, unknown>, item: Record<string, unknown>) {
  if ((input.plain !== undefined && typeof input.plain !== 'boolean') ||
      (input.questionId !== undefined && (typeof input.questionId !== 'string' || !input.questionId || input.questionId.length > 128))) throw invalid('Invalid comment')
  const question = isRecord(item.question) ? item.question : {}
  const decisions = Array.isArray(question.decisions) ? question.decisions : []
  let text = input.text
  let questionId: string | undefined
  let skipped: number[] = []
  if (input.answers !== undefined) {
    if (input.plain === true || !Array.isArray(input.answers) || !decisions.length || decisions.length > 100) throw invalid('Invalid answers')
    const answers = new Map<number, string>()
    for (const answer of input.answers) {
      if (!isRecord(answer) || !Number.isSafeInteger(answer.questionIndex)) throw invalid('Invalid answer index')
      const index = Number(answer.questionIndex)
      const decision = decisions[index]
      if (!isRecord(decision) || answers.has(index)) throw invalid('Invalid answer index')
      const labels = answer.labels ?? []
      const replies = Array.isArray(decision.replies) ? decision.replies : []
      if (!Array.isArray(labels) || labels.some(label => typeof label !== 'string' || !replies.some(reply => isRecord(reply) && reply.label === label)) ||
          new Set(labels).size !== labels.length || (decision.multi !== true && labels.length > 1) ||
          (answer.other !== undefined && typeof answer.other !== 'string')) throw invalid('Invalid answer labels')
      const picked = [...labels, ...(typeof answer.other === 'string' && answer.other.trim() ? [answer.other.trim()] : [])].join(', ')
      if (!picked) throw invalid('Empty answer')
      answers.set(index, picked)
    }
    skipped = decisions.map((_, index) => index).filter(index => !answers.has(index))
    if (input.skipped !== undefined && (!Array.isArray(input.skipped) || input.skipped.length !== skipped.length ||
        input.skipped.some(index => !Number.isSafeInteger(index) || !skipped.includes(Number(index))) || new Set(input.skipped).size !== skipped.length)) throw invalid('Invalid skipped indices')
    text = decisions.map((decision, index) => {
      const answer = answers.get(index)
      if (answer === undefined) return undefined
      return decisions.length === 1 ? answer : questionFirstLinePlain(String(decision.question)) + ' → ' + answer
    }).filter(line => line !== undefined).join('\n')
    questionId = typeof question.eventId === 'string' ? question.eventId : undefined
    if (!questionId) throw invalid('Question unavailable')
  } else if (input.questionId !== undefined && input.plain !== true) {
    if (input.questionId !== question.eventId || typeof question.eventId !== 'string') throw invalid('Question changed')
    questionId = question.eventId
    if (input.skipped !== undefined) {
      if (!Array.isArray(input.skipped) || !input.skipped.length || input.skipped.length > 100 ||
          input.skipped.some(index => !Number.isSafeInteger(index) || Number(index) < 0 || Number(index) >= decisions.length) ||
          new Set(input.skipped).size !== input.skipped.length) throw invalid('Invalid skipped indices')
      skipped = input.skipped as number[]
    }
  } else if (input.skipped !== undefined) throw invalid('Invalid skipped indices')
  if (typeof text !== 'string' || !text.trim() || text.length > 8000 || (questionId && questionId.length > 128)) throw invalid('Invalid comment')
  return { text, ...(questionId ? { questionId, ...(skipped.length ? { skipped } : {}) } : { plain: true as const }) }
}

export function messageBody(input: Record<string, unknown>, uploads: Map<string, string>) {
  if (input.queue !== undefined && typeof input.queue !== 'boolean') throw invalid('Invalid queue flag')
  const image = (uploadId: unknown) => {
    const path = typeof uploadId === 'string' ? uploads.get(uploadId) : undefined
    if (!path) throw Object.assign(new Error('Forbidden attachment'), { status: 403 })
    return { type: 'image-ref', path }
  }
  let blocks: Array<Record<string, unknown>>
  if (input.body !== undefined) {
    const body = input.body
    if (!isRecord(body) || body.kind !== 'message' || body.role !== 'user' || !Array.isArray(body.blocks) ||
        Object.keys(body).some(key => !['kind', 'role', 'blocks'].includes(key))) throw invalid('Invalid message body')
    blocks = body.blocks.map(block => {
      if (!isRecord(block)) throw invalid('Invalid block')
      if (block.type === 'text' && typeof block.text === 'string' && Object.keys(block).every(key => ['type', 'text'].includes(key))) return { type: 'text', text: block.text }
      if (block.type === 'image-ref' && Object.keys(block).every(key => ['type', 'uploadId'].includes(key))) return image(block.uploadId)
      throw invalid('Invalid block')
    })
  } else {
    if (typeof input.text !== 'string' || !input.text.trim() || (input.images !== undefined && !Array.isArray(input.images))) throw invalid('Invalid message')
    const images = Array.isArray(input.images) ? input.images : []
    if (images.length > 20) throw invalid('Too many images')
    blocks = [{ type: 'text', text: input.text }, ...images.map(image)]
  }
  const body = { kind: 'message', role: 'user', blocks }
  if (!blocks.length || blocks.length > 64 || blocks.some(block => typeof block.text === 'string' && Buffer.byteLength(block.text) > 262144) ||
      Buffer.byteLength(JSON.stringify(body)) > 262144) throw invalid('Message too large')
  return body
}
