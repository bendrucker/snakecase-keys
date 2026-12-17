'use strict'

import map from 'map-obj'
import { snakeCase } from 'change-case'

const PlainObjectConstructor = {}.constructor

function snakecaseKeys (obj, options) {
  if (Array.isArray(obj)) {
    if (!obj.every(isPlainObject)) {
      throw new Error('obj must be array of plain objects')
    }

    options = { deep: true, exclude: [], parsingOptions: {}, ...options }
    const convertCase = options.snakeCase || ((key) => snakeCase(key, options.parsingOptions))

    // Handle arrays by mapping each element
    return obj.map(item => {
      return map(item, (key, val) => {
        return [
          matches(options.exclude, key) ? key : convertCase(key),
          val,
          mapperOptions(key, val, options)
        ]
      }, options)
    })
  } else {
    if (!isPlainObject(obj)) {
      throw new Error('obj must be an plain object')
    }
  }

  options = { deep: true, exclude: [], parsingOptions: {}, ...options }

  const convertCase = options.snakeCase || ((key) => snakeCase(key, options.parsingOptions))

  return map(obj, (key, val) => {
    return [
      matches(options.exclude, key) ? key : convertCase(key),
      val,
      mapperOptions(key, val, options)
    ]
  }, options)
}

// Read the constructor from the prototype so an own `constructor` key does not count
function isPlainObject (value) {
  return Object.getPrototypeOf(value)?.constructor === PlainObjectConstructor
}

function matches (patterns, value) {
  return patterns.some(pattern => {
    return typeof pattern === 'string'
      ? pattern === value
      // search ignores lastIndex, so global and sticky patterns match every key the same way
      : value.search(pattern) !== -1
  })
}

function mapperOptions (key, val, options) {
  return options.shouldRecurse
    ? { shouldRecurse: options.shouldRecurse(key, val) }
    : undefined
}

export default snakecaseKeys
