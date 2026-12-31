import test from 'node:test'
import assert from 'node:assert/strict'
import { detectAfterSalesIntent } from '../lib/after-sales-keywords.js'

const detect = (text, options) => detectAfterSalesIntent(text, options)

// --- 自检用例（需求文档要求的 5 个场景） ---

test('退款 -> complaint / high / needsConfirmation', () => {
  const r = detect('I want a refund for my last appointment')
  assert.equal(r.intent, 'complaint')
  assert.equal(r.confidence, 'high')
  assert.ok(r.matchedKeywords.includes('refund'))
  assert.equal(r.needsConfirmation, true)
})

test('染发不均 -> rework / medium / needsConfirmation', () => {
  const r = detect('上次染的颜色染得不均，一块深一块浅')
  assert.equal(r.intent, 'rework')
  assert.equal(r.confidence, 'medium')
  assert.ok(r.matchedKeywords.includes('不均'))
  assert.equal(r.needsConfirmation, true)
})

test('普通 toner 预约 -> none', () => {
  const r = detect("Hi! I'd like to book a toner appointment for Friday")
  assert.equal(r.intent, 'none')
  assert.equal(r.confidence, 'none')
  assert.deepEqual(r.matchedKeywords, [])
  assert.equal(r.needsConfirmation, false)
})

test('护理咨询 -> none', () => {
  const r = detect('How do I keep my color from fading? Any deep conditioning tips?')
  assert.equal(r.intent, 'none')
  assert.equal(r.needsConfirmation, false)
})

test('正向夸奖 -> none', () => {
  const r = detect("I'm obsessed, love it! Thank you so much")
  assert.equal(r.intent, 'none')
  assert.equal(r.needsConfirmation, false)
})

// --- 边界与防误报用例 ---

test('空值/非字符串/纯空白 -> none', () => {
  for (const input of [null, undefined, 123, {}, '', '   ']) {
    const r = detect(input)
    assert.equal(r.intent, 'none')
    assert.equal(r.needsConfirmation, false)
  }
})

test('outbound（AI 回复）永远忽略 -> none', () => {
  const r = detect('Thanks! Your refund request has been received.', { direction: 'outbound' })
  assert.equal(r.intent, 'none')
})

test('大小写不敏感', () => {
  const r = detect('THIS COLOR IS SO UNEVEN AND BRASSY')
  assert.equal(r.intent, 'rework')
  assert.ok(r.matchedKeywords.includes('uneven'))
  assert.ok(r.matchedKeywords.includes('brassy'))
})

test('夸奖 + 返工词被压制（防误报）-> none', () => {
  const r = detect("I'm obsessed with how good you fixed my hair")
  assert.equal(r.intent, 'none')
})

test('夸奖 + 明确投诉词仍触发 -> complaint', () => {
  const r = detect("I was in love with it, but this time it's horrible")
  assert.equal(r.intent, 'complaint')
  assert.ok(r.matchedKeywords.includes('horrible'))
})

test('普通业务词 + handoff 词被压制 -> none', () => {
  for (const input of ['Please call me to cancel my appointment', 'Text me the price of a fade']) {
    const r = detect(input)
    assert.equal(r.intent, 'none', input)
  }
})

test('单独 handoff 请求 -> handoff / low', () => {
  const r = detect('Can someone from the salon call me back?')
  assert.equal(r.intent, 'handoff')
  assert.equal(r.confidence, 'low')
  assert.equal(r.needsConfirmation, true)
})

test('中文投诉词 -> complaint / high', () => {
  const r = detect('染完头皮灼伤还过敏了，我要退款')
  assert.equal(r.intent, 'complaint')
  assert.equal(r.confidence, 'high')
  assert.ok(r.matchedKeywords.includes('灼伤'))
  assert.ok(r.matchedKeywords.includes('退款'))
})

test('英文单词语法边界：sunburn 不触发 burn', () => {
  const r = detect('I got a sunburn at the beach, nothing to do with the salon')
  assert.equal(r.intent, 'none')
})

test('投诉优先于返工，matchedKeywords 汇总所有命中词', () => {
  const r = detect('The color is uneven and I want a refund, please call me')
  assert.equal(r.intent, 'complaint')
  assert.equal(r.confidence, 'high')
  assert.ok(r.matchedKeywords.includes('uneven'))
  assert.ok(r.matchedKeywords.includes('refund'))
  assert.ok(r.matchedKeywords.includes('call me'))
  assert.equal(r.needsConfirmation, true)
})
