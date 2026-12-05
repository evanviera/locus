// Color values from the picker, in the forms artists paste elsewhere.

export type RGB = [number, number, number];

export const hex = ([r, g, b]: RGB) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

export const rgbText = ([r, g, b]: RGB) => `rgb(${r}, ${g}, ${b})`;

/** Hue in degrees, saturation and value in percent. */
export function hsv([r, g, b]: RGB): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [Math.round(h), Math.round(max ? (d / max) * 100 : 0), Math.round(max * 100)];
}

export const hsvText = (c: RGB) => {
  const [h, s, v] = hsv(c);
  return `hsv(${h}, ${s}%, ${v}%)`;
};

/** Light or dark text on top of this color. */
export const isLight = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b > 150;
