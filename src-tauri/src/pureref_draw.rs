//! PureRef drawings: a drawing item holds a list of pen strokes, each a
//! QPainterPath with a color and width. Here they become point lists in
//! world units, ready to be Locus marks.

use crate::pureref::{variant, Affine, Reader, Stroke};

/// The strokes of a drawing item, mapped to world units by `t`. A path with
/// several sub-paths becomes several strokes.
pub fn strokes(bytes: &[u8], t: &Affine, scale: f64) -> Vec<Stroke> {
    let mut out = Vec::new();
    let _ = (|| -> Option<()> {
        let mut r = Reader::new(bytes);
        variant(&mut r, 1024, b"QList<GraphicsDrawItem::Stroke>")?;
        let count = r.u32()?;
        for _ in 0..count.min(100_000) {
            let start = r.at;
            let version = r.u8()? as i8;
            if version <= 99 {
                r.at = start;
            }
            let spec = r.u8()?;
            // Color channels: alpha, red, green, blue, padding.
            let ch: Vec<u16> = (0..5).map(|_| r.take(2).map(|b| u16::from_be_bytes([b[0], b[1]]))).collect::<Option<_>>()?;
            let width = r.f64()?;
            let n = r.u32()?;
            if n > 1 << 20 {
                return None;
            }
            let mut els = Vec::with_capacity(n as usize);
            for _ in 0..n {
                els.push((r.i32()?, r.f64()?, r.f64()?));
            }
            if n != 0 {
                r.i32()?;
                r.i32()?;
            }
            r.f64()?;
            r.f64()?;
            let style = if version > 99 { r.i32()? } else { 0 };
            let (rgb, alpha) = color(spec, &ch);
            for pts in sample(&els) {
                let world: Vec<f64> = pts.chunks(2).flat_map(|p| {
                    let (x, y) = t.apply(p[0], p[1]);
                    [x, y]
                }).collect();
                out.push(Stroke { group: None, pts: world, color: rgb.clone(), alpha, width: width * scale, dashed: style == 1, z: 0.0 });
            }
        }
        Some(())
    })();
    out
}

/// A QColor's channels (alpha, red, green, blue, pad in 16 bits) as "#rrggbb" and alpha.
fn color(spec: u8, ch: &[u16]) -> (String, f64) {
    let a = ch[0] as f64 / 65535.0;
    let (r, g, b) = match spec {
        2 => {
            // HSV: hue in hundredths of a degree, then saturation and value.
            let (h, s, v) = ((ch[1] as f64 / 100.0) % 360.0, ch[2] as f64 / 65535.0, ch[3] as f64 / 65535.0);
            let c = v * s;
            let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
            let (r, g, b) = match (h / 60.0) as u32 {
                0 => (c, x, 0.0),
                1 => (x, c, 0.0),
                2 => (0.0, c, x),
                3 => (0.0, x, c),
                4 => (x, 0.0, c),
                _ => (c, 0.0, x),
            };
            let m = v - c;
            (r + m, g + m, b + m)
        }
        _ => (ch[1] as f64 / 65535.0, ch[2] as f64 / 65535.0, ch[3] as f64 / 65535.0),
    };
    let to = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    (format!("#{:02x}{:02x}{:02x}", to(r), to(g), to(b)), a)
}

/// Path elements (type, x, y) as polylines: one per sub-path, curves sampled.
fn sample(els: &[(i32, f64, f64)]) -> Vec<Vec<f64>> {
    let mut out: Vec<Vec<f64>> = Vec::new();
    let mut cur: Vec<f64> = Vec::new();
    let mut i = 0;
    while i < els.len() {
        let (ty, x, y) = els[i];
        match ty {
            0 => {
                if cur.len() >= 2 {
                    out.push(std::mem::take(&mut cur));
                }
                cur = vec![x, y];
            }
            2 if i + 2 < els.len() && cur.len() >= 2 => {
                let (x0, y0) = (cur[cur.len() - 2], cur[cur.len() - 1]);
                let (c2x, c2y, ex, ey) = (els[i + 1].1, els[i + 1].2, els[i + 2].1, els[i + 2].2);
                for k in 1..=8 {
                    let t = k as f64 / 8.0;
                    let u = 1.0 - t;
                    cur.push(u * u * u * x0 + 3.0 * u * u * t * x + 3.0 * u * t * t * c2x + t * t * t * ex);
                    cur.push(u * u * u * y0 + 3.0 * u * u * t * y + 3.0 * u * t * t * c2y + t * t * t * ey);
                }
                i += 2;
            }
            _ => cur.extend([x, y]),
        }
        i += 1;
    }
    if cur.len() >= 2 {
        out.push(cur);
    }
    out
}
