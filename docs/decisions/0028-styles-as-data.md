# 0028: Give DocBook styles as data, in the DocBook XSL stylesheets' own terms

- **Status:** Accepted; Implemented. The JSON Schema (item 5) is completed by [0036](0036-publish-the-supported-input-contract.md); the original implementation notes below predate that work
- **Date:** 2026-12-04

## Context

A DocBook job's `styles` are XSL stylesheets that customise the DocBook XSL stylesheets ([decision 0026](0026-publish-docbook-with-apache-fop.md)). Callers need to style documents, and a program, such as an editor with a styling screen, needs an interface that it can check and fill in.

**XSL is code.** In a development check on 2026-12-04, a style given in a job:

- wrote a file outside the job folder, with `xsl:result-document`
- read another file on the computer into the PDF, with `unparsed-text`

Saxon runs a style with the access of whoever runs Sheetfed. This breaks two rules:

- Code comes from the caller, not the job file ([decision 0003](0003-caller-supplies-dependencies.md)). A job's scripts for HTML run only inside the browser page.
- A job cannot reach files outside its folder ([decision 0007](0007-file-and-network-access.md)).

The DocBook XSL stylesheets already have a documented interface for styling. Their FO stylesheets have about 264 parameters and 216 named attribute sets. Each attribute set is a group of XSL-FO properties for one kind of element. Most XSL-FO properties have the same names as CSS properties. The DocBook document itself has almost no styling. Its `role` attribute is the usual way to mark content for a different style.

The style for the NIST SP 800-53 catalog had seven customisations. Five can be given as parameters or attribute sets:

- the depth of the contents
- page numbers after links
- the size of the text in tables
- cell borders
- cell padding

Two needed templates:

- parameters in the text, marked `<phrase role="param">`, in a different style
- shaded table headers

## Decision

1. A job's `styles` are data in the DocBook XSL stylesheets' own terms, with no new terms of Sheetfed's:

   ```json
   "styles": {
     "parameters": { "body.font.master": "10", "toc.section.depth": "1" },
     "attributeSets": {
       "section.title.level1.properties": { "font-size": "16pt", "color": "#1F3864" },
       "table.cell.properties": { "border": "0.5pt solid #999", "padding": "2pt" }
     },
     "roles": {
       "phrase": { "param": { "font-style": "italic", "color": "#1F3864" } }
     }
   }
   ```

2. Sheetfed writes the XSL itself, with each value as text, never as an XPath expression. An attribute set is merged with the DocBook XSL stylesheets' own, so a style can change one property and keep the rest.
3. `roles` gives XSL-FO properties for an element with a given `role`. Sheetfed wraps the DocBook XSL stylesheets' usual output for that element in a block or inline element with those properties.
4. Sheetfed refuses the names of parameters and attribute sets that the supplied DocBook XSL stylesheets do not have. It finds the names in the stylesheets, so a misspelt name is refused instead of being ignored.
5. Sheetfed publishes a JSON Schema of the job, so that callers can check and build styles. The value types of the parameters are in the DocBook XSL parameter reference.
6. Sheetfed's own settings still take precedence over any style: the page size, margins, markings and page numbers ([decision 0026](0026-publish-docbook-with-apache-fop.md)).
7. XSL stylesheets are still supported, for what data cannot do, such as changing the structure. They come only from the caller, through the library or the command line, as trusted code. They are never named in the job file.

## As built

- `styles` in a DocBook job must be an object. A list of stylesheets is refused, with a message that says to give them with `--stylesheet` or the `stylesheets` option of the library.
- Values are text of up to 1,000 characters, numbers or `true` and `false`, which become `1` and `0`. Property and attribute-set names must look like XSL-FO and DocBook XSL names. Sheetfed lists the parameters and attribute sets of the supplied DocBook XSL stylesheets, through every stylesheet they include or import, and refuses names that are not there. It refuses the parameters that it sets itself from the job's page.
- Properties are not limited to a list. FOP refuses a property that it does not know, and a value that it cannot use, and Sheetfed refuses the job when FOP reports a problem.
- Roles can style the inline and block elements that the DocBook XSL stylesheets print as one area, such as `phrase`, `emphasis`, `para`, `section`, `table` and `note`. Other elements, such as list items and table cells, cannot have a block around them, and are refused. A role matches any of the words in `role`. Roles do not select by context; that needs an XSL stylesheet.
- The data is recorded in the PDF's metadata. Caller stylesheets are recorded by name and hash.
- Item 5, the JSON Schema of the job, is not built yet.

## Open questions

- Should a template-free style be enough for the default house style, so that most callers never need XSL?

## Limits

- Data cannot change the structure, the order of parts or generated text. That still needs XSL from the caller.
- Wrapping an element for `roles` suits properties that are inherited or that apply to the whole element, such as fonts, colours, indents and spacing. It cannot change how the DocBook XSL stylesheets build the element inside.
- The interface is tied to the DocBook XSL stylesheets. It will not carry over to other stylesheets ([decision 0027](0027-docbook-xsl-and-fop-not-xsltng.md)).
