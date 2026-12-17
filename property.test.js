import { test } from 'node:test'
import assert from 'node:assert'
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import { snakeCase } from 'change-case'
import Snake from './index.js'

// Keys: arbitrary Unicode, separator- and case-heavy ASCII, and names that
// collide with Object.prototype members.
const keys = gs.oneOf(
  gs.text({ maxSize: 12 }),
  gs.text({ alphabet: 'aAbBzZ019_-. $', maxSize: 12 }),
  gs.sampledFrom(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', ''])
)

function objects (keys, values) {
  return gs.arrays(gs.tuples(keys, values), { maxSize: 5, uniqueBy: ([key]) => key })
    .map(entries => Object.fromEntries(entries))
}

const scalars = gs.oneOf(
  gs.none(),
  gs.booleans(),
  gs.integers(),
  gs.floats(),
  gs.text({ maxSize: 8 })
)

// Values deep conversion must not recurse into
const leaves = gs.oneOf(
  gs.temporal.jsDates(),
  gs.sampledFrom(['^foo', 'a|b', '']).map(source => new RegExp(source)),
  gs.text({ maxSize: 8 }).map(message => new Error(message))
)

function values (keys) {
  return gs.recursive(
    gs.oneOf(scalars, leaves),
    children => gs.oneOf(
      gs.arrays(children, { maxSize: 4 }),
      objects(keys, children)
    ),
    { maxLeaves: 15 }
  )
}

const inputs = objects(keys, values(keys))

const excludePatterns = gs.oneOf(
  keys,
  gs.tuples(
    gs.sampledFrom(['^[a-z]', '[A-Z]', '_', '\\d', '^$', 'o']),
    gs.sampledFrom(['', 'g', 'i', 'gi'])
  ).map(([source, flags]) => new RegExp(source, flags))
)

function isLeaf (value) {
  return value === null ||
    typeof value !== 'object' ||
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Error
}

function isExcluded (exclude, key) {
  return exclude.some(pattern => typeof pattern === 'string'
    ? pattern === key
    // a non-global copy, so lastIndex never carries over between keys
    : new RegExp(pattern.source, pattern.flags.replace('g', '')).test(key))
}

// Independent model of the documented behavior: later keys overwrite earlier
// ones that convert to the same name, and a `__proto__` result is dropped.
function reference (input, { deep = true, exclude = [], convert = snakeCase, shouldRecurse } = {}) {
  function mapValue (value) {
    return Array.isArray(value)
      ? value.map(element => isLeaf(element) ? element : mapValue(element))
      : mapObject(value)
  }

  function mapObject (object) {
    const output = {}
    for (const [key, value] of Object.entries(object)) {
      const newKey = isExcluded(exclude, key) ? key : convert(key)
      if (newKey === '__proto__') continue
      const recurse = deep && !isLeaf(value) && (!shouldRecurse || shouldRecurse(key, value))
      output[newKey] = recurse ? mapValue(value) : value
    }
    return output
  }

  return mapObject(input)
}

// deepStrictEqual compares Dates, RegExps and Errors by value; also require
// that non-recursed objects are passed through by reference.
function assertConverted (actual, expected) {
  assert.deepStrictEqual(actual, expected)
  assertSameLeaves(actual, expected)
}

function assertSameLeaves (actual, expected) {
  if (isLeaf(expected)) {
    assert.strictEqual(actual, expected)
    return
  }
  for (const key of Object.keys(expected)) {
    assertSameLeaves(actual[key], expected[key])
  }
}

// Deep copy that gives every occurrence of a shared object its own copy
function unshare (value) {
  if (isLeaf(value)) return value
  return Array.isArray(value)
    ? value.map(unshare)
    : Object.fromEntries(Object.entries(value).map(([key, val]) => [key, unshare(val)]))
}

test('deep conversion matches the reference model', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  assertConverted(Snake(input), reference(input))
}))

test('shallow conversion keeps nested values by reference', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const actual = Snake(input, { deep: false })
  const expected = reference(input, { deep: false })
  assert.deepStrictEqual(Object.keys(actual), Object.keys(expected))
  for (const key of Object.keys(expected)) {
    assert.strictEqual(actual[key], expected[key])
  }
}))

test('excluded keys are left as-is', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const exclude = tc.draw(gs.arrays(excludePatterns, { maxSize: 3 }), 'exclude')
  assertConverted(Snake(input, { exclude }), reference(input, { exclude }))
}))

test('shouldRecurse decides which values are recursed', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const skipped = tc.draw(gs.sets(keys, { maxSize: 3 }), 'skipped')
  const shouldRecurse = (key) => !skipped.has(key)
  assertConverted(Snake(input, { shouldRecurse }), reference(input, { shouldRecurse }))
}))

test('a custom snakeCase function converts every key that is not excluded', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const exclude = tc.draw(gs.arrays(excludePatterns, { maxSize: 2 }), 'exclude')
  const convert = key => `<${key}>`
  assertConverted(
    Snake(input, { exclude, snakeCase: convert }),
    reference(input, { exclude, convert })
  )
}))

test('key count is preserved when converted keys do not collide', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const converted = Object.keys(input).map(key => snakeCase(key))
  tc.assume(new Set(converted).size === converted.length && !converted.includes('__proto__'))
  assert.strictEqual(Object.keys(Snake(input, { deep: false })).length, converted.length)
}))

test('converting twice equals converting once', () => hegel.test((tc) => {
  // change-case is not idempotent for some uppercase letters: U+0130 lowercases
  // to i plus a combining dot, which a second pass treats as a separator, and
  // letters with no lowercase form (U+2102 and similar) split again. Keys here
  // stay below U+03D0 without U+0130.
  const latinKeys = gs.text({ maxCodepoint: 0x3cf, excludeCharacters: '\u0130', maxSize: 12 })
  const input = tc.draw(objects(latinKeys, values(latinKeys)), 'input')
  const once = Snake(input)
  assertConverted(Snake(once), once)
}))

test('the input is not mutated', () => hegel.test((tc) => {
  const input = tc.draw(inputs, 'input')
  const exclude = tc.draw(gs.arrays(excludePatterns, { maxSize: 2 }), 'exclude')
  const deep = tc.draw(gs.booleans(), 'deep')
  const copy = structuredClone(input)
  Snake(input, { deep, exclude })
  assert.deepStrictEqual(input, copy)
}))

test('an array converts like each of its objects', () => hegel.test((tc) => {
  const input = tc.draw(gs.arrays(inputs, { maxSize: 3 }), 'input')
  const deep = tc.draw(gs.booleans(), 'deep')
  assert.deepStrictEqual(Snake(input, { deep }), input.map(object => Snake(object, { deep })))
}))

test('shared objects convert like independent copies', () => hegel.test((tc) => {
  // Limited to shared objects: map-obj 5 replaces the second occurrence of a
  // shared array nested in an array with {} (fixed in map-obj 7).
  const shared = tc.draw(objects(keys, scalars), 'shared')
  const tree = gs.recursive(
    gs.oneOf(scalars, gs.just(shared)),
    children => gs.oneOf(gs.arrays(children, { maxSize: 4 }), objects(keys, children)),
    { maxLeaves: 20 }
  )
  const input = tc.draw(objects(keys, tree), 'input')
  assert.deepStrictEqual(Snake(input), Snake(unshare(input)))
}))

test('camelCase identifiers convert to lowercase words joined by underscores', () => hegel.test((tc) => {
  const words = tc.draw(gs.arrays(gs.fromRegex('[a-z]{2,6}'), { minSize: 1, maxSize: 4 }), 'words')
  const key = words.map((word, i) => i === 0 ? word : word[0].toUpperCase() + word.slice(1)).join('')
  assert.deepStrictEqual(Snake({ [key]: 1 }), { [words.join('_')]: 1 })
}))
