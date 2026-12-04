"""'에셋 정리 도우미' 바로 가기(.lnk)와 아이콘(.ico) 만들기. 검은 창 없이(pythonw) 툴 창만 뜬다.

사용법: py -3 tests/make_shortcut.py            (AssetSorter 폴더에 바로 가기)
"""
import os
import subprocess
import sys

from PIL import Image, ImageDraw

sys.stdout.reconfigure(encoding="utf-8")
tool = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ico = os.path.join(tool, "app", "web", "icon.ico")

# favicon.svg 와 같은 모양: 어두운 판 위 네 색 칸
big = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
d = ImageDraw.Draw(big)
d.rounded_rectangle([0, 0, 255, 255], radius=48, fill=(31, 34, 48, 255))
for (x, y), c in zip([(48, 48), (144, 48), (48, 144), (144, 144)], [(255, 176, 46), (79, 195, 247), (126, 231, 135), (247, 120, 186)]):
    d.rectangle([x, y, x + 63, y + 63], fill=c + (255,))
big.save(ico, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
if not os.path.isfile(pyw):
    pyw = sys.executable
lnk = os.path.join(tool, "에셋 정리 도우미.lnk")
server = os.path.join(tool, "app", "server.py")
ps = (
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); "
    "$s.TargetPath = $env:PYW; $s.Arguments = '\"' + $env:SRV + '\"'; "
    "$s.WorkingDirectory = $env:TOOL; $s.IconLocation = $env:ICO; "
    "$s.Description = '에셋 정리 도우미 (창을 닫으면 같이 꺼짐)'; $s.Save()"
)
env = dict(os.environ, LNK=lnk, PYW=pyw, SRV=server, TOOL=tool, ICO=ico)
subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, env=env)
print("만듦:", lnk, "→", pyw)
