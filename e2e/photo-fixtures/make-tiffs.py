"""Makes the TIFF fixtures of e2e/photos-tiff.e2e.mjs and their expected pixels.

Needs numpy, pillow, tifffile and imagecodecs (a temporary virtual environment will do):

    python make-tiffs.py

Every picture is 37 x 29, so that the last strip is shorter than the others (rows per strip 8) and
the last tiles (16 x 16) are padded. The expected pixels (`expected/<picture>.rgba`) are what libtiff
decodes from the uncompressed file of that picture, as RGBA; each other file of the picture is
checked against libtiff here, so a fixture that libtiff reads differently stops this script. The
JPEG files are lossy: their expected pixels are what libtiff decodes from that very file.
"""

import io
import json
import struct
import sys
from pathlib import Path

import imagecodecs
import numpy as np
import tifffile
from PIL import Image

W, H = 37, 29
OUT = Path(__file__).parent / "tiff"
(OUT / "expected").mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:H, 0:W]


def detailed(channels, high=255):
    """A picture with a ramp, some noise and two blocks, so that a wrong pixel changes the result."""
    base = rng.integers(0, high + 1, size=(H, W, channels))
    ramp = (xx * 5 + yy * 3)[..., None] * (high + 1) // 256
    out = (base // 4 + ramp) % (high + 1)
    out[2:9, 2:11] = [high, 0, 0, 0][:channels] if channels >= 3 else high
    out[20:28, 25:36] = [high, high, 0, 0][:channels] if channels >= 3 else 0
    return out


def smooth(channels, width=W, height=H):
    y, x = np.mgrid[0:height, 0:width]
    ramp = np.stack([x * 6 + 20, y * 7 + 20, 255 - x * 3 - y * 2, 140 + 0 * x], axis=-1)
    return np.clip(ramp[..., :channels], 0, 255)


pictures = {}
pictures["rgb8"] = detailed(3).astype(np.uint8)
rgba = detailed(4).astype(np.uint8)
rgba[..., 3] = np.where((xx + yy) % 5 == 0, 0, 255)
rgba[..., 3][10:14, 12:20] = 128
pictures["rgba8"] = rgba
pictures["grey8"] = detailed(1)[..., 0].astype(np.uint8)
pictures["rgb16"] = (detailed(3, 255).astype(np.uint16) * 257 + rng.integers(0, 3, (H, W, 3))).astype(np.uint16)
pictures["grey16"] = (detailed(1, 255)[..., 0].astype(np.uint16) * 257 + 5).astype(np.uint16)
pictures["cmyk8"] = detailed(4).astype(np.uint8)
pictures["bilevel"] = (detailed(1)[..., 0] > 127).astype(bool)
pictures["pal8"] = (detailed(1)[..., 0] % 200).astype(np.uint8)
pictures["rgb8s"] = smooth(3).astype(np.uint8)
pictures["grey8s"] = smooth(1)[..., 0].astype(np.uint8)
# JPEG tiles on a size that fills them: an edge tile is padded by the writer with a hard edge, and
# decoders upsample the colour next to a hard edge differently, which is no fault of the assembly
pictures["rgb8t"] = smooth(3, 32, 48).astype(np.uint8)
pictures["grey8t"] = smooth(1, 32, 48)[..., 0].astype(np.uint8)

PALETTE8 = (rng.integers(0, 65536, size=(3, 256))).astype(np.uint16)


def kwargs_for(picture):
    return {
        "rgb8": dict(photometric="rgb"),
        "rgba8": dict(photometric="rgb", extrasamples=["unassalpha"]),
        "grey8": dict(photometric="minisblack"),
        "grey8w": dict(photometric="miniswhite"),
        "rgb16": dict(photometric="rgb"),
        "grey16": dict(photometric="minisblack"),
        "cmyk8": dict(photometric="separated"),
        "bilevel": dict(photometric="minisblack"),
        "bilevelw": dict(photometric="miniswhite"),
        "pal8": dict(photometric="palette", colormap=PALETTE8),
    }.get(picture, {})


def libtiff_rgba(data: bytes) -> np.ndarray:
    """What libtiff decodes from a file, as RGBA, with libtiff's own colour conversion."""
    from PIL import features

    assert features.check("libtiff")
    image = Image.open(io.BytesIO(data))
    return np.asarray(image.convert("RGBA"))


def libtiff_rgba_16(data: bytes) -> np.ndarray:
    """16-bit pictures: Pillow cannot read 16-bit RGB, imagecodecs calls libtiff itself."""
    raw = imagecodecs.tiff_decode(data)
    raw = np.asarray(raw)
    if raw.ndim == 2:
        raw = raw[..., None]
    high = (raw >> 8).astype(np.uint8)
    if high.shape[-1] == 1:
        high = np.repeat(high, 3, axis=-1)
    alpha = np.full((H, W, 1), 255, np.uint8)
    return np.concatenate([high[..., :3], alpha], axis=-1)


manifest = {"shown": [], "refused": []}
expected_done = {}


def reference(group, data, kind):
    if kind in ("rgb16", "grey16"):
        return libtiff_rgba_16(data)
    return libtiff_rgba(data)


def save(name, data, group, tol=0, own_expected=False):
    (OUT / f"{name}.tif").write_bytes(data)
    rgba = reference(group, data, group)
    key = name if own_expected else group
    if own_expected:
        (OUT / "expected" / f"{key}.rgba").write_bytes(rgba.tobytes())
    elif key not in expected_done:
        expected_done[key] = rgba
        (OUT / "expected" / f"{key}.rgba").write_bytes(rgba.tobytes())
    else:
        diff = int(np.abs(rgba.astype(int) - expected_done[key].astype(int)).max())
        if diff > tol:
            sys.exit(f"{name}: libtiff differs from the first file of {group} by {diff}")
    manifest["shown"].append(
        {
            "file": f"{name}.tif",
            "expected": key,
            "width": int(rgba.shape[1]),
            "height": int(rgba.shape[0]),
            "tolerance": tol,
            "alpha": group == "rgba8",
        }
    )


def write(picture, group, name, byteorder, layout, comp, predictor=False, own=False, tol=0, extra=None):
    buffer = io.BytesIO()
    options = dict(
        byteorder=byteorder,
        compression=None if comp == "none" else comp,
        predictor=predictor or None,
        **kwargs_for(group),
    )
    if layout == "strips":
        options["rowsperstrip"] = 8
    else:
        options["tile"] = (16, 16)
    options.update(extra or {})
    options = {k: v for k, v in options.items() if v is not None}
    tifffile.imwrite(buffer, pictures[picture], **options)
    save(name, buffer.getvalue(), group, tol, own)


LOSSLESS = [("none", "none"), ("lzw", "lzw"), ("deflate8", 8), ("deflate32946", 32946), ("packbits", "packbits")]
for order, tag in (("<", "le"), (">", "be")):
    for layout in ("strips", "tiles"):
        for label, comp in LOSSLESS:
            for name in ("rgb8", "rgba8", "grey8", "pal8", "cmyk8"):
                if name in ("pal8", "cmyk8", "grey8") and tag == "be" and layout == "tiles":
                    continue
                write(name, name, f"{name}-{layout}-{label}-{tag}", order, layout, comp)
        for label, comp in (("lzw", "lzw"), ("deflate8", 8), ("deflate32946", 32946)):
            for name in ("rgb8", "grey8"):
                write(name, name, f"{name}-{layout}-{label}-pred-{tag}", order, layout, comp, predictor=True)
        for label, comp in (("none", "none"), ("lzw", "lzw"), ("deflate8", 8), ("packbits", "packbits")):
            for name in ("rgb16", "grey16"):
                write(name, name, f"{name}-{layout}-{label}-{tag}", order, layout, comp)
        for label, comp in (("lzw", "lzw"), ("deflate8", 8), ("deflate32946", 32946)):
            for name in ("rgb16", "grey16"):
                write(name, name, f"{name}-{layout}-{label}-pred-{tag}", order, layout, comp, predictor=True)
    write("grey8", "grey8w", f"grey8w-strips-none-{tag}", order, "strips", "none")
    # JPEG: lossy, so the expected pixels are libtiff's decoding of the very file
    for layout in ("strips", "tiles"):
        names = ("rgb8s", "grey8s") if layout == "strips" else ("rgb8t", "grey8t")
        for name, extra in ((names[0], {}), (names[0], {"photometric": "ycbcr"}), (names[1], {})):
            tagname = name + ("-ycbcr" if extra else "")
            group = "rgb8" if name.startswith("rgb") else "grey8"
            write(name, group, f"{tagname}-{layout}-jpeg-{tag}", order, layout, "jpeg", own=True, tol=12, extra=extra)


# bilevel: Pillow writes it with libtiff (LZW, PackBits, deflate, CCITT G4); the byte order is
# little endian, and the big endian copies are made by rewriting the directory
def bilevel_file(white_is_zero, compression):
    image = Image.fromarray(pictures["bilevel"].astype(np.uint8) * 255).convert("1")
    buffer = io.BytesIO()
    options = dict(compression=compression)
    if white_is_zero:
        options["tiffinfo"] = {262: 0}
    image.save(buffer, format="TIFF", **options)
    return buffer.getvalue()


TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8}
TYPE_FMT = {1: "B", 2: "B", 3: "H", 4: "I", 6: "b", 7: "B", 8: "h", 9: "i", 11: "f", 12: "d"}


def big_endian(data: bytes) -> bytes:
    """The same TIFF with a big endian header and directory; strips of bilevel data are bytes."""
    assert data[:2] == b"II"
    (ifd,) = struct.unpack_from("<I", data, 4)
    (count,) = struct.unpack_from("<H", data, ifd)
    entries = []
    for i in range(count):
        tag, typ, n = struct.unpack_from("<HHI", data, ifd + 2 + i * 12)
        size = TYPE_SIZE[typ] * n
        at = ifd + 10 + i * 12
        if size <= 4:
            values = data[at : at + size]
        else:
            (off,) = struct.unpack_from("<I", data, at)
            values = data[off : off + size]
        entries.append((tag, typ, n, values))
    # keep the pixel data where it is: copy the whole old file as the body, and put a new directory after it
    out = bytearray(data)
    out[0:2] = b"MM"
    out[2:4] = b"\x00\x2a"
    pos = len(out)
    pos += pos & 1
    out += b"\x00" * (pos - len(out))
    ifd_new = pos
    tail = bytearray()
    ifd_bytes = bytearray(struct.pack(">H", count))
    area = ifd_new + 2 + count * 12 + 4
    for tag, typ, n, values in entries:
        if typ in TYPE_FMT and TYPE_SIZE[typ] > 1:
            vals = struct.unpack("<" + TYPE_FMT[typ] * n, values)
            values = struct.pack(">" + TYPE_FMT[typ] * n, *vals)
        elif typ in (5, 10):
            vals = struct.unpack("<" + ("I" if typ == 5 else "i") * (2 * n), values)
            values = struct.pack(">" + ("I" if typ == 5 else "i") * (2 * n), *vals)
        if len(values) <= 4:
            field = values.ljust(4, b"\x00")
        else:
            field = struct.pack(">I", area + len(tail))
            tail += values + (b"\x00" if len(values) & 1 else b"")
        ifd_bytes += struct.pack(">HHI", tag, typ, n) + field
    ifd_bytes += struct.pack(">I", 0)
    out += ifd_bytes + tail
    out[4:8] = struct.pack(">I", ifd_new)
    return bytes(out)


for white_is_zero in (False, True):
    group = "bilevelw" if white_is_zero else "bilevel"
    for label, comp in (("none", None), ("lzw", "tiff_lzw"), ("packbits", "packbits"), ("deflate8", "tiff_adobe_deflate"), ("deflate32946", "tiff_deflate"), ("g4", "group4")):
        data = bilevel_file(white_is_zero, comp)
        save(f"{group}-{label}-le", data, group)
        save(f"{group}-{label}-be", big_endian(data), group)


def handmade_deflate(padded=True, cut=False):
    """8-bit RGB in strips of 8 rows, deflate, written by hand: the last strip holds all 8 rows when
    `padded`, as some writers store it, so it unpacks to more than the 5 rows that are left."""
    import zlib

    pixels = pictures["rgb8"]
    row = W * 3
    rps = 8
    strips = []
    for top in range(0, H, rps):
        raw = pixels[top : top + rps].tobytes()
        if padded and len(raw) < rps * row:
            raw += bytes(rps * row - len(raw))
        strips.append(zlib.compress(raw))
    count = len(strips)
    entries = 10
    ifd_size = 2 + entries * 12 + 4
    bits_at = 8 + ifd_size
    offsets_at = bits_at + 6
    counts_at = offsets_at + 4 * count
    data_at = counts_at + 4 * count
    offsets = []
    at = data_at
    for strip in strips:
        offsets.append(at)
        at += len(strip)

    def entry(tag, typ, n, value):
        return struct.pack("<HHII", tag, typ, n, value)

    ifd = struct.pack("<H", entries)
    ifd += entry(256, 3, 1, W) + entry(257, 3, 1, H) + entry(258, 3, 3, bits_at)
    ifd += entry(259, 3, 1, 8) + entry(262, 3, 1, 2) + entry(273, 4, count, offsets_at)
    ifd += entry(277, 3, 1, 3) + entry(278, 3, 1, rps) + entry(279, 4, count, counts_at)
    ifd += entry(284, 3, 1, 1) + struct.pack("<I", 0)
    body = b"II*\x00\x08\x00\x00\x00" + ifd + struct.pack("<HHH", 8, 8, 8)
    body += struct.pack(f"<{count}I", *offsets) + struct.pack(f"<{count}I", *(len(x) for x in strips))
    body += b"".join(strips)
    return body[: len(body) - len(strips[-1]) // 2] if cut else body


data = handmade_deflate()
save("rgb8-strips-deflate8-padded-last-le", data, "rgb8")
cut = handmade_deflate(cut=True)


# kinds that must be refused, with the reason the viewer gives
def refused(name, data, reason):
    (OUT / f"{name}.tif").write_bytes(data)
    manifest["refused"].append({"file": f"{name}.tif", "reason": reason})


def tifffile_bytes(array, **options):
    buffer = io.BytesIO()
    tifffile.imwrite(buffer, array, **options)
    return buffer.getvalue()


refused("planar", tifffile_bytes(pictures["rgb8"], photometric="rgb", planarconfig="separate", rowsperstrip=8), "separate colour planes")
refused("zstd", tifffile_bytes(pictures["rgb8"], photometric="rgb", compression="zstd"), "zstd compression")
refused("webp", tifffile_bytes(pictures["rgb8"], photometric="rgb", compression="webp"), "WebP compression")
refused("lzma", tifffile_bytes(pictures["rgb8"], photometric="rgb", compression="lzma"), "LZMA compression")
refused("float32", tifffile_bytes(pictures["rgb8"].astype(np.float32) / 255, photometric="rgb"), "floating point")
refused("int16", tifffile_bytes(pictures["grey16"].astype(np.int16) // 2, photometric="minisblack"), "signed")
refused("rgb32", tifffile_bytes(pictures["rgb16"].astype(np.uint32) * 65537, photometric="rgb"), "32-bit")
refused("lab", tifffile_bytes(pictures["rgb8"], photometric="cielab"), "CIE L*a*b*")
refused("premultiplied", tifffile_bytes(pictures["rgba8"], photometric="rgb", extrasamples=["assocalpha"]), "premultiplied")
refused("cmyk16", tifffile_bytes(pictures["cmyk8"].astype(np.uint16) * 257, photometric="separated"), "16-bit CMYK")

(OUT / "incomplete.tif").write_bytes(cut)
manifest["damaged"] = ["incomplete.tif"]
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
print(len(manifest["shown"]), "shown,", len(manifest["refused"]), "refused")
