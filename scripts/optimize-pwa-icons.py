from pathlib import Path

from PIL import Image, ImageCms

srgb_icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
icons_dir = Path("public/icons")

opaque_targets = {
    "icon-maskable-192.png",
    "icon-maskable-512.png",
    "apple-touch-icon.png",
}

for png in sorted(icons_dir.glob("*.png")):
    with Image.open(png) as img:
        out = img.convert("RGB") if png.name in opaque_targets else img.convert("RGBA")
        out.save(png, format="PNG", optimize=True, icc_profile=srgb_icc)
    print(f"Optimized + sRGB ICC: {png.name}")
