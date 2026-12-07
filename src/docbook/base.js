/** Sheetfed's default DocBook house style and resource defaults, imported before trusted caller stylesheets. */
export const BASE_XSL = `<?xml version="1.0" encoding="UTF-8"?>
<!--
  Sheetfed's default house style for DocBook, on top of the DocBook XSL stylesheets. The job's styles are imported
  after this, so they can change any of it. The page size, margins, markings and page numbers come from the job,
  and Sheetfed sets them after every style, so that a style cannot change or remove them.
-->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <!-- Fonts must be embedded, so they are named rather than left to generic families such as serif, which FOP
       prints with fonts it does not embed. FOP refuses to print with a font it cannot find. -->
  <xsl:param name="body.font.family">Liberation Serif</xsl:param>
  <xsl:param name="title.font.family">Liberation Sans</xsl:param>
  <xsl:param name="monospace.font.family">Liberation Mono</xsl:param>
  <xsl:param name="sans.font.family">Liberation Sans</xsl:param>
  <xsl:param name="symbol.font.family">DejaVu Sans</xsl:param>
  <xsl:param name="dingbat.font.family">DejaVu Sans</xsl:param>
  <xsl:param name="body.font.master">10</xsl:param>
  <xsl:param name="body.start.indent">0pt</xsl:param>
  <xsl:param name="alignment">left</xsl:param>
  <!-- Hyphenation needs patterns that FOP does not include. -->
  <xsl:param name="hyphenate">false</xsl:param>
  <!-- PDF bookmarks and FOP's other features. -->
  <xsl:param name="fop1.extensions">1</xsl:param>
  <xsl:param name="ulink.show">0</xsl:param>
  <!-- Upstream defaults can fetch a bibliography or load generated graphics. Jobs supply their images explicitly.
       Declarative styles cannot change these settings; trusted caller stylesheets can override them. -->
  <xsl:param name="bibliography.collection"/>
  <xsl:param name="glossary.collection"/>
  <xsl:param name="target.database.document"/>
  <xsl:param name="collect.xref.targets">no</xsl:param>
  <xsl:param name="admon.graphics">0</xsl:param>
  <xsl:param name="callout.graphics">0</xsl:param>
  <xsl:param name="draft.watermark.image"/>
  <xsl:param name="highlight.source">0</xsl:param>
  <xsl:param name="use.extensions">0</xsl:param>
</xsl:stylesheet>
`
