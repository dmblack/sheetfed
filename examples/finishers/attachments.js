/** Embeds target.attachments. The caller supplies PDFDocument from pdf-lib. */
export const attachments = (PDFDocument) => ({
  name: 'attachments',
  handles: ['attachments'],
  async run(pdf, { target }, read) {
    const document = await PDFDocument.load(pdf, { updateMetadata: false })
    const date = target.date && new Date(target.date)
    for (const { name, source, mediaType, description } of target.attachments ?? []) {
      await document.attach(await read(source), name, {
        mimeType: mediaType, description, creationDate: date, modificationDate: date
      })
    }
    return document.save()
  }
})
