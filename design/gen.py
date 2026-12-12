# Generates Whatsgate's art with the local gpt-image-2 server. Run from design/: py gen.py
import subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor
import os
G = os.environ.get("IMAGE_GEN_SCRIPT", "gen_image.py")  # any script that takes a prompt and writes a PNG
ST = ("Premium glossy 3D render, one single large object floating in the centre filling about 60 percent of the frame, made of frosted translucent glass "
      "and smooth satin plastic with soft rounded edges, gentle studio rim light, soft shadow below, shallow depth, seamless smooth gradient backdrop, "
      "playful but refined, no text, no letters, no numbers, no logos, no people. Object: %s. Backdrop gradient: %s.")
A = {
  "phone": ("a chubby rounded smartphone with a glowing green chat bubble on its screen", "emerald to mint"),
  "ai": ("a friendly rounded glass robot head with two soft glowing eyes and a tiny antenna", "violet to electric blue"),
  "approve": ("a rounded glass shield with a big soft checkmark", "deep emerald to lime"),
  "remote": ("a small glass globe with a soft glowing ring orbiting it", "teal to cyan"),
  "activity": ("a smooth pulse line ribbon looping around a small glowing dot", "cobalt blue to periwinkle"),
  "block": ("a rounded padlock with a small key", "graphite black to electric lime glow"),
  "server": ("a small rounded server stack of three slabs with tiny glowing green lights", "dark slate blue to cyan"),
  "pc": ("a chubby rounded laptop with a glowing green screen", "sky blue to lavender"),
  "bell": ("a chubby notification bell with a small glowing red dot", "hot orange to pink"),
  "key": ("a chunky rounded key with a soft glowing bow", "warm amber to soft yellow"),
  "chat": ("two overlapping rounded speech bubbles, one green and one white glass", "emerald to teal"),
  "link": ("two chunky interlocking rounded chain links", "magenta to violet"),
}
W = {
  "wall-light": "Soft abstract wallpaper, 16:9, very low detail, smooth flowing translucent glass ribbons in mint, emerald and pale cyan sweeping across a bright airy pale lavender-white background, lots of calm empty space in the middle, gentle light, dreamy, no text, no logos, no interface",
  "wall-dark": "Soft abstract wallpaper, 16:9, very low detail, smooth flowing glowing glass ribbons in emerald, teal and electric cyan sweeping across a deep near-black navy background, lots of calm dark empty space in the middle, cinematic glow, no text, no logos, no interface",
}
ICON = ("App icon, premium glossy 3D render on a square canvas filled edge to edge with a deep emerald to dark teal gradient, soft glow from below. "
        "In the centre a single chunky rounded speech bubble made of frosted mint glass, with a small glowing lime-green keyhole cut into its middle, "
        "like a gate that only opens with the right key. Clean, bold, readable at small sizes, centred, generous margin, no text, no letters, no logos.")
def run(prompt, out, size):
    for _ in range(3):
        if os.path.exists(out): return out, "ok"
        r = subprocess.run([sys.executable, G, prompt, "--out", out, "--size", size, "--quality", "high", "--timeout", "400"], capture_output=True, text=True)
    return out, "ok" if os.path.exists(out) else r.stderr[-300:]
jobs = [(ST % v, f"raw/art-{k}.png", "1024x1024") for k, v in A.items()]
jobs += [(p, f"raw/{k}.png", "1536x1024") for k, p in W.items()]
jobs += [(ICON, f"raw/icon-{i}.png", "1024x1024") for i in range(1, 4)]
with ThreadPoolExecutor(6) as e:
    for r in e.map(lambda j: run(*j), jobs): print(*r, flush=True)
