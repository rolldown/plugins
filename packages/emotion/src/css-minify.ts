// Quoted strings and unquoted `url(...)` bodies must never be altered or
// mistaken for comments, so they are lifted out before minifying and restored
// afterwards.
const PROTECTED = /"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|url\(\s*(?![\s"'])[^)]*\)?/gi

// Remove multi-line comments: /* ... */
const MULTI_LINE_COMMENT = /\/\*[\s\S]*?\*\//g

// Remove single-line comments: // ...
// Group $1 captures the character before // (if any)
const SINGLE_LINE_COMMENT = /(^|[^:'^"]|\s)\/\/.*$/gm

// Collapse whitespace around CSS punctuation: ; , { }
const SPACE_AROUND_PUNCTUATION = /\s*([;,{}])\s*/g

// Whitespace around a colon. Handled separately because whitespace before a
// colon that starts a pseudo-class selector (`& :first-child`) is significant.
const SPACE_AROUND_COLON = /(\s*):\s*/g

const PLACEHOLDER = /\uE000(\d+)\uE000/g

export function minifyCSSString(input: string, isFirst: boolean, isLast: boolean): string {
  const lifted: string[] = []
  // Lifted strings/urls are replaced with placeholders; comments are removed
  // from the remaining text only.
  let result = input.replace(PROTECTED, (m) => `\uE000${lifted.push(m) - 1}\uE000`)

  // Step 1: Remove multi-line comments
  result = result.replace(MULTI_LINE_COMMENT, '')

  // Step 2: Remove single-line comments (preserving preceding char)
  result = result.replace(SINGLE_LINE_COMMENT, '$1')

  // Step 3: Trim leading/trailing whitespace
  // First item: trim both spaces and newlines from start
  // Middle items: only trim newlines from start/end
  // Last item: trim both spaces and newlines from end
  if (isFirst) {
    result = result.replace(/^[\s]+/, '')
  } else {
    result = result.replace(/^\n+/, '')
  }
  if (isLast) {
    result = result.replace(/[\s]+$/, '')
  } else {
    result = result.replace(/\n+$/, '')
  }

  // Step 4: Collapse whitespace around CSS punctuation
  result = result.replace(SPACE_AROUND_PUNCTUATION, '$1')
  result = result.replace(SPACE_AROUND_COLON, (match, before: string, offset: number) => {
    if (before) {
      // Whitespace before a colon is only removable in a declaration
      // (`color : red`). If the next `;`/`}` comes before any `{` (or the
      // text ends), it is a declaration; otherwise it may be a descendant
      // pseudo-class selector (`& :hover {`), so keep one space.
      const next = /[;{}]/.exec(result.slice(offset + match.length))
      if (!next || next[0] === '{') return ' :'
    }
    return ':'
  })

  return result.replace(PLACEHOLDER, (_, i: string) => lifted[Number(i)])
}
