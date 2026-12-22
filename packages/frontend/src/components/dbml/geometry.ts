// Table sizes match dddbml, so a layout file shared with it places tables without overlaps.

export const TABLE_WIDTH = 240
export const HEADER_HEIGHT = 28
export const ROW_HEIGHT = 20
export const BORDER_TOP = 3
export const BORDER_BOTTOM = 1
/** Padding above and below the field rows together. */
export const ROWS_PADDING = 8
export const NOTE_SIZE = { width: 200, height: 120 }
/** Space between a group frame and its tables; the top holds the title. */
export const GROUP_PADDING = { top: 44, side: 24 }

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export type Rect = Point & Size

interface Sized {
  fields: unknown[]
  indexes: { columns: string[] }[]
}

/** Indexes over several columns, which the fields themselves cannot show. */
export const compositeKeys = (table: Pick<Sized, 'indexes'>) =>
  table.indexes.filter((index) => index.columns.length > 1).map((index) => `(${index.columns.join(', ')})`)

/** Composite keys are rows under the fields. dddbml does not draw them. */
export const tableSize = (table: Sized): Size => ({
  width: TABLE_WIDTH,
  height: BORDER_TOP + HEADER_HEIGHT + ROWS_PADDING + (table.fields.length + compositeKeys(table).length) * ROW_HEIGHT + BORDER_BOTTOM,
})

/** The vertical middle of a field row, from the top of its table. */
export const rowCenter = (index: number) => BORDER_TOP + HEADER_HEIGHT + ROWS_PADDING / 2 + index * ROW_HEIGHT + ROW_HEIGHT / 2

export function boundingBox(rects: Rect[]): Rect {
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function groupFrame(members: Rect[]): Rect {
  const box = boundingBox(members)
  return {
    x: box.x - GROUP_PADDING.side,
    y: box.y - GROUP_PADDING.top,
    width: box.width + GROUP_PADDING.side * 2,
    height: box.height + GROUP_PADDING.top + GROUP_PADDING.side,
  }
}

export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
