# Removes the line `"spin": null,` from the code panel of the link-preview image and moves the two
# lines below it up by one line. Works on the image with SHA-256 750053bd...17ca (1200 x 627).
# Usage: python3 og_edit.py web/og.png web/og.png
import hashlib
import sys

from PIL import Image

OLD = "750053bd2bb9715645e4110e3543caac9020869f65ec506e2879540a6cd017ca"
PANEL = (20, 26, 36)  # flat background of the code panel
LEFT, RIGHT = 975, 1154  # inside the panel border
LINE = 25  # distance between two text lines
BELOW = (368, 420)  # rows that hold `"ask": "me"` and `}`

src, dst = sys.argv[1], sys.argv[2]
if hashlib.sha256(open(src, "rb").read()).hexdigest() != OLD:
    sys.exit("not the image this script was written for")
im = Image.open(src).convert("RGB")
if im.size != (1200, 627):
    sys.exit("unexpected size")
box = im.crop((LEFT, BELOW[0], RIGHT, BELOW[1]))
im.paste(box, (LEFT, BELOW[0] - LINE))
im.paste(PANEL, (LEFT, BELOW[1] - LINE, RIGHT, BELOW[1]))
im.save(dst, optimize=True)
