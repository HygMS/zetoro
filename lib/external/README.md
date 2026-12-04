# Vendored PDF libraries

- `pdfkit.min.mjs` bundles PDFKit 0.20.2's browser ESM build. PDF chart exports embed the project's IBM Plex Sans font. PDFKit is distributed under the MIT License: https://github.com/foliojs/pdfkit/blob/master/LICENSE
- `svg-to-pdfkit.min.mjs` bundles svg-to-pdfkit 0.1.8 as an ESM default export, with a small compatibility patch that preserves numeric SVG font weights for the PDF adapter. It is distributed under the MIT License: https://github.com/alafr/SVG-to-PDFKit/blob/master/LICENSE

These minified ESM files are runtime dependencies for both the browser and Bun CLI. The project intentionally does not install packages at runtime.

`IBMPlexSans-300.ttf` is the static weight-300 instance derived from `IBMPlexSans.var.ttf` for PDFKit, whose font subsetting does not preserve variable-font instances. PDF text conversion uses this light instance for SVG weight 100 to better match the rendered chart, and the variable font's default 400 instance for regular text. Both are IBM Plex Sans and are distributed under the SIL Open Font License.
