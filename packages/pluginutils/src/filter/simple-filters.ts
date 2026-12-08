/**
 * Constructs a RegExp that matches the exact string specified.
 *
 * This is useful for plugin hook filters.
 *
 * @param str the string to match.
 * @param flags flags for the RegExp.
 *
 * @example
 * ```ts
 * import { exactRegex } from '@rolldown/pluginutils';
 * const plugin = {
 *   name: 'plugin',
 *   resolveId: {
 *     filter: { id: exactRegex('foo') },
 *     handler(id) {} // will only be called for `foo`
 *   }
 * }
 * ```
 */
export function exactRegex(str: string, flags?: string): RegExp {
  return new RegExp(`^${escapeRegex(str)}$`, flags)
}

/**
 * Constructs a RegExp that matches a value that has the specified prefix.
 *
 * This is useful for plugin hook filters.
 *
 * @param str the string to match.
 * @param flags flags for the RegExp.
 *
 * @example
 * ```ts
 * import { prefixRegex } from '@rolldown/pluginutils';
 * const plugin = {
 *   name: 'plugin',
 *   resolveId: {
 *     filter: { id: prefixRegex('foo') },
 *     handler(id) {} // will only be called for IDs starting with `foo`
 *   }
 * }
 * ```
 */
export function prefixRegex(str: string, flags?: string): RegExp {
  return new RegExp(`^${escapeRegex(str)}`, flags)
}

/**
 * Constructs a RegExp that matches the specified string with word boundaries.
 *
 * This is useful for plugin hook filters when you want to match a complete word-like token,
 * such as matching `node_modules` but not `node_modulesa`.
 *
 * @param str the string to match.
 * @param flags flags for the RegExp.
 *
 * @example
 * ```ts
 * import { wordRegex } from '@rolldown/pluginutils';
 * const plugin = {
 *   name: 'plugin',
 *   resolveId: {
 *     filter: { id: wordRegex('node_modules') },
 *     handler(id) {} // called for IDs containing `node_modules` as a standalone token
 *   }
 * }
 * ```
 */
export function wordRegex(str: string, flags?: string): RegExp {
  return new RegExp(`\\b${escapeRegex(str)}\\b`, flags)
}

const escapeRegexRE = /[/\\^$*+?.()|[\]{}]/g
function escapeRegex(str: string): string {
  return str.replace(escapeRegexRE, '\\$&')
}

type WidenString<T> = T extends string ? string : T

/**
 * Converts a id filter to match with an id with a query.
 *
 * @param input the id filters to convert.
 *
 * @example
 * ```ts
 * import { makeIdFiltersToMatchWithQuery } from '@rolldown/pluginutils';
 * const plugin = {
 *   name: 'plugin',
 *   transform: {
 *     filter: { id: makeIdFiltersToMatchWithQuery(['**' + '/*.js', /\.ts$/]) },
 *     // The handler will be called for IDs like:
 *     // - foo.js
 *     // - foo.js?foo
 *     // - foo.txt?foo.js
 *     // - foo.ts
 *     // - foo.ts?foo
 *     // - foo.txt?foo.ts
 *     handler(code, id) {}
 *   }
 * }
 * ```
 */
export function makeIdFiltersToMatchWithQuery<T extends string | RegExp>(input: T): WidenString<T>
export function makeIdFiltersToMatchWithQuery<T extends string | RegExp>(
  input: readonly T[],
): WidenString<T>[]
export function makeIdFiltersToMatchWithQuery(
  input: string | RegExp | readonly (string | RegExp)[],
): string | RegExp | (string | RegExp)[]
export function makeIdFiltersToMatchWithQuery(
  input: string | RegExp | readonly (string | RegExp)[],
): string | RegExp | (string | RegExp)[] {
  if (!Array.isArray(input)) {
    return makeIdFilterToMatchWithQuery(
      // Array.isArray cannot narrow the type
      // https://github.com/microsoft/TypeScript/issues/17002
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      input as Exclude<typeof input, readonly unknown[]>,
    )
  }
  return input.map((i) => makeIdFilterToMatchWithQuery(i))
}

function makeIdFilterToMatchWithQuery(input: string | RegExp): string | RegExp {
  if (typeof input === 'string') {
    return `${input}{?*,}`
  }
  return makeRegexIdFilterToMatchWithQuery(input)
}

interface DollarCandidate {
  index: number
  inBackref: boolean
}

const REGEX_SCAN_STATE = {
  PATTERN: 0,
  CHARACTER_CLASS: 1,
  GROUP_NAME: 2,
  BACKREF_NAME: 3,
} as const
type RegexScanState = (typeof REGEX_SCAN_STATE)[keyof typeof REGEX_SCAN_STATE]

function makeRegexIdFilterToMatchWithQuery(input: RegExp): RegExp {
  const { source, flags } = input
  if (!source.includes('$')) {
    return new RegExp(source, flags)
  }

  const isUnicodeSets = flags.includes('v')
  let state: RegexScanState = REGEX_SCAN_STATE.PATTERN
  let charClassDepth = 0
  let hasNamedGroup = false
  const candidates: DollarCandidate[] = []

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (ch === '\\') {
      i += 1
      if (state === REGEX_SCAN_STATE.PATTERN && source.startsWith('k<', i)) {
        state = REGEX_SCAN_STATE.BACKREF_NAME
        i += 1
      }
      continue
    }

    switch (state) {
      case REGEX_SCAN_STATE.CHARACTER_CLASS:
        if (ch === '[' && isUnicodeSets) {
          charClassDepth += 1
        } else if (ch === ']') {
          charClassDepth -= 1
          if (charClassDepth === 0) {
            state = REGEX_SCAN_STATE.PATTERN
          }
        }
        break
      case REGEX_SCAN_STATE.GROUP_NAME:
        if (ch === '>') {
          state = REGEX_SCAN_STATE.PATTERN
        }
        break
      case REGEX_SCAN_STATE.PATTERN:
      case REGEX_SCAN_STATE.BACKREF_NAME:
        if (ch === '[') {
          state = REGEX_SCAN_STATE.CHARACTER_CLASS
          charClassDepth = 1
        } else if (ch === '(') {
          state = REGEX_SCAN_STATE.PATTERN
          if (source.startsWith('?<', i + 1) && source[i + 3] !== '=' && source[i + 3] !== '!') {
            state = REGEX_SCAN_STATE.GROUP_NAME
            hasNamedGroup = true
            i += 2
          }
        } else if (ch === '>') {
          state = REGEX_SCAN_STATE.PATTERN
        } else if (ch === '$') {
          candidates.push({ index: i, inBackref: state === REGEX_SCAN_STATE.BACKREF_NAME })
        }
        break
    }
  }

  let rewritten = ''
  let lastIndex = 0
  for (const candidate of candidates) {
    // Without a named group, `\k` is an identity escape and a following `$` can be an anchor.
    if (hasNamedGroup && candidate.inBackref) {
      continue
    }
    rewritten += `${source.slice(lastIndex, candidate.index)}(?:\\?.*)?$`
    lastIndex = candidate.index + 1
  }
  rewritten += source.slice(lastIndex)

  return new RegExp(rewritten, flags)
}
