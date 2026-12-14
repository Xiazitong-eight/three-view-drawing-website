# -*- coding: utf-8 -*-
"""Bundle the development page into one offline HTML file."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
OUT = ROOT / "三视图实验室.html"

html = (SRC / "index.html").read_text(encoding="utf-8")
css = (SRC / "style.css").read_text(encoding="utf-8")
html = html.replace('<link rel="stylesheet" href="style.css">', "<style>\n" + css + "\n</style>")

def inline_script(match):
    rel = match.group(1)
    js = (SRC / rel).read_text(encoding="utf-8")
    return "<script>\n" + js + "\n</script>"

html = re.sub(r'<script src="([^"]+)"></script>', inline_script, html)
html = html.replace(
    "<title>三视图实验室 · 立体截切与正投影</title>",
    "<title>三视图实验室 · 立体截切与正投影</title>\n<!-- 单文件离线版；双击即可运行，无需联网。 -->"
)
html = html.replace("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
                    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"description\" content=\"面向工程制图学习的立体截切与三视图演示工具，支持棱柱、棱锥、圆柱、圆锥、圆台、球和任意截平面。\">")
OUT.write_text(html, encoding="utf-8")
print(f"built: {OUT}")
print(f"size: {OUT.stat().st_size / 1024:.1f} KB")
