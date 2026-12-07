/**
 * The PostScript name of a TrueType or OpenType font, from its name table, as a PDF names the font. Returns
 * undefined for other files, such as collections and web fonts.
 */
export function postScriptName(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    const kind = view.getUint32(0)
    if (kind !== 0x00010000 && kind !== 0x74727565 && kind !== 0x4f54544f) return undefined // 1.0, 'true', 'OTTO'
    const tables = view.getUint16(4)
    let name
    for (let index = 0; index < tables; index += 1) {
      const at = 12 + 16 * index
      if (view.getUint32(at) === 0x6e616d65) name = view.getUint32(at + 8) // 'name'
    }
    if (name === undefined) return undefined
    const count = view.getUint16(name + 2)
    const strings = name + view.getUint16(name + 4)
    let found
    for (let index = 0; index < count; index += 1) {
      const at = name + 6 + 12 * index
      const [platform, encoding, , id, length, offset] = [0, 2, 4, 6, 8, 10].map((field) => view.getUint16(at + field))
      if (id !== 6) continue
      const text = bytes.subarray(strings + offset, strings + offset + length)
      // Windows names are UTF-16, big-endian. Macintosh names are one byte each.
      if (platform === 3 || platform === 0) {
        found = String.fromCharCode(...Array.from({ length: text.length >> 1 }, (_, at) => (text[2 * at] << 8) | text[2 * at + 1]))
        break
      }
      if (platform === 1 && encoding === 0) found ??= String.fromCharCode(...text)
    }
    return found?.trim() || undefined
  } catch {
    return undefined
  }
}
