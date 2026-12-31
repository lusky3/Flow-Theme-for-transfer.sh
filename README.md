# Flow Theme for transfer.sh (a fork of transfer.sh-web)

[![CI](https://github.com/lusky3/Flow-Theme-for-transfer.sh/actions/workflows/ci.yml/badge.svg)](https://github.com/lusky3/Flow-Theme-for-transfer.sh/actions/workflows/ci.yml)
[![Release](https://github.com/lusky3/Flow-Theme-for-transfer.sh/actions/workflows/release.yml/badge.svg)](https://github.com/lusky3/Flow-Theme-for-transfer.sh/actions/workflows/release.yml)
[![GitHub release](https://img.shields.io/github/v/release/lusky3/Flow-Theme-for-transfer.sh)](https://github.com/lusky3/Flow-Theme-for-transfer.sh/releases)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Node.js](https://img.shields.io/badge/node-%5E22.22.2%20%7C%7C%20%5E24.15.0%20%7C%7C%20%3E%3D26-brightgreen)](https://nodejs.org/)
[![GitHub stars](https://img.shields.io/github/stars/lusky3/Flow-Theme-for-transfer.sh)](https://github.com/lusky3/Flow-Theme-for-transfer.sh/stargazers)

[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=vulnerabilities)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Reliability Rating](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=reliability_rating)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=coverage)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Lines of Code](https://sonarcloud.io/api/project_badges/measure?project=lusky3_transfer.sh-web&metric=ncloc)](https://sonarcloud.io/summary/new_code?id=lusky3_transfer.sh-web)
[![Known Vulnerabilities](https://snyk.io/test/github/lusky3/transfer.sh-web/badge.svg)](https://snyk.io/test/github/lusky3/transfer.sh-web)

Modern web frontend for [transfer.sh](https://github.com/dutchcoders/transfer.sh/) - easy file sharing from the command line.

**🌐 [View Live Demo - Flow Theme](https://lusky3.github.io/Flow-Theme-for-transfer.sh/)**

> **Flow** is also the name of the modern, beautiful GitHub Pages theme included with this project. See `docs/` for the showcase site.

## Screenshots

![Home Light](docs/screenshots/screenshot-light.png)

![Home Dark](docs/screenshots/screenshot-dark.png)

## Features

- Drag-and-drop file upload with progress indicators
- Expiry and download limit options for uploads, and what is left shown on the download page
- Optional password for uploads (server-side encryption), with in-browser decrypt on the download page
- Dark / Light / System theme support
- File previews (images, video, audio, code and config files with syntax highlighting, markdown, PDF, CSV and TSV tables, Jupyter notebooks, fonts, 3D models, Word and Excel files, and the file list of ZIP and TAR archives), recognised by content type or, when the server sends none, by file name
- Mobile responsive design
- CLI usage examples

## File previews

transfer.sh ignores the type you upload with and picks one from the file extension using the server's own type list, so the same file can arrive with a different type, or none, on different installs. The download page uses the type when it is specific and falls back to the file name when the type is empty, `application/octet-stream` or known to mislead (`.dart` and `.srt` files are often typed as something else).

- **Images, video and audio** by extension when there is no type, for example `.mov`, `.mkv`, `.avi`, `.m4v`, `.aac`, `.jxl`. When the browser cannot show or play a file (PSD in Chromium, AVI) or it fails to load, the page shows the "Preview not available" card with a short reason, and does not fetch the file again.
- **iPhone photos and TIFF images** (`.heic`, `.heif`, `.tif`, `.tiff`, up to 30 MB, by type or by name) use the same viewer as other images, with zoom and rotate. The file is fetched once. The browser is tried first, through a blob address, because some browsers show HEIC or TIFF themselves; if it cannot, the same bytes are decoded in a Web Worker (HEIC and HEIF by libheif-js, TIFF by [UTIF.js](https://github.com/photopea/UTIF.js) through utif2, MIT) and shown in that viewer. The format comes from the first bytes, not the name, and the rotation stored in the photo is applied once. A TIFF with several pages shows the first and says how many there are. A TIFF is shown only when it is a kind that was decoded and compared pixel for pixel with libtiff in the browser (8-bit RGB, RGBA, grey and palette, 1-bit, 16-bit RGB and grey, 8-bit CMYK; in strips and tiles; uncompressed, LZW, deflate with or without the predictor, PackBits, JPEG for 8-bit RGB, YCbCr and grey, and CCITT G4 for 1-bit; in both byte orders). Any other kind (zstd or WebP compression, separate colour planes, floating point, premultiplied transparency, CIE L*a*b* and the like) shows the card with its own reason, such as "this kind of TIFF (zstd compression) cannot be shown here", and is never drawn wrong or empty; a TIFF whose strips or tiles are not all in the file is damaged. Pictures over 50 megapixels (25 on a phone) are refused from their header, before any decoding, and decoded ones are shown at most 4096 pixels on the long side (2048 on a phone). The worker is stopped after 20 seconds, when the viewer closes and when it has finished. A damaged or too large photo shows the "Preview not available" card. The libraries load only when such a photo is opened.
- **Markdown** (`.md`, `.markdown`).
- **Source and text** as highlighted source: common languages, config files (`.env`, `.ini`, `.cfg`, `.properties`, `.toml`, `.tf`, `.proto`, `.graphql`), data and logs (`.jsonl`, `.csv`, `.tsv`, `.log`, `.srt`, `.gpx`), notebooks (`.ipynb`), documents such as `.tex` and `.adoc`, and dotfiles such as `.gitignore` and `.bashrc`. `.ts`, `.mts` and `.cts` files that the server types as video are shown as code up to 1 MB and as video above that.
- **PDF** files up to 25 MB, by type or by `.pdf` name, shown one page at a time with previous and next, page number and count, zoom and fit to width (keys: Page Up and Page Down, `+`, `-`, `0`). The file is fetched once and handed to [PDF.js](https://mozilla.github.io/pdf.js/) as bytes, so a file with a download limit uses one download. Scripts, forms and eval are off, only `http`, `https` and `mailto` links work (they open in a new tab), and text can be selected. A PDF with its own password, a damaged one or one over the limits shows the "Preview not available" card. PDF.js (Apache-2.0, legacy build, version pinned) loads only when a PDF is opened. Its worker, character maps, standard fonts, colour profiles and WebAssembly decoders ship in `scripts/pdfjs/` with their licences, about 3.8 MB of the build, 1.2 MB of it character maps; delete `scripts/pdfjs/cmaps/` if you do not need CJK and other non-Latin PDF fonts.
- **CSV and TSV** files (by `.csv` or `.tsv` name, up to the 1 MiB text limit) show as a table with a header row that stays in view, and a switch between Table and Source that does not fetch the file again. Quoted fields, doubled quotes, line breaks inside quotes, CRLF and a byte order mark are read, and comma, semicolon or tab separators are detected from the first rows. At most 1,000 rows and 100 columns are shown and the page says when there is more; very long cells are shortened. Every cell is plain text, never a link or HTML. A file that does not parse as a table (for example a quote that never closes) is shown as source. The table scrolls inside its own box, also with the arrow keys, and never makes the page wider.
- **Jupyter notebooks** (`.ipynb`, format 4, up to 10 MB because images are stored inside them) show Markdown cells with the page's Markdown renderer and DOMPurify, code cells coloured in the notebook's language, and text, error and PNG or JPEG outputs, with terminal colour codes removed. HTML, SVG and JavaScript outputs are never rendered: the plain-text version is shown, or a short note. A notebook sends no request to any other site: an image that points at another site is shown as a link, and only images attached to a cell or stored as PNG or JPEG data are drawn. Very long outputs are shortened, and at most 300 cells and 20 outputs per cell are shown, with a note. The shape of the JSON is never trusted; a file that is not a format 4 notebook is shown as JSON source when it is within the text limit, otherwise the "Preview not available" card.
- **Word (`.docx`) and Excel (`.xlsx`) files**, up to 10 MB, by type or by name (also when the server sends no type). The file is fetched once, unpacked and read in a Web Worker that is stopped after 20 seconds, when you leave and when it has finished. **Word** is turned into simple HTML by [mammoth](https://github.com/mwilliamson/mammoth.js) 1.13.1 (BSD-2-Clause) and always cleaned with DOMPurify (its own instance): headings, lists, tables, bold and italics, links and embedded PNG or JPEG pictures stay, and a line above says "Simplified preview: layout and fonts may differ". At most about 300,000 characters and 20,000 elements (a table of empty cells has no text and can still fill the page) are put on the page (the cut is made at the end and every open element is closed, and the page says how much there is), a document is cut to 200,000 XML elements before it is read, and at most 50 pictures and 6 MB of them. **Excel** is read by a small reader of the theme's own, not by SheetJS (the `xlsx` package on npm has two unfixed high-severity advisories): sheet names, shared and inline strings, numbers, booleans, errors, stored formula results (a formula is never calculated; one saved with no result, as openpyxl writes them, shows the formula, such as `=A1+B1`; a cell that shares a formula, `<f t="shared" si="0"/>`, shows the formula of the first cell moved to it, relative references moving and absolute ones staying, and `(formula)` when it cannot be moved correctly), hidden and very hidden sheets are left out and the page says how many, and dates and times by their number format, in the 1900 and the 1904 date system. Elapsed time (`[h]:mm`, format 46) keeps its whole hours, and percentages show as percentages; other number formats and styles are not shown, and a line above the sheet says so. Each sheet is a tab with the table used for CSV files, at most 1,000 rows and 100 columns each (the page says when there is more, and takes the row count from the sheet's own `dimension`, or says "more than 1,000 rows"), and only the open tab is on the page. A sheet is not unpacked past the rows that are shown, and pictures, charts and other parts that are not needed are not unpacked at all, so a 100,000 row sheet of 7 MB is shown. A merged range shows its text once, in its first cell. Safety: everything that is really unpacked is counted while it is unpacked and stops at 50 MB, and every part that is read is checked for a document type declaration, before mammoth is given anything (mammoth gets a new ZIP of only the files that were checked); XML is read with no entities at all and a file with a document type declaration is refused; linked pictures, templates and remote targets are ignored and nothing is requested from another site; only `http`, `https` and `mailto` links work, in a new tab with `rel="noopener noreferrer"`. Old `.doc` and `.xls`, macro files (`.docm`, `.xlsm`, or a file with a VBA project), PowerPoint and OpenDocument files keep the "Preview not available" card, and so does a password protected Office file, with that reason. The worker, mammoth and its licences (`scripts/office/LICENSES.txt`) load only when such a file is opened.
- **Fonts** (`.ttf`, `.otf`, `.woff`, `.woff2`, up to 10 MB, by type or by name; hosts often type `.otf` as an OpenDocument template, which is accepted too). The file is fetched once and given to the browser's `FontFace` under a random family name (`flow-preview-...`), so it cannot replace a font the page uses, and it is removed when the viewer closes. The page shows the alphabet, digits, punctuation, a sample sentence at six sizes and a box for your own text (200 characters at most). A font the browser rejects shows the "Preview not available" card. No library is used.
- **3D models** (`.stl`, `.obj` and `.glb`, up to 25 MB and 2 million triangles, by type or by name; a `.gltf` stays JSON source) are drawn with [three.js](https://threejs.org/) (MIT, version pinned), which loads only when such a file is opened, with its licence in `scripts/model/LICENSE.txt`. The model is fitted to the view under neutral light, with its triangle count and size under it. Rotate with a mouse drag, a sideways swipe or the arrow keys, zoom with the wheel, a pinch or `+` and `-`, reset with `0`; the buttons under the picture do the same and are labelled for screen readers. On a phone an up or down swipe scrolls the page, so it never gets stuck on the picture. It draws only when something changes, and frees the graphics memory when the viewer closes. **STL** (binary and text) and **OBJ** are parsed in a Web Worker with a 20 second limit, stopped on leaving and when done; the triangle count in an STL header is not believed, and an OBJ's `mtllib` is never read. **GLB** has its JSON checked before the loader gets it: required extensions that are not supported (Draco, Meshopt and Basis need a decoder that is not shipped), anything it names outside the file (textures, buffers), the number of nodes and meshes, at most 10,000 parts drawn in the whole scene (every primitive of every mesh, counted once for every reuse of the mesh: each part costs the page time on every redraw, however few pixels it covers; measured in Chromium on a software renderer, 10,000 parts spread out blocked the page for at most 0.4 seconds on a redraw and 10,000 piled up in one place for a little over a second, while 49,000 blocked it for 0.8 to 5 seconds and stacked scenes of 15,000 or more sometimes did not answer), the memory its accessors ask for, the triangles of the scene counted with every reuse of a mesh, and the number and pixels of embedded pictures. A file that fails a check, a browser without WebGL and a lost WebGL context all show the card, with the reason.
- **ZIP and TAR archives** show the names, sizes and dates of what is inside, with the number of entries and their total size. Nothing is unpacked or opened. ZIP covers `.zip .jar .apk .war .xpi .whl .cbz` (ZIP64, UTF-8 and old-style names, encrypted entries marked); TAR covers `.tar`, `.tar.gz` and `.tgz` (ustar prefixes, GNU and PAX long names); a plain `.gz` shows the name stored in its header. A ZIP date is the time stored in the file; TAR and gzip dates are Unix times and are shown in your local time zone, as archive programs do. Whether the data is gzipped is read from its first bytes, not from the name. A file with no download limit is read in a few small `Range` requests (a ZIP: its end, then its central directory, so a 2 GB archive needs a few kilobytes) or, for a TAR, as a stream that is cancelled when the list is done. A file with a download limit is listed from one full download, after you agree, up to 25 MB; above that the card is shown. A decrypted file is listed from memory. The page shows at most 5,000 entries, reads at most 10 MB of ZIP directory and 100 MB of decompressed TAR data, and gives up after 30 seconds; a TAR that hits a limit says its list is incomplete. Sizes in an archive are never trusted. Names are shown as plain text, and control characters and right-to-left overrides are written as code points (`[U+202E]`); names that would leave the folder (`../x`, `/x`) are marked. Needs `DecompressionStream` for gzip (all current browsers). Anything else that goes wrong shows the "Preview not available" card, and Download always works.
- **Unknown extensions** with no useful type are read once and shown as text only when the whole file, up to 1 MB, is valid UTF-8 without control bytes. Known binary extensions (archives, executables, documents, fonts) are never read.
- Colouring for 17 more languages (Ruby, Java, C#, PHP, Scala, Bash, PowerShell, SCSS, Less, TOML, Docker, Makefile, diff, INI, Lua, Perl, R) is loaded on demand from `scripts/`, together with the viewers themselves, so a page only downloads the code for the kind of file it shows. If a viewer fails to load or throws, the card is shown instead; if only a colouring grammar fails to load, the source stays on screen as plain text.

## Expiry and download limits

The upload area has an **Options** section (closed by default) with *Expires after (days)* and *Maximum downloads*. Leave a field empty for no limit. Only whole numbers of 1 or more are accepted; anything else shows an error and nothing is uploaded, because the server silently ignores other values. Options apply to files added after they are set, and each file in the upload list shows the limits it was sent with.

These set the `Max-Days` and `Max-Downloads` headers, the same as with curl:

```bash
curl -H "Max-Downloads: 1" -H "Max-Days: 5" --upload-file ./hello.txt https://transfer.sh/hello.txt
# what is left (HEAD does not count as a download)
curl -sI https://transfer.sh/<id>/hello.txt | grep -i '^x-remaining'
```

The download page reads `X-Remaining-Days` and `X-Remaining-Downloads` with one `HEAD` request and shows what is left. It reads them again after you press Download or ask for a preview, and says so clearly when the file is no longer available. A page view never uses up a download, and a limited file is not previewed until you ask for it.

The server can also delete files on its own schedule (`--purge-days`), so a file may disappear before the time you asked for.

## Passwords

The **Options** section also has an optional password. How it works, so you can decide whether it fits:

- The **server** encrypts the file (PGP, `X-Encrypt-Password`), so the server sees the password and the file while they are uploaded. This protects the stored file, not the upload. On a page that is not HTTPS the theme warns that both are sent unencrypted.
- The password is sent as UTF-8 bytes, so `curl -H "X-Decrypt-Password: ..."` with the same text works. Control characters and leading or trailing spaces are rejected, because HTTP strips them.
- It is never put in a URL, the copied link, storage or the console. Share it separately from the link.
- Links copied from the theme for these files end in `#encrypted`. The download page then asks for the password first and loads no preview. The hint is only a display aid and anyone can remove or add it: without it the page recognises PGP text when a preview loads anyway, and always offers "This file has a password" on `text/plain` files.
- To decrypt, the page sends the password with `fetch`, saves the result under the original file name and may preview it with the usual safe viewers. Decrypted HTML and SVG are never rendered. A wrong password makes the server return an error and still uses up one download of a limited file; the page says so before you submit.
- Known limitation: on Linux WebKit-based browsers, a password with non-ASCII characters set from the page may not match `curl -H "X-Decrypt-Password: ..."` with the same text, because those browsers re-encode header characters. The page itself can still decrypt such a file. Use an ASCII-only password if the file will be fetched with curl. Chromium and Firefox send the bytes unchanged. Safari on macOS has not been tested.
- The browser holds the whole file in memory, so the page decrypts files up to 50 MB and shows the `curl` command for larger ones.
- ZIP and TAR.GZ archives contain password-protected files as encrypted PGP text; the upload list says so.

```bash
curl -H "X-Encrypt-Password: my secret" --upload-file ./hello.txt https://transfer.sh/hello.txt
curl -H "X-Decrypt-Password: my secret" -o hello.txt https://transfer.sh/<id>/hello.txt
```

## Tech Stack

- React 19 + TypeScript 7
- Vite 8
- Tailwind CSS 4

## Development

```bash
# Install dependencies
npm install

# Start dev server (http://localhost:5173)
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# End-to-end test against a real transfer.sh binary (needs `npx playwright install chromium`; set `E2E_BROWSER=firefox` or `webkit` to run another browser)
npm run build && TRANSFERSH_BIN=/path/to/transfersh npm run test:e2e
```

## Testing with Docker

A `compose.yml` is included for testing with the transfer.sh backend:

```bash
npm run build
docker compose up
```

Then open <http://localhost:8080>

## Production Deployment

### Option 1: Docker with mounted dist

Build the frontend and mount it into the transfer.sh container:

```bash
npm run build
```

```yaml
# compose.yml
services:
  transfer:
    image: dutchcoders/transfer.sh:latest
    ports:
      - "8080:8080"
    volumes:
      - ./dist:/webapp:ro
      - /path/to/uploads:/uploads
    command:
      - --provider=local
      - --basedir=/uploads
      - --web-path=/webapp
```

### Option 2: Embed in Go binary

transfer.sh imports this theme as the Go module `github.com/dutchcoders/transfer.sh-web`
(its `go.mod` declares that path), and the theme's `bindata.go` embeds `dist/` with
`go:embed`. Build the frontend, then point your transfer.sh checkout at this directory:

```bash
npm run build                      # creates dist/, which bindata.go embeds
cd /path/to/transfer.sh            # a checkout of dutchcoders/transfer.sh
go mod edit -replace github.com/dutchcoders/transfer.sh-web=/path/to/Flow-Theme-for-transfer.sh
go build -o transfersh .
./transfersh --provider local --basedir /uploads   # no --web-path needed
```

There is no `go generate` step. `dist/` must exist when you run `go build`.

## Go Template Variables

The frontend uses Go template variables passed via `window.__CONFIG__`:

| Variable              | Description                              |
| --------------------- | ---------------------------------------- |
| `{{.WebAddress}}`     | Base URL (e.g., `https://transfer.sh/`)  |
| `{{.Hostname}}`       | Server hostname                          |
| `{{.GAKey}}`          | Google Analytics key (optional)          |
| `{{.EmailContact}}`   | Contact email (optional)                 |
| `{{.MaxUploadSize}}`  | Upload size limit (optional)             |
| `{{.PurgeTime}}`      | File retention period (optional)         |

## Build Output

The build outputs to `dist/` with this structure:

```text
dist/
├── index.html
├── download.html
├── download-{image,video,audio,code,markdown}.html
├── 404.html
├── robots.txt
├── scripts/          # JS bundles
└── styles/           # CSS bundles
```

Assets are placed in `scripts/` and `styles/` directories to match the paths served by the transfer.sh backend.

## Third-party components

- **libheif-js 1.23.7** (LGPL-3.0), source: <https://github.com/catdad-experiments/libheif-js/tree/v1.23.7>. `libheif.wasm` also contains **libheif** 1.23.x (LGPL-3.0, <https://github.com/strukturag/libheif>; the package says its major and minor version follow libheif, and names the exact release in its [install script](https://github.com/catdad-experiments/libheif-js/blob/v1.23.7/scripts/install.js)) and **libde265** 1.0.15 (LGPL-3.0, the HEVC decoder, <https://github.com/strukturag/libde265/releases/tag/v1.0.15>, the version the WASM file reports). It decodes HEIC and HEIF photos. It is not merged into the theme: the unmodified `libheif.js` and `libheif.wasm` ship as files of their own in `scripts/libheif/`, with the licence texts (`LICENSE`, `LICENSE-libheif`) and a `NOTICE.txt`, and the photo worker loads them by address when a HEIC photo is opened. To use another build of the library, replace those two files; nothing else has to change. The release archive (`dist/`) contains all of them. The rest of the theme stays Apache-2.0.
- **PDF.js** (Apache-2.0), see the PDF entry above, and **utif2** (MIT, bundled in the photo worker).
- **three.js 0.188.0** (MIT, <https://github.com/mrdoob/three.js>) draws 3D models, bundled in the model viewer (and its glTF loader, loaded for GLB files only). Its licence ships in `scripts/model/LICENSE.txt`.
- **mammoth 1.13.1** (BSD-2-Clause, <https://github.com/mwilliamson/mammoth.js>) turns Word files into HTML, bundled in the Word worker with the packages it uses (`@xmldom/xmldom`, `base64-js`, `dingbat-to-unicode`, `jszip` (MIT or GPL-3.0-or-later, used under MIT) with the `pako` and other small libraries inside its script, `lop`, `option`, `underscore`, `xmlbuilder`). Their licence texts ship in `scripts/office/LICENSES.txt`.
- **Every other npm package in the scripts and workers** (React, React DOM, scheduler, DOMPurify, lucide-react, clsx, prismjs, prism-react-renderer, utif2, pako and the two Fontsource fonts, Inter and JetBrains Mono) has its licence text in `scripts/LICENSES.txt`. The list is made at build time from the modules Vite really bundled, in the page and in each worker, and a package with no licence text fails the build, so a new dependency cannot ship without its licence. DOMPurify is dual licensed (Apache-2.0 or MPL-2.0) and is used under Apache-2.0. The licences of PDF.js, libheif-js, three.js and mammoth stay in their own files, as above.

## License

Apache-2.0, see [LICENSE](LICENSE).

## AI Usage Disclaimer

Portions of this codebase were generated with the assistance of Large Language Models (LLMs). All AI-generated code has been reviewed and tested to ensure quality and correctness.
