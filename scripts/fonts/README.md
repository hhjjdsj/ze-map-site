# Display font source

The lab prototype uses **ZE Display**, a glyph subset of Smiley Sans 2.0.1 (得意黑).

- Source: <https://github.com/atelier-anchor/smiley-sans/releases/tag/v2.0.1>
- License: SIL Open Font License 1.1. See `LICENSE-SmileySans.txt` and
  `public/fonts/ze-display/LICENSE.txt`.
- The full source font is kept here as `SmileySans-Oblique-2.0.1-full.woff2`; it
  is not shipped to browsers.
- The active web font is `public/fonts/ze-display/ZeDisplay.woff2`. It was
  subset and renamed **ZE Display** because "Smiley" is a Reserved Font Name
  under the OFL.

The subset was built from every character used in the lab prototype's `<h1>`,
`<h2>` and brand text, plus printable ASCII, so the page payload drops from
about 1.1 MB to about 117 KB. One heading character (晄) is not present in the
source font; it and any future glyph outside the subset fall back to Noto Sans SC.

When new labels/map titles add glyphs that must render in the display face,
regenerate the subset after a build from the lab HTML files (for example with
`fontTools.subset --text-file=... --flavor=woff2`) and keep the name table
renamed to ZE Display. The subset is intentionally generated from current
content; it is not a general-purpose Smiley Sans replacement.
