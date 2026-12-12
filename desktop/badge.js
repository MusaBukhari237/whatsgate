// Draws the taskbar badge (a red circle with the number waiting) and the tray icon with a red dot,
// straight into bitmaps, so no image files or canvas are needed.
const { nativeImage } = require('electron');

// 3x5 pixel digits and a plus sign.
const GLYPHS = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'], '+': ['000', '010', '111', '010', '000'],
};

function canvas(size) {
  const data = Buffer.alloc(size * size * 4);
  // Bitmaps are BGRA on Windows and macOS.
  const blend = (x, y, [r, g, b], alpha) => {
    if (x < 0 || y < 0 || x >= size || y >= size || alpha <= 0) return;
    const i = (y * size + x) * 4;
    const a0 = data[i + 3] / 255;
    const a = alpha + a0 * (1 - alpha);
    const mix = (src, dst) => Math.round((src * alpha + dst * a0 * (1 - alpha)) / (a || 1));
    data[i] = mix(b, data[i]); data[i + 1] = mix(g, data[i + 1]); data[i + 2] = mix(r, data[i + 2]); data[i + 3] = Math.round(a * 255);
  };
  // Anti-aliased disc by 4x4 supersampling.
  const disc = (cx, cy, radius, color) => {
    for (let y = Math.floor(cy - radius - 1); y <= cy + radius + 1; y++) {
      for (let x = Math.floor(cx - radius - 1); x <= cx + radius + 1; x++) {
        let hits = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
          const dx = x + (sx + 0.5) / 4 - cx; const dy = y + (sy + 0.5) / 4 - cy;
          if (dx * dx + dy * dy <= radius * radius) hits++;
        }
        blend(x, y, color, hits / 16);
      }
    }
  };
  const text = (value, cx, cy, scale, color) => {
    const chars = [...value];
    const width = chars.length * 3 * scale + (chars.length - 1) * scale;
    let left = Math.round(cx - width / 2);
    const top = Math.round(cy - (5 * scale) / 2);
    for (const char of chars) {
      GLYPHS[char].forEach((row, gy) => [...row].forEach((bit, gx) => {
        if (bit === '1') for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) blend(left + gx * scale + x, top + gy * scale + y, color, 1);
      }));
      left += 4 * scale;
    }
  };
  return { data, disc, text, image: () => nativeImage.createFromBitmap(data, { width: size, height: size }) };
}

const RED = [220, 38, 38];
const WHITE = [255, 255, 255];

// The overlay icon Windows draws on the taskbar button.
function countBadge(count) {
  const c = canvas(32);
  c.disc(16, 16, 15.5, RED);
  const label = count > 9 ? '9+' : String(count);
  c.text(label, 16, 16, label.length > 1 ? 3 : 4, WHITE);
  return c.image();
}

// The app icon at tray size, with a red dot when something is waiting.
function trayIcon(iconPath, attention) {
  const base = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32, quality: 'best' });
  if (!attention) return base;
  const c = canvas(32);
  base.toBitmap().copy(c.data);
  c.disc(25, 25, 7.5, WHITE);
  c.disc(25, 25, 6, RED);
  return c.image();
}

module.exports = { countBadge, trayIcon };
