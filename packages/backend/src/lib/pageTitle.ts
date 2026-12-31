// The title of a page that has none of its own. The frontend imports this module
// at run time: keep it free of Node APIs.

const DATES = [
  // 2026-02-01, 26_02_01
  /^(?:\d{4}|\d{2})([-_. ])(?<a>\d{2})\1(?<b>\d{2})(?!\d)/,
  // 01.02.2026
  /^(?<a>\d{2})([-_. ])(?<b>\d{2})\2\d{4}(?!\d)/,
  // 20260201
  /^(?:19|20)\d{2}(?<a>\d{2})(?<b>\d{2})(?!\d)/,
]

/** Day and month in either order. */
const isDayAndMonth = (a: number, b: number) => a >= 1 && b >= 1 && Math.min(a, b) <= 12 && Math.max(a, b) <= 31

/** What follows a date at the start of a name, or undefined when there is no date or nothing else. */
function afterDate(name: string) {
  for (const date of DATES) {
    const match = name.match(date)
    if (!match?.groups || !isDayAndMonth(Number(match.groups.a), Number(match.groups.b))) continue
    const rest = name.slice(match[0].length)
    // `2026-02-01x` is not a date followed by a name.
    if (/^[-_. \u2013\u2014]+[^-_. \u2013\u2014]/.test(rest)) return rest.replace(/^[-_. \u2013\u2014]+/, '')
  }
  return undefined
}

const sameText = (text: string) => text.toLowerCase().replace(/[-_.\s]+/g, ' ').trim()

/**
 * The title to save for a page named `name`: its own, or one made from the name.
 * A date at the start of the name stays out of the title. One that is already in
 * a title is removed only when the title repeats the name.
 */
export function pageTitle(title: string | undefined | null, name: string) {
  const own = title?.trim()
  if (own && sameText(own) !== sameText(name)) return own
  const rest = afterDate(own || name)
  if (own && rest === undefined) return own
  // A name that is only a date is all there is to show.
  if (rest === undefined && /^[-_. \d]+$/.test(name)) return name
  return (rest ?? name).replace(/[_\s]+/g, ' ').trim() || name
}

/** The title of a folder that has no index file: `my-api_docs` is `My Api Docs`. */
export function folderTitle(name: string) {
  // A name that is only a date stays as written.
  if (/^[-_. \d]+$/.test(name)) return name
  return pageTitle(undefined, name)
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ') || name
}
