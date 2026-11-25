"""Validation of uploaded raster images, without altering the original file."""
from io import BytesIO

from PIL import Image

FORMATS = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.webp': 'WEBP',
           '.gif': 'GIF', '.bmp': 'BMP'}
MAX_PIXELS = 20_000_000


def inspect_raster(data, expected, *, all_frames=False):
    with Image.open(BytesIO(data), formats=[expected]) as image:
        width, height = image.size
        if width * height > MAX_PIXELS:
            raise ValueError('图片不能超过 2000 万像素')
        image.verify()

    with Image.open(BytesIO(data), formats=[expected]) as image:
        decoded_pixels = 0
        frame = 0
        while True:
            pixels = image.width * image.height
            if pixels > MAX_PIXELS:
                raise ValueError('图片不能超过 2000 万像素')
            decoded_pixels += pixels
            if frame >= 500 or decoded_pixels > MAX_PIXELS * 5:
                raise ValueError('动态图片帧数或总像素过大')
            image.load()
            if not all_frames:
                break
            frame += 1
            try:
                image.seek(frame)
            except EOFError:
                break
    return width, height
