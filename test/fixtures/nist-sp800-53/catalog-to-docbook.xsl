<?xml version="1.0" encoding="UTF-8"?>
<!-- /**
  * @file Converts this pinned NIST OSCAL catalog into a DocBook 5 render fixture.
  * @license MIT — applies to this conversion code; the NIST source catalog is CC0-1.0.
  * All controls, enhancements, parameters, parts, paragraphs and references are retained.
  * Machine properties and party records remain in catalog.xml; this is a test view, not an OSCAL exporter.
  * @see README.md for attribution, provenance and deliberately omitted metadata fields.
  */ -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:o="http://csrc.nist.gov/ns/oscal/1.0" xmlns="http://docbook.org/ns/docbook"
  xmlns:xlink="http://www.w3.org/1999/xlink" exclude-result-prefixes="o">
  <xsl:output method="xml" encoding="UTF-8" indent="no"/>
  <xsl:key name="target" match="o:*[@id or @uuid]" use="@id | @uuid"/>

  <!-- /** Builds the book with explicit fixture attribution, source metadata, every family and all references. */ -->
  <xsl:template match="/">
    <xsl:if test="not(o:catalog)"><xsl:message terminate="yes">Expected the pinned OSCAL catalog.</xsl:message></xsl:if>
    <book version="5.0" xml:lang="en">
      <info>
        <title><xsl:value-of select="o:catalog/o:metadata/o:title"/></title>
        <subtitle>Sheetfed large-document test fixture</subtitle>
      </info>
      <preface xml:id="fixture-provenance">
        <title>Fixture attribution and source</title>
        <para>Source: National Institute of Standards and Technology (NIST), usnistgov/oscal-content,
          commit f0de6d8d8c059d374f15e0ae07508d82e370fc1d. Public-domain content under CC0 1.0.</para>
        <para>Converted to DocBook for Sheetfed render testing on 2026-12-09. This is a test presentation;
          NIST does not endorse Sheetfed or this conversion. Parameter placeholders are not assigned implementation values.</para>
        <xsl:apply-templates select="o:catalog/o:metadata"/>
      </preface>
      <xsl:apply-templates select="o:catalog/o:group | o:catalog/o:back-matter"/>
    </book>
  </xsl:template>

  <!-- /** Presents catalog versions and the complete revision paragraphs without reproducing party contact records. */ -->
  <xsl:template match="o:metadata">
    <section><title>Catalog metadata</title>
      <para>Catalog version: <xsl:value-of select="o:version"/>; OSCAL version: <xsl:value-of select="o:oscal-version"/>;
        last modified: <xsl:value-of select="o:last-modified"/>.</para>
      <xsl:apply-templates select="o:link | o:revisions"/>
    </section>
  </xsl:template>

  <!-- /** Preserves the order and wording of upstream revision remarks. */ -->
  <xsl:template match="o:revisions"><xsl:apply-templates select="o:revision"/></xsl:template>
  <!-- /** Labels each historical revision before its original remarks and links. */ -->
  <xsl:template match="o:revision">
    <para><emphasis role="bold"><xsl:value-of select="o:title"/></emphasis><xsl:text> — </xsl:text>
      <xsl:value-of select="o:version"/><xsl:text> (</xsl:text><xsl:value-of select="o:last-modified"/><xsl:text>)</xsl:text></para>
    <xsl:apply-templates select="o:link | o:remarks"/>
  </xsl:template>

  <!-- /** Starts a chapter for each complete control family and preserves its OSCAL identifier. */ -->
  <xsl:template match="o:group">
    <chapter xml:id="{@id}" role="oscal-family"><title><xsl:value-of select="o:prop[@name='label']/@value"/>
      <xsl:text> — </xsl:text><xsl:value-of select="o:title"/></title>
      <xsl:apply-templates select="*[not(self::o:title or self::o:prop)]"/>
    </chapter>
  </xsl:template>

  <!-- /** Keeps base controls and enhancements as nested sections with their original labels and titles. */ -->
  <xsl:template match="o:control">
    <section xml:id="{@id}" role="oscal-control"><title><xsl:value-of select="o:prop[@name='label' and not(@class)]/@value"/>
      <xsl:text> — </xsl:text><xsl:value-of select="o:title"/></title>
      <xsl:apply-templates select="*[not(self::o:title or self::o:prop)]"/>
    </section>
  </xsl:template>

  <!-- /** Flattens part headings within a control while retaining every identifier, label, paragraph and child part. */ -->
  <xsl:template match="o:part">
    <para role="oscal-part">
      <xsl:if test="@id"><xsl:attribute name="xml:id"><xsl:value-of select="@id"/></xsl:attribute></xsl:if>
      <emphasis role="bold"><xsl:value-of select="@name"/><xsl:text> </xsl:text>
        <xsl:value-of select="o:prop[@name='label'][1]/@value"/>
        <xsl:if test="o:title"><xsl:text> — </xsl:text><xsl:value-of select="o:title"/></xsl:if>
        <xsl:if test="o:prop[@name='method']"><xsl:text> </xsl:text><xsl:value-of select="o:prop[@name='method']/@value"/></xsl:if>
      </emphasis>
    </para>
    <xsl:apply-templates select="*[not(self::o:title or self::o:prop)]"/>
  </xsl:template>

  <!-- /** Prints parameter definitions and all selection choices without inventing organization-specific assignments. */ -->
  <xsl:template match="o:param">
    <para xml:id="{@id}" role="oscal-param"><emphasis role="bold">Parameter <xsl:value-of select="@id"/>: </emphasis>
      <xsl:for-each select="o:label"><xsl:apply-templates/><xsl:text> </xsl:text></xsl:for-each>
      <xsl:for-each select="o:select">Selection (<xsl:value-of select="@how-many"/>):
        <xsl:for-each select="o:choice"><xsl:if test="position() != 1"><xsl:text>; </xsl:text></xsl:if><phrase role="oscal-choice"><xsl:apply-templates/></phrase></xsl:for-each>
      </xsl:for-each>
    </para>
    <xsl:apply-templates select="o:guideline"/>
  </xsl:template>

  <!-- /** Converts each source paragraph one-for-one; the test checks every paragraph before rendering. */ -->
  <xsl:template match="o:p"><para role="oscal-p"><xsl:apply-templates/></para></xsl:template>

  <!-- /** Keeps paragraph containers and inline emphasis or quotations in their corresponding DocBook forms. */ -->
  <xsl:template match="o:guideline | o:remarks"><xsl:apply-templates select="*"/></xsl:template>
  <!-- /** Preserves source inline emphasis without changing its wording. */ -->
  <xsl:template match="o:em"><emphasis><xsl:apply-templates/></emphasis></xsl:template>
  <!-- /** Represents source quotations with DocBook's normal quotation rendering. */ -->
  <xsl:template match="o:q"><quote><xsl:apply-templates/></quote></xsl:template>

  <!-- /** Turns each unassigned parameter insertion into a labelled link to its complete definition. */ -->
  <xsl:template match="o:insert">
    <xsl:if test="@type != 'param' or not(key('target', @id-ref)[self::o:param])">
      <xsl:message terminate="yes">Unresolved parameter insertion: <xsl:value-of select="@id-ref"/></xsl:message>
    </xsl:if>
    <link linkend="{@id-ref}" role="oscal-insert">[Parameter: <xsl:value-of select="@id-ref"/>]</link>
  </xsl:template>

  <!-- /** Preserves inline link wording and separates external URI attributes from printable text. */ -->
  <xsl:template match="o:a"><link><xsl:call-template name="destination"/><xsl:apply-templates/></link></xsl:template>

  <!-- /** Represents every catalog relationship as a link, including references to the resource appendix. */ -->
  <xsl:template match="o:link | o:rlink">
    <para><emphasis><xsl:value-of select="@rel"/><xsl:if test="not(@rel)">Reference</xsl:if><xsl:text>: </xsl:text></emphasis>
      <link><xsl:call-template name="destination"/>
        <xsl:choose><xsl:when test="starts-with(@href, '#')"><xsl:value-of select="substring(@href, 2)"/></xsl:when>
          <xsl:otherwise>External reference</xsl:otherwise></xsl:choose>
      </link>
    </para>
  </xsl:template>

  <!-- /** Maps OSCAL fragments to XML IDs and keeps external references as links without fetching their targets. */ -->
  <xsl:template name="destination">
    <xsl:choose>
      <xsl:when test="starts-with(@href, '#')">
        <xsl:variable name="target" select="key('target', substring(@href, 2))"/>
        <xsl:if test="not($target)"><xsl:message terminate="yes">Unresolved reference: <xsl:value-of select="@href"/></xsl:message></xsl:if>
        <xsl:attribute name="linkend"><xsl:if test="$target/self::o:resource">resource-</xsl:if><xsl:value-of select="substring(@href, 2)"/></xsl:attribute>
      </xsl:when>
      <xsl:otherwise><xsl:attribute name="xlink:href"><xsl:value-of select="@href"/></xsl:attribute></xsl:otherwise>
    </xsl:choose>
  </xsl:template>

  <!-- /** Includes every back-matter resource and citation, with valid XML IDs even for numeric UUIDs. */ -->
  <xsl:template match="o:back-matter"><appendix xml:id="catalog-references"><title>Catalog references</title><xsl:apply-templates select="o:resource"/></appendix></xsl:template>
  <!-- /** Gives each reference its own section while keeping source order and citation content. */ -->
  <xsl:template match="o:resource">
    <section xml:id="resource-{@uuid}" role="oscal-resource"><title><xsl:value-of select="o:title"/></title>
      <xsl:apply-templates select="*[not(self::o:title or self::o:prop)]"/>
    </section>
  </xsl:template>
  <!-- /** Selects citation prose without interpreting its machine properties as document text. */ -->
  <xsl:template match="o:citation"><xsl:apply-templates select="o:text"/></xsl:template>
  <!-- /** Tags each citation paragraph so the test compares its wording with the source. */ -->
  <xsl:template match="o:text"><para role="oscal-citation"><xsl:apply-templates/></para></xsl:template>

  <!-- /** Refuses unexpected constructs so updating the upstream pin cannot silently discard new content. */ -->
  <xsl:template match="*"><xsl:message terminate="yes">Unsupported fixture element: <xsl:value-of select="name()"/></xsl:message></xsl:template>
</xsl:stylesheet>
