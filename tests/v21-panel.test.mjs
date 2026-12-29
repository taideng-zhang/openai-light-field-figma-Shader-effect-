import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'openai-light-field/main.ts'), 'utf8')
const spec = readFileSync(join(root, 'DESIGN_SPEC.md'), 'utf8')

function definePropertiesBlock(src) {
  const start = src.indexOf('defineProperties(Effect, {')
  assert.notEqual(start, -1, 'main.ts must declare defineProperties')
  return src.slice(start)
}

function propertyOrder(block) {
  return [...block.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*): \{/gm)].map((m) => m[1])
}

test('V2.1 panel uses 12 short controls in the confirmed order', () => {
  const block = definePropertiesBlock(source)
  assert.deepEqual(propertyOrder(block), [
    'palette',
    'customA',
    'customB',
    'customC',
    'seed',
    'toneMode',
    'structure',
    'angle',
    'lightFocus',
    'lightGlow',
    'softness',
    'grain',
  ])
  assert.match(block, /label: 'Custom A'/)
  assert.match(block, /label: 'Custom B'/)
  assert.match(block, /label: 'Custom C'/)
  assert.match(block, /label: 'Seed'/)
  assert.match(block, /label: 'Custom'/)
  assert.doesNotMatch(block, /label: 'Variation'/)
  assert.doesNotMatch(block, /label: 'Custom Gradient'/)
  assert.doesNotMatch(block, /customGradient:/)
  assert.doesNotMatch(block, /label: 'Motion'/)
})

test('Light Focus and Light Glow stay separate adjacent controls', () => {
  const order = propertyOrder(definePropertiesBlock(source))
  const focus = order.indexOf('lightFocus')
  const glow = order.indexOf('lightGlow')
  assert.equal(glow, focus + 1)
  assert.match(source, /lightFocus: \{[\s\S]*?type: 'point'/)
  assert.match(source, /lightGlow: \{[\s\S]*?control: 'slider'/)
  assert.doesNotMatch(source, /type: 'point-radius'/)
})

test('preset palettes ignore Seed for color, Random uses Seed for color', () => {
  assert.match(source, /if \(paletteIdx >= 0 && paletteIdx < curated\.length\)/)
  const curatedBlock = source.slice(
    source.indexOf('if (paletteIdx >= 0 && paletteIdx < curated.length)'),
    source.indexOf('if (paletteIdx === 8)'),
  )
  assert.doesNotMatch(curatedBlock, /seed/)
  const randomBlock = source.slice(
    source.indexOf('if (paletteIdx === 8)'),
    source.indexOf('paletteIdx === 9'),
  )
  assert.match(randomBlock, /seed/)
})

test('Custom palette reads the three color slots', () => {
  assert.match(source, /customA/)
  assert.match(source, /customB/)
  assert.match(source, /customC/)
  assert.match(source, /paletteIdx === 9/)
})

test('legacy V2 variation and customGradient still resolve', () => {
  assert.match(source, /p\.seed/)
  assert.match(source, /p\.variation/)
  assert.match(source, /p\.customGradient/)
})

test('same-palette Seed changes lighting more than a tiny noise offset', () => {
  assert.match(source, /seedNorm - 0\.5/)
  const fog = source.slice(source.indexOf('if (structureId == 0)'), source.indexOf('structureId == 1'))
  const fold = source.slice(source.indexOf('structureId == 1'), source.indexOf('structureId == 2'))
  const arc = source.slice(source.indexOf('structureId == 2'), source.indexOf('Light Rays'))
  const rays = source.slice(source.indexOf('Light Rays'))
  assert.match(fog, /seedNorm/)
  assert.match(fold, /seedNorm/)
  assert.match(arc, /seedNorm/)
  assert.match(rays, /seedNorm/)
  assert.match(fog, /lobe2Pos|seedB|seedNorm/)
})

test('spec records V2.1 panel, Seed rename, and Plugin language plan', () => {
  assert.match(spec, /V2\.1/)
  assert.match(spec, /`Seed`/)
  assert.match(spec, /`Custom A`/)
  assert.match(spec, /中文 \/ 英文/)
  assert.match(spec, /Flow Speed/)
})
