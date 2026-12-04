/**
 * Checks that the text in the finished PDF can be read: that no glyph is cut off by the edge of what is shown,
 * and that no glyphs of two different pieces of text are drawn over each other. Chromium cuts content that it
 * cannot split where pages break, and can move content onto the page before a forced break, without any error.
 *
 * owners  The drawn text of each piece that must be printed, from matchText: [{ where, sources }].
 *
 * Returns a list of problems. Each glyph counts from its baseline to half its height, inside its advance, so
 * that a descender or an accent cut by a tight clip is not a problem. Clips count as boxes, and rotated text is
 * only checked for being cut off. Text covered by something that is not text is not found. This is a guard
 * rail, not a guarantee.
 */
export function findHiddenText(owners) {
  const problems = []
  const pages = new Map() // page => [{ owner, character, box, height }]
  owners.forEach(({ where, sources }, owner) => {
    // A glyph that is cut off says more than one that cannot be seen at all, so it is reported first.
    let cut = null
    let outside = null
    for (const { page, item } of sources) {
      for (const glyph of item.shape()) {
        const side = findCut(glyph.core, item.clip)
        if (side === 'outside') outside ??= `${where} is printed on page ${page + 1}, but outside the part of the page that is shown`
        else if (side) cut ??= `${where} is cut off at the ${side} of page ${page + 1}`
        if (side) continue
        if (!glyph.aligned) continue
        if (!pages.has(page)) pages.set(page, [])
        pages.get(page).push({ owner, character: glyph.character.toLowerCase(), box: glyph.box, height: glyph.box[3] - glyph.box[1] })
      }
    }
    if (cut ?? outside) problems.push(cut ?? outside)
  })

  const reported = new Set()
  for (const [page, glyphs] of [...pages].sort(([one], [two]) => one - two)) {
    // Sweeps across the page, comparing each glyph with those it could touch.
    glyphs.sort((one, two) => one.box[0] - two.box[0])
    let active = []
    for (const glyph of glyphs) {
      if (active.some((other) => other.box[2] <= glyph.box[0])) active = active.filter((other) => other.box[2] > glyph.box[0])
      for (const other of active) {
        // Copies of the same character are shadows or strokes.
        if (other.owner === glyph.owner || other.character === glyph.character) continue
        const down = Math.min(other.box[3], glyph.box[3]) - Math.max(other.box[1], glyph.box[1])
        if (down <= 0.05 * Math.min(other.height, glyph.height)) continue
        const pair = `${Math.min(other.owner, glyph.owner)} ${Math.max(other.owner, glyph.owner)}`
        if (reported.has(pair)) continue
        reported.add(pair)
        const [first, second] = [other.owner, glyph.owner].sort((one, two) => one - two)
        problems.push(`${owners[second].where} is printed over ${owners[first].where} on page ${page + 1}`)
      }
      active.push(glyph)
    }
  }
  return problems
}

// Says which side of its clip cuts off the middle of a glyph, 'outside' if none of it is inside, or null. corners
// are points, and clip is a box.
function findCut(corners, [left, bottom, right, top]) {
  const TOLERANCE = 0.5
  let [lowX, lowY, highX, highY] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of corners) {
    lowX = Math.min(lowX, x)
    lowY = Math.min(lowY, y)
    highX = Math.max(highX, x)
    highY = Math.max(highY, y)
  }
  if (highX <= left || lowX >= right || highY <= bottom || lowY >= top) return 'outside'
  if (lowY < bottom - TOLERANCE) return 'bottom'
  if (highY > top + TOLERANCE) return 'top'
  if (lowX < left - TOLERANCE) return 'left'
  if (highX > right + TOLERANCE) return 'right'
  return null
}
