# 0022: Read text encodings correctly and refuse quirks mode

- **Status:** Accepted (refuse rather than replace characters; refuse quirks mode unless the job allows it); Implemented (details)
- **Date:** 2026-12-02

## Context

Documents are often made by other tools, such as XSLT processors. Two output settings changed what was printed without any error:

- Sheetfed told Chromium that every HTML, CSS and JavaScript file was UTF-8. An HTML file in ISO-8859-1 that declared its encoding still printed `Café` as `Caf�`. Job scripts were also read as UTF-8 without a check. The missing-character check ([0021](0021-missing-characters-and-unsupported-features.md)) cannot see this, because `�` is a real character.
- A document without a doctype, such as XSLT output with `method="xml"`, is laid out in quirks mode. Tables then ignore the page's font size, some spacing changes and some invalid CSS is accepted.

## Decision

**Encodings:** use a byte order mark if there is one. For HTML, otherwise use the encoding declared by `<meta charset>`, `<meta http-equiv="Content-Type">` or an XML declaration. Otherwise, text must be UTF-8. Decode the whole file in that encoding before Chromium reads it, and **refuse the file** if it is not valid, if it declares an encoding browsers do not support, or if it declares two different encodings. Do not guess an encoding, because a wrong guess silently changes characters.

**Quirks mode:** refuse a document that Chromium lays out in quirks mode, name its doctype and say how to fix it. The job can allow it with `"allowQuirksMode": true`, because older generated documents often cannot be changed. Allow limited quirks mode, which only changes line heights around images in table cells.

Both belong in the core, because they decide how every document is read and laid out.

## Evidence

- Saxon-HE 12.9 output was published five ways: HTML in UTF-8 and ISO-8859-1, indented HTML, XML without a doctype and XHTML. Before this change, the ISO-8859-1 output printed `Caf�` with no error, and the XML output was laid out in quirks mode with no error. After it, the ISO-8859-1 output prints correctly, the same file without its declaration is refused, and the XML output is refused until a doctype is added or quirks mode is allowed. Indenting did not add spaces between inline elements.
- By the HTML standard's doctype rules, 18 of 60 real HTML files from 40 packages would be laid out in quirks mode, 17 in limited quirks mode and 25 in standards mode. These were not loaded in Chromium for this count. Most of the quirks files are old generated documentation, so quirks mode can be allowed rather than always refused.
- The tests cover declared and undeclared encodings, UTF-16 with a byte order mark, comments that contain a declaration, unsupported and conflicting declarations, stylesheets, scripts, both quirks doctypes, limited quirks mode and the job setting.

## Limits

- A file that declares the wrong encoding but is still valid in it cannot be detected. For example, UTF-8 text declared as `windows-1252` prints `CafÃ©`. Single-byte encodings accept almost any bytes.
- The declaration is found with a simple search of the first 1,024 bytes, not the full rules browsers use. Sheetfed sends the encoding it finds to Chromium, so the two always agree, but a declaration that only a browser would find is not used.
- Only the main document's mode is checked, not frames inside it.
