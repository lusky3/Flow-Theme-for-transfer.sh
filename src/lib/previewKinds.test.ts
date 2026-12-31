import { describe, it, expect } from 'vitest';
import {
  MAX_TEXT_PREVIEW_BYTES,
  archiveFamily,
  resolvePreviewKind,
  shouldSniffText,
} from './preview';
import type { PreviewKind } from './preview';

type Row = [filename: string, contentType: string, kind: PreviewKind];

const kindOf = (filename: string, contentType: string, contentLength = '100') =>
  resolvePreviewKind({ filename, contentType, contentLength });

function check(rows: Row[]) {
  it.each(rows)('%s with type %j is %s', (filename, contentType, kind) => {
    expect(kindOf(filename, contentType)).toBe(kind);
  });
}

describe('archives', () => {
  check([
    ['a.zip', 'application/zip', 'archive'],
    ['a.jar', 'application/java-archive', 'archive'],
    ['a.apk', 'application/vnd.android.package-archive', 'archive'],
    ['a.war', '', 'archive'],
    ['a.xpi', 'application/octet-stream', 'archive'],
    ['a.whl', 'application/octet-stream', 'archive'],
    ['a.cbz', 'application/vnd.comicbook+zip', 'archive'],
    ['a.tar', 'application/x-tar', 'archive'],
    ['a.tar.gz', 'application/gzip', 'archive'],
    ['a.TGZ', '', 'archive'],
    ['a.gz', 'application/x-gzip', 'archive'],
    ['a.7z', 'application/x-7z-compressed', 'generic'],
    ['a.tar.xz', '', 'generic'],
  ]);

  it('says how each name is read', () => {
    expect(archiveFamily('a.JAR')).toBe('zip');
    expect(archiveFamily('a.tar.gz')).toBe('tar');
    expect(archiveFamily('a.txt')).toBeNull();
  });
});

describe('font kind', () => {
  check([
    ['a.ttf', 'font/ttf', 'font'],
    ['a.otf', 'font/otf', 'font'],
    ['a.woff', 'font/woff', 'font'],
    ['a.woff2', 'font/woff2', 'font'],
    ['a.ttf', 'application/x-font-ttf', 'font'],
    ['a.woff', 'application/font-woff', 'font'],
    ['a.otf', 'application/vnd.ms-opentype', 'font'],
    ['a.otf', 'application/vnd.oasis.opendocument.formula-template', 'font'],
    ['a.woff2', 'application/font-woff2', 'font'],
    ['a.woff', 'application/x-font-woff', 'font'],
    ['a.dat', 'application/vnd.oasis.opendocument.formula-template', 'generic'],
    ['a.TTF', '', 'font'],
    ['a.woff2', 'application/octet-stream', 'font'],
    ['a.bin', 'font/woff2', 'font'],
    ['a.ttf', 'text/plain', 'code'],
    ['a.eot', 'application/vnd.ms-fontobject', 'generic'],
  ]);
});

describe('model kind', () => {
  check([
    ['a.stl', 'model/stl', 'model'],
    ['a.stl', 'application/sla', 'model'],
    ['a.stl', 'application/vnd.ms-pki.stl', 'model'],
    ['a.STL', '', 'model'],
    ['a.obj', 'model/obj', 'model'],
    ['a.obj', 'application/x-tgif', 'model'],
    ['a.obj', 'application/octet-stream', 'model'],
    ['a.glb', 'model/gltf-binary', 'model'],
    ['a.glb', 'application/octet-stream', 'model'],
    ['a.obj', 'text/plain', 'code'],
    ['a.gltf', 'model/gltf+json', 'code'],
    ['a.gltf', '', 'code'],
    ['a.gltf', 'application/octet-stream', 'code'],
    ['a.mts', 'model/vnd.mts', 'code'],
  ]);
});

describe('photo kind', () => {
  check([
    ['IMG_1.HEIC', 'image/heic', 'photo'],
    ['a.heif', 'image/heif', 'photo'],
    ['a.bin', 'image/heic-sequence', 'photo'],
    ['a.dat', 'image/tiff', 'photo'],
    ['a.tif', 'image/tiff', 'photo'],
    ['a.tiff', 'application/octet-stream', 'photo'],
    ['a.tif', 'image/x-tiff', 'photo'],
    ['a.heic', 'image/jpeg', 'photo'],
    ['a.heic', 'text/plain', 'code'],
    ['a.png', 'image/png', 'image'],
    ['a.jpg', '', 'image'],
  ]);
});

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Word and Excel kinds', () => {
  check([
    ['a.docx', DOCX, 'word'],
    ['report', DOCX, 'word'],
    ['a.docx', '', 'word'],
    ['A.DOCX', 'application/octet-stream', 'word'],
    ['a.docx', 'application/zip', 'word'],
    ['a.docx', 'application/x-zip-compressed', 'word'],
    ['a.xlsx', XLSX, 'sheet'],
    ['data', XLSX, 'sheet'],
    ['a.xlsx', '', 'sheet'],
    ['a.xlsx', 'application/zip', 'sheet'],
    ['a.xlsx', 'application/vnd.ms-excel', 'generic'],
    ['a.doc', 'application/msword', 'generic'],
    ['a.doc', DOCX, 'generic'],
    ['a.xls', '', 'generic'],
    ['a.xls', XLSX, 'generic'],
    ['a.docm', 'application/vnd.ms-word.document.macroEnabled.12', 'generic'],
    ['a.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12', 'generic'],
    ['a.xlsb', '', 'generic'],
    ['a.pptx', '', 'generic'],
    ['a.odt', 'application/vnd.oasis.opendocument.text', 'generic'],
    ['a.docx', 'text/plain', 'code'],
    ['a.zip', 'application/zip', 'archive'],
  ]);

  it('is never sniffed as text', () => {
    expect(shouldSniffText({ filename: 'a.docx', contentType: '' } as never)).toBe(false);
  });
});

describe('kind from file name when the server sends no type', () => {
  // A server with no type list: these arrive with an empty type.
  check([
    ['clip.mov', '', 'video'],
    ['clip.mkv', '', 'video'],
    ['clip.avi', '', 'video'],
    ['clip.m4v', '', 'video'],
    ['song.aac', '', 'audio'],
    ['photo.heic', '', 'photo'],
    ['photo.jxl', '', 'image'],
    ['scan.tiff', '', 'photo'],
    ['table.tsv', '', 'table'],
    ['table.csv', '', 'table'],
    ['Table.CSV', 'text/csv', 'table'],
    ['notes.md', '', 'markdown'],
    ['clip.MOV', 'application/octet-stream', 'video'],
    ['clip.mov', 'binary/octet-stream', 'video'],
  ]);
});

describe('kind for the official Docker image type list', () => {
  // The image knows few types, so these arrive empty and need their name.
  check([
    ['book.ipynb', '', 'notebook'],
    ['track.gpx', '', 'code'],
    ['paper.tex', '', 'code'],
    ['build.gradle', '', 'code'],
    ['app.ex', '', 'code'],
    ['Main.hs', '', 'code'],
  ]);
});

describe('kind on every setup', () => {
  check([
    ['.env', '', 'code'],
    ['.gitignore', '', 'code'],
    ['data.jsonl', '', 'code'],
    ['movie.srt', '', 'code'],
    ['movie.srt', 'application/x-subrip', 'code'],
    ['main.tf', '', 'code'],
    ['api.proto', '', 'code'],
    ['schema.graphql', '', 'code'],
    ['app.properties', '', 'code'],
    ['app.cfg', '', 'code'],
    ['guide.adoc', '', 'code'],
    ['main.dart', '', 'code'],
    ['main.dart', 'application/vnd.dart', 'code'],
    ['.bashrc', '', 'code'],
    ['Dockerfile', '', 'code'],
    ['Makefile', 'application/octet-stream', 'code'],
  ]);
});

describe('a specific type wins over the name', () => {
  check([
    ['clip.mov', 'video/quicktime', 'video'],
    ['photo.png', 'image/png', 'image'],
    ['song.mp3', 'audio/mpeg', 'audio'],
    ['readme.txt', 'text/plain', 'code'],
    ['doc.pdf', 'application/pdf', 'pdf'],
    ['archive.zip', 'application/zip', 'archive'],
    ['notes.mov', 'text/plain', 'code'],
    ['clip.mp4', 'application/pdf', 'pdf'],
    ['photo.png', 'application/zip', 'generic'],
    ['mystery.bin', '', 'generic'],
  ]);
});

describe('TypeScript files typed as transport streams', () => {
  it.each(['a.ts', 'a.mts', 'a.cts'])('%s is code up to the cap and video above it', (name) => {
    expect(kindOf(name, 'video/mp2t', String(MAX_TEXT_PREVIEW_BYTES))).toBe('code');
    expect(kindOf(name, 'video/mp2t', String(MAX_TEXT_PREVIEW_BYTES + 1))).toBe('video');
  });

  it('keeps a transport stream with another name a video', () => {
    expect(kindOf('clip.m2ts', 'video/mp2t', '1')).toBe('video');
    expect(kindOf('clip.mpg', 'video/mpeg')).toBe('video');
  });

  it('treats a missing length as small', () => {
    expect(resolvePreviewKind({ filename: 'a.ts', contentType: 'video/mp2t' })).toBe('code');
  });

  it('is plain code with no type', () => {
    expect(kindOf('a.ts', '')).toBe('code');
    expect(kindOf('a.mts', '')).toBe('code');
  });
});

const sniff = (filename: string, contentType: string) => shouldSniffText({ filename, contentType });

describe('sniffing unknown extensions', () => {
  it('sniffs an unknown extension with an unknown type', () => {
    expect(sniff('data.xyz', '')).toBe(true);
    expect(sniff('data.xyz', 'application/octet-stream')).toBe(true);
    expect(sniff('data.xyz', 'application/x-subrip')).toBe(true);
    expect(sniff('NOTES', '')).toBe(true);
  });

  it('does not sniff what is known', () => {
    expect(sniff('data.xyz', 'application/zip')).toBe(false);
    expect(sniff('a.py', '')).toBe(false);
    expect(sniff('a.mov', '')).toBe(false);
  });

  it.each(['a.zip', 'a.tar', 'a.gz', 'a.exe', 'a.pdf', 'a.docx', 'a.woff2', 'a.sqlite', 'a.iso'])(
    'does not sniff the binary file %s',
    (name) => {
      expect(sniff(name, '')).toBe(false);
      expect(sniff(name, 'application/octet-stream')).toBe(false);
    }
  );
});

describe('.ts, .mts and .cts under the types hosts give them', () => {
  const types = ['video/mp2t', 'text/vnd.trolltech.linguist', '', 'application/octet-stream'];
  describe.each(types)('with type %j', (type) => {
    it.each(['a.ts', 'a.mts', 'a.cts', 'A.TS'])(
      '%s is code up to the cap and video above it',
      (name) => {
        expect(kindOf(name, type, String(MAX_TEXT_PREVIEW_BYTES))).toBe('code');
        expect(kindOf(name, type, String(MAX_TEXT_PREVIEW_BYTES + 1))).toBe('video');
      }
    );
  });

  it('applies the rule to .mts typed model/vnd.mts', () => {
    expect(kindOf('a.mts', 'model/vnd.mts', String(MAX_TEXT_PREVIEW_BYTES))).toBe('code');
    expect(kindOf('a.mts', 'model/vnd.mts', String(MAX_TEXT_PREVIEW_BYTES + 1))).toBe('video');
  });

  it('keeps other text types and other names as they were', () => {
    expect(kindOf('a.ts', 'text/plain', String(MAX_TEXT_PREVIEW_BYTES + 1))).toBe('code');
    expect(kindOf('a.js', 'text/vnd.trolltech.linguist', String(MAX_TEXT_PREVIEW_BYTES + 1))).toBe(
      'code'
    );
  });
});

describe('PDF files', () => {
  const kind = (filename: string, contentType: string) =>
    resolvePreviewKind({ filename, contentType, previewType: undefined });

  it.each(['application/pdf', 'application/pdf; charset=binary', 'application/x-pdf'])(
    'is recognised by type %j',
    (type) => {
      expect(kind('anything.bin', type)).toBe('pdf');
    }
  );

  it.each(['', 'application/octet-stream', 'binary/octet-stream'])(
    'is recognised by name when the type is %j',
    (type) => {
      expect(kind('report.pdf', type)).toBe('pdf');
      expect(kind('REPORT.PDF', type)).toBe('pdf');
    }
  );

  it('is not a PDF by name when the type says something else', () => {
    expect(kind('notes.pdf', 'text/plain')).toBe('code');
    expect(kind('picture.pdf', 'image/png')).toBe('image');
  });

  it('is never sniffed as text', () => {
    expect(shouldSniffText({ filename: 'a.pdf', contentType: '', previewType: undefined })).toBe(
      false
    );
  });
});
