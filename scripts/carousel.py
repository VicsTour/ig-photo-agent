#!/usr/bin/env python3
"""Carousel sets: a subfolder of inbox/ = one carousel post (template in template/render.js).

  python scripts/carousel.py list
      JSON of every set in inbox/: folder, photo files, Lightroom titles.
  python scripts/carousel.py previews inbox/<set> --out /tmp/prev/<set>
      Small, metadata-free copies (1600 px) for the Studio page, plus photos.json (w, h, label).
  python scripts/carousel.py render inbox/<set> --spec spec.json --out <dir>
      Full-size slides (1080x1350 JPEG) + strip.jpg, rendered with the same template as the page.

spec.json: {"layout": "panorama|grid|polaroid|single", "bg": "paper|white|grey|black",
            "torn": true, "labels": true, "title": "", "seed": 7,
            "order": ["a.jpg", "b.jpg", ...], "labels_text": {"a.jpg": "sunset"},
            # optional photo background (bg = "image"):
            "bgImage": {"source": "photo", "name": "a.jpg"} | {"source": "upload", "asset": "<id>"},
            "bgCrop": {"zoom": 1.4, "x": 0.5, "y": 0.3}, "bgTone": -30, "bgBlur": 6}
  An uploaded background is read from --bg-file (the agent saves the Studio asset there first).
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(__file__))
from prepare_image import to_srgb  # noqa: E402
from photo_info import read  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXTS = (".jpg", ".jpeg")


def set_photos(folder):
    return sorted(f for f in os.listdir(folder) if f.lower().endswith(EXTS) and not f.startswith("."))


def normalized(src, dst, max_side):
    img = to_srgb(ImageOps.exif_transpose(Image.open(src)))
    img.thumbnail((max_side, max_side), Image.LANCZOS)
    img.save(dst, "JPEG", quality=90)  # no exif => no GPS
    return img.size


def short_label(title):
    """A Lightroom title becomes a 1–3 word handwritten label suggestion."""
    words = (title or "").split()
    return " ".join(words[:3]).lower() if words else ""


def cmd_list(_):
    out = []
    inbox = os.path.join(ROOT, "inbox")
    for name in sorted(os.listdir(inbox)):
        d = os.path.join(inbox, name)
        if not os.path.isdir(d):
            continue
        files = set_photos(d)
        if not files:
            continue
        titles = {}
        for f in files:
            try:
                titles[f] = read(os.path.join(d, f)).get("lightroom_title") or ""
            except Exception:
                titles[f] = ""
        out.append({"set": f"inbox/{name}", "photos": files, "titles": titles})
    print(json.dumps(out, indent=2, ensure_ascii=False))


def cmd_previews(a):
    os.makedirs(a.out, exist_ok=True)
    items = []
    for f in set_photos(a.set):
        w, h = normalized(os.path.join(a.set, f), os.path.join(a.out, f), 1600)
        try:
            title = read(os.path.join(a.set, f)).get("lightroom_title") or ""
        except Exception:
            title = ""
        items.append({"name": f, "w": w, "h": h, "label": short_label(title)})
    with open(os.path.join(a.out, "photos.json"), "w", encoding="utf-8") as fh:
        json.dump(items, fh, indent=2, ensure_ascii=False)
    print(json.dumps(items, ensure_ascii=False))


def ensure_node_deps():
    if not os.path.isdir(os.path.join(ROOT, "node_modules", "@napi-rs", "canvas")):
        subprocess.run(["npm", "install", "--silent", "--no-audit", "--no-fund"], cwd=ROOT, check=True)


def bg_source(set_dir, spec, bg_file):
    if spec.get("bg") != "image":
        return None
    if bg_file:
        return bg_file
    src = spec.get("bgImage") or {}
    if src.get("source") == "photo" and src.get("name") and os.path.exists(os.path.join(set_dir, src["name"])):
        return os.path.join(set_dir, src["name"])
    sys.exit("spec uses an image background but no image was found (give --bg-file for an uploaded one)")


def render(set_dir, spec, out, bg_file=None):
    files = set_photos(set_dir)
    order = [f for f in spec.get("order") or [] if f in files] or files
    labels = spec.get("labels_text") or {}
    ensure_node_deps()
    with tempfile.TemporaryDirectory() as tmp:
        photos = []
        for f in order:
            dst = os.path.join(tmp, f)
            normalized(os.path.join(set_dir, f), dst, 2400)
            photos.append({"file": dst, "label": labels.get(f, "")})
        job_data = {"photos": photos, "spec": spec, "out": os.path.abspath(out)}
        bg = bg_source(set_dir, spec, bg_file)
        if bg:
            job_data["bg_file"] = os.path.join(tmp, "_background.jpg")
            normalized(bg, job_data["bg_file"], 4000)
        job = os.path.join(tmp, "job.json")
        with open(job, "w", encoding="utf-8") as fh:
            json.dump(job_data, fh, ensure_ascii=False)
        r = subprocess.run(["node", os.path.join(ROOT, "template", "render.mjs"), job],
                           capture_output=True, text=True)
        if r.returncode:
            sys.exit(r.stderr)
        res = json.loads(r.stdout.strip().splitlines()[-1])
    res["order"] = order
    return res


def cmd_render(a):
    with open(a.spec, encoding="utf-8") as fh:
        spec = json.load(fh)
    print(json.dumps(render(a.set, spec, a.out, a.bg_file), ensure_ascii=False))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    p = sub.add_parser("previews"); p.add_argument("set"); p.add_argument("--out", required=True)
    r = sub.add_parser("render"); r.add_argument("set"); r.add_argument("--spec", required=True); r.add_argument("--out", required=True); r.add_argument("--bg-file")
    a = ap.parse_args()
    {"list": cmd_list, "previews": cmd_previews, "render": cmd_render}[a.cmd](a)
