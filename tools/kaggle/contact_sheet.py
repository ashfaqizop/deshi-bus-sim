"""Grid of concept images with big seed labels: python contact_sheet.py /kaggle/working/out/<name>/concept"""
import glob, os, sys
from PIL import Image, ImageDraw, ImageFont
d = sys.argv[1]
files = sorted(glob.glob(os.path.join(d, "seed*.png")), key=lambda p: int(os.path.basename(p)[4:-4]))
T, cols = 512, 3
rows = (len(files) + cols - 1) // cols
sheet = Image.new("RGB", (cols * T, rows * T), "white")
try: font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 44)
except OSError: font = ImageFont.load_default()
for k, f in enumerate(files):
    im = Image.open(f).convert("RGB").resize((T, T))
    x, y = (k % cols) * T, (k // cols) * T
    sheet.paste(im, (x, y))
    dr = ImageDraw.Draw(sheet)
    label = "#" + os.path.basename(f)[4:-4]
    dr.rectangle([x + 8, y + 8, x + 120, y + 64], fill=(200, 16, 46))
    dr.text((x + 16, y + 10), label, fill="white", font=font)
out = os.path.join(os.path.dirname(d), "concepts.png")
sheet.save(out)
print(out)
