// Checks that text in the finished PDF that is cut off, or printed over other text, is found. These tests use
// made-up glyphs. test/text.test.js damages real PDFs from Chromium.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findHiddenText } from '../src/visible.js'

// A glyph 10 points wide and high, with its baseline at y.
const glyph = (x, y, character = 'a', aligned = true) => ({
  character,
  core: [[x + 1.5, y], [x + 8.5, y], [x + 1.5, y + 5], [x + 8.5, y + 5]],
  box: [x + 1.5, y - 1, x + 8.5, y + 6.5],
  aligned
})
const PAGE = [0, 0, 595, 842]
const owner = (where, glyphs, clip = PAGE, page = 0) => ({ where, sources: [{ page, item: { clip, shape: () => glyphs } }] })

test('text inside what is shown is accepted', () => {
  assert.deepEqual(findHiddenText([owner('<p> "One"', [glyph(10, 100), glyph(20, 100)]), owner('<p> "Two"', [glyph(10, 115)])]), [])
})

test('text cut off by the edge of what is shown is refused, with the side and page', () => {
  const content = [50, 50, 545, 792]
  assert.deepEqual(findHiddenText([owner('<p> "Low"', [glyph(60, 100), glyph(70, 47)], content, 1)]), ['<p> "Low" is cut off at the bottom of page 2'])
  assert.deepEqual(findHiddenText([owner('<p> "High"', [glyph(60, 790)], content)]), ['<p> "High" is cut off at the top of page 1'])
  assert.deepEqual(findHiddenText([owner('<p> "Wide"', [glyph(540, 100)], content)]), ['<p> "Wide" is cut off at the right of page 1'])
  assert.deepEqual(findHiddenText([owner('<p> "Gone"', [glyph(60, 20)], content)]), ['<p> "Gone" is printed on page 1, but outside the part of the page that is shown'])
})

test('descenders, accents and half a point past the edge are not counted', () => {
  // The middle of the glyph is from 50 to 55, so only its descender is below the clip.
  assert.deepEqual(findHiddenText([owner('<p> "Tail"', [glyph(60, 50), glyph(70, 49.6)], [50, 50, 545, 792])]), [])
})

test('text printed over other text is refused once for each pair', () => {
  const problems = findHiddenText([owner('<p> "One"', [glyph(10, 100, 'a'), glyph(20, 100, 'b')]), owner('<p> "Two"', [glyph(12, 102, 'c'), glyph(22, 102, 'd')])])
  assert.deepEqual(problems, ['<p> "Two" is printed over <p> "One" on page 1'])
})

test('glyphs of the same text, copies of a character, rotated text and lines that only touch are not counted', () => {
  assert.deepEqual(findHiddenText([owner('<p> "Tight"', [glyph(10, 100, 'a'), glyph(10, 102, 'b')])]), [])
  assert.deepEqual(findHiddenText([owner('<p> "Text"', [glyph(10, 100, 'a')]), owner('<p> "Shadow"', [glyph(11, 101, 'A')])]), [])
  assert.deepEqual(findHiddenText([owner('<p> "One"', [glyph(10, 100, 'a', false)]), owner('<p> "Two"', [glyph(10, 102, 'b', false)])]), [])
  // Lines 7.2 points apart overlap by 0.3 points, which is less than 5% of their height.
  assert.deepEqual(findHiddenText([owner('<p> "One"', [glyph(10, 100, 'a')]), owner('<p> "Two"', [glyph(10, 107.2, 'b')])]), [])
})
