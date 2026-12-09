import picomatch from 'picomatch'
import { describe, expect, test } from 'vitest'
import {
  exactRegex,
  makeIdFiltersToMatchWithQuery,
  prefixRegex,
  wordRegex,
} from './simple-filters.js'

describe('exactRegex', () => {
  test('supports without flag parameter', () => {
    const regex = exactRegex('foo')
    expect(regex).toStrictEqual(/^foo$/)

    expect(regex.test('foo')).toBe(true)
    expect(regex.test('fooa')).toBe(false)
    expect(regex.test('afoo')).toBe(false)
  })

  test('supports with flag parameter', () => {
    const regex = exactRegex('foo', 'i')
    expect(regex).toStrictEqual(/^foo$/i)

    expect(regex.test('foo')).toBe(true)
    expect(regex.test('Foo')).toBe(true)
    expect(regex.test('Fooa')).toBe(false)
    expect(regex.test('aFoo')).toBe(false)
  })

  test('supports hyphens with the Unicode flag', () => {
    const regex = exactRegex('foo-bar', 'u')
    expect(regex.test('foo-bar')).toBe(true)
    expect(regex.test('fooXbar')).toBe(false)
  })

  test('escapes special characters for Regex', () => {
    const regex = exactRegex('foo(bar)')
    expect(regex).toStrictEqual(/^foo\(bar\)$/)

    expect(regex.test('foo(bar)')).toBe(true)
    expect(regex.test('foo(bar\\)')).toBe(false)
    expect(regex.test('foo(bar)a')).toBe(false)
    expect(regex.test('afoo(bar)')).toBe(false)
  })
})

describe('prefixRegex', () => {
  test('supports without flag parameter', () => {
    const regex = prefixRegex('foo')
    expect(regex).toStrictEqual(/^foo/)

    expect(regex.test('foo')).toBe(true)
    expect(regex.test('fooa')).toBe(true)
    expect(regex.test('afoo')).toBe(false)
  })

  test('supports with flag parameter', () => {
    const regex = prefixRegex('foo', 'i')
    expect(regex).toStrictEqual(/^foo/i)

    expect(regex.test('foo')).toBe(true)
    expect(regex.test('Foo')).toBe(true)
    expect(regex.test('Fooa')).toBe(true)
    expect(regex.test('aFoo')).toBe(false)
  })

  test('supports hyphens with the Unicode flag', () => {
    const regex = prefixRegex('foo-bar', 'u')
    expect(regex.test('foo-bar')).toBe(true)
    expect(regex.test('fooXbar')).toBe(false)
  })

  test('escapes special characters for Regex', () => {
    const regex = prefixRegex('foo(bar)')
    expect(regex).toStrictEqual(/^foo\(bar\)/)

    expect(regex.test('foo(bar)')).toBe(true)
    expect(regex.test('foo(bar\\)')).toBe(false)
    expect(regex.test('foo(bar)a')).toBe(true)
    expect(regex.test('afoo(bar)')).toBe(false)
  })
})

describe('makeIdFiltersToMatchWithQuery', () => {
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  function expectWithAnyQuery(matcher: (path: string) => boolean, path: string, expected: boolean) {
    expect(matcher(path), path).toBe(expected)
    expect(matcher(`${path}?foo`), `${path}?foo`).toBe(expected)
    expect(matcher(`${path}?foo=bar`), `${path}?foo=bar`).toBe(expected)
  }

  test('supports glob patterns', () => {
    const input = '/foo/**/*.js'
    const output = makeIdFiltersToMatchWithQuery(input)

    const matcher = picomatch(output)
    expectWithAnyQuery(matcher, '/foo/bar.js', true)
    expectWithAnyQuery(matcher, '/foo/bar.ts', false)
    expect(matcher('/foo/bar.txt?.js')).toBe(true)
  })

  describe('wordRegex', () => {
    test('matches word-like token but not suffix extension', () => {
      const regex = wordRegex('node_modules')
      expect(regex).toStrictEqual(/\bnode_modules\b/)

      expect(regex.test('node_modules')).toBe(true)
      expect(regex.test('/node_modules/')).toBe(true)
      expect(regex.test('foo/node_modules/bar')).toBe(true)
      expect(regex.test('node_modulesa')).toBe(false)
      expect(regex.test('anode_modules')).toBe(false)
    })

    test('supports with flag parameter', () => {
      const regex = wordRegex('node_modules', 'i')
      expect(regex).toStrictEqual(/\bnode_modules\b/i)

      expect(regex.test('NODE_MODULES')).toBe(true)
      expect(regex.test('NODE_MODULESa')).toBe(false)
    })

    test('supports hyphens with the Unicode flag', () => {
      const regex = wordRegex('foo-bar', 'u')
      expect(regex.test('foo-bar')).toBe(true)
      expect(regex.test('fooXbar')).toBe(false)
    })

    test('escapes special characters for Regex', () => {
      const regex = wordRegex('foo.bar')
      expect(regex).toStrictEqual(/\bfoo\.bar\b/)

      expect(regex.test('foo.bar')).toBe(true)
      expect(regex.test('foo.barx')).toBe(false)
    })
  })

  test('supports regex patterns without `$`', () => {
    const input = /\/foo\//
    const output = makeIdFiltersToMatchWithQuery(input)

    const matcher = (path: string) => output.test(path)
    expectWithAnyQuery(matcher, '/foo/bar.js', true)
    expectWithAnyQuery(matcher, '/bar/bar.ts', false)
    expect(matcher('/foo/bar.txt?.js')).toBe(true)
  })

  test('supports regex patterns with `$`', () => {
    const input = /\/foo\/.*\.js$/
    const output = makeIdFiltersToMatchWithQuery(input)

    const matcher = (path: string) => output.test(path)
    expectWithAnyQuery(matcher, '/foo/bar.js', true)
    expectWithAnyQuery(matcher, '/foo/bar.ts', false)
    expect(matcher('/foo/bar.txt?.js')).toBe(true)
  })

  test('supports regex patterns with multiple `$`', () => {
    const input = /\/foo\/[^/]*(\/src|\/dist\/[^/]*\.js$|$)/
    const output = makeIdFiltersToMatchWithQuery(input)

    const matcher = (path: string) => output.test(path)
    expectWithAnyQuery(matcher, '/foo/bar/src/foo', true)
    expectWithAnyQuery(matcher, '/foo/bar/dist/foo.js', true)
    expectWithAnyQuery(matcher, '/foo/bar/dist/foo.ts', false)
    expectWithAnyQuery(matcher, '/foo/bar', true)
    expectWithAnyQuery(matcher, '/foo/bar/', false)
    expect(matcher('/foo/bar/dist/foo.txt?.js')).toBe(true)
  })

  test('supports regex patterns with `\\$`', () => {
    const input = /\/foo\/\$.*\.js$/
    const output = makeIdFiltersToMatchWithQuery(input)

    const matcher = (path: string) => output.test(path)
    expectWithAnyQuery(matcher, '/foo/$bar.js', true)
    expectWithAnyQuery(matcher, '/foo/$bar.ts', false)
    expect(matcher('/foo/$bar.txt?.js')).toBe(true)
  })

  test('supports regex patterns with escaped backslashes before `$`', () => {
    const endAfterBackslash = makeIdFiltersToMatchWithQuery(/\/foo\\$/)
    expectWithAnyQuery((path) => endAfterBackslash.test(path), '/foo\\', true)
    expect(endAfterBackslash.test('/foo\\bar')).toBe(false)

    const literalDollarAfterBackslash = makeIdFiltersToMatchWithQuery(/\/foo\\\$\.js$/)
    expectWithAnyQuery((path) => literalDollarAfterBackslash.test(path), '/foo\\$.js', true)
    expectWithAnyQuery((path) => literalDollarAfterBackslash.test(path), '/foo\\.js', false)
  })

  test('preserves `$` inside character classes', () => {
    const positiveClass = makeIdFiltersToMatchWithQuery(/^\/[$a-z]+\.js$/)
    expectWithAnyQuery((path) => positiveClass.test(path), '/$foo.js', true)
    expect(positiveClass.test('/....js')).toBe(false)
    expect(positiveClass.test('/?.js')).toBe(false)

    const negatedClass = makeIdFiltersToMatchWithQuery(/^\/foo\/[^/$]+\.js$/)
    expectWithAnyQuery((path) => negatedClass.test(path), '/foo/bar.min.js', true)
    expectWithAnyQuery((path) => negatedClass.test(path), '/foo/$bar.js', false)

    const unicodeSetsClass = makeIdFiltersToMatchWithQuery(/^\/[[[a-z]--[q]]$]+\.js$/v)
    expectWithAnyQuery((path) => unicodeSetsClass.test(path), '/$bar.js', true)
    expectWithAnyQuery((path) => unicodeSetsClass.test(path), '/q.js', false)
  })

  test('preserves `$` in named capture groups and backreferences', () => {
    const namedGroup = makeIdFiltersToMatchWithQuery(/^\/(?<$dir>[$a-z]+)\/\k<$dir>\.js$/)
    expectWithAnyQuery((path) => namedGroup.test(path), '/$app/$app.js', true)
    expectWithAnyQuery((path) => namedGroup.test(path), '/$app/other.js', false)
  })

  test('rewrites `$` after a legacy `\\k` escape', () => {
    const legacyEscape = makeIdFiltersToMatchWithQuery(new RegExp('^\\k<file$'))
    expectWithAnyQuery((path) => legacyEscape.test(path), 'k<file', true)
  })
})
