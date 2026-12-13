//! VinVerdict's photo fingerprints (plan step 4, photo forensics).
//!
//! A listing photo becomes four 64-bit perceptual hashes. Two copies of the same photo (resized, recompressed,
//! brightened, with bars added around it, a little cropped, or mirrored) get hashes a few bits apart; two different
//! photos, even of the same model in the same color, differ in about half their bits. That's what finds the same
//! car's photos under another seller, city or price.
//!
//! - `phash`: the low frequencies of a 32x32 DCT of the photo's brightness, each above or below their median
//!   (survives resizing, JPEG recompression, brightness and contrast changes);
//! - `dhash`: whether each of 9x8 cells is darker than its right neighbour (a second, independent opinion);
//! - `crop`: the `phash` of the middle 80% (survives a cropped edge, a watermark strip, a caption bar);
//! - `mirror`: the `phash` of the photo flipped left to right (scammers mirror stolen photos to dodge reverse image
//!   search). It comes straight from the DCT: flipping a picture flips the sign of its odd horizontal frequencies.
//!
//! Plain borders (letterbox bars, a white frame) are trimmed first. No dependencies; the same WebAssembly file runs
//! on the server and in the browser. Callers pass RGBA pixels (any size from 16x16; a few hundred pixels across is
//! plenty).

const N: usize = 32;
const LOW: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Print {
    pub phash: u64,
    pub dhash: u64,
    pub crop: u64,
    pub mirror: u64,
    pub square: u64,
}

/// Bits that differ between two hashes (0 = the same, 64 = opposite).
pub fn distance(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

/// The fingerprint of an RGBA image `w` pixels wide and `h` high, or None when it's too small or the buffer is short.
pub fn print_rgba(rgba: &[u8], w: usize, h: usize) -> Option<Print> {
    if w < 16 || h < 16 || w > 8192 || h > 8192 || rgba.len() < w * h * 4 {
        return None;
    }
    // Brightness (ITU-R BT.601 weights); transparent pixels read as white, as a page shows them.
    let gray: Vec<f32> = rgba
        .chunks_exact(4)
        .take(w * h)
        .map(|p| {
            let a = p[3] as f32 / 255.0;
            let y = 0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32;
            y * a + 255.0 * (1.0 - a)
        })
        .collect();
    let (x0, y0, x1, y1) = trim(&gray, w, h);
    let (cw, ch) = (x1 - x0, y1 - y0);
    if cw < 16 || ch < 16 {
        return None;
    }
    let full = shrink(&gray, w, (x0, y0, x1, y1), N, N);
    // A blank or nearly blank picture (a placeholder, a white page) has no fingerprint worth comparing.
    let mean = full.iter().sum::<f32>() / full.len() as f32;
    if (full.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / full.len() as f32).sqrt() < 2.0 {
        return None;
    }
    let (mx, my) = (cw / 10, ch / 10);
    let mid = shrink(&gray, w, (x0 + mx, y0 + my, x1 - mx, y1 - my), N, N);
    let cells = shrink(&gray, w, (x0, y0, x1, y1), 9, 8);
    // The middle square: what a site's square thumbnail of this photo shows (Craigslist, Facebook and OfferUp cut
    // the center out), so a thumbnail and the full photo meet here.
    let side = cw.min(ch);
    let (sx, sy) = (x0 + (cw - side) / 2, y0 + (ch - side) / 2);
    let sq = shrink(&gray, w, (sx, sy, sx + side, sy + side), N, N);
    let f = dct(&full);
    Some(Print {
        phash: low_bits(&f, false),
        dhash: gradient_bits(&cells),
        crop: low_bits(&dct(&mid), false),
        mirror: low_bits(&f, true),
        square: low_bits(&dct(&sq), false),
    })
}

/// The picture inside plain borders: rows and columns at the edges whose brightness barely varies (a letterbox bar,
/// a white frame), up to a quarter of each side.
fn trim(g: &[f32], w: usize, h: usize) -> (usize, usize, usize, usize) {
    let flat = |vals: &mut dyn Iterator<Item = f32>| {
        let (mut n, mut s, mut s2) = (0.0f32, 0.0f32, 0.0f32);
        for v in vals {
            n += 1.0;
            s += v;
            s2 += v * v;
        }
        let m = s / n;
        (s2 / n - m * m).max(0.0).sqrt() < 4.0
    };
    let row = |y: usize, x0: usize, x1: usize| flat(&mut (x0..x1).map(move |x| g[y * w + x]));
    let col = |x: usize, y0: usize, y1: usize| flat(&mut (y0..y1).map(move |y| g[y * w + x]));
    let (mut y0, mut y1) = (0, h);
    while y0 < h / 4 && row(y0, 0, w) {
        y0 += 1;
    }
    while y1 > h - h / 4 && row(y1 - 1, 0, w) {
        y1 -= 1;
    }
    let (mut x0, mut x1) = (0, w);
    while x0 < w / 4 && col(x0, y0, y1) {
        x0 += 1;
    }
    while x1 > w - w / 4 && col(x1 - 1, y0, y1) {
        x1 -= 1;
    }
    (x0, y0, x1, y1)
}

/// The region's average brightness on a `tw` x `th` grid (each cell the mean of the pixels it covers).
fn shrink(g: &[f32], w: usize, (x0, y0, x1, y1): (usize, usize, usize, usize), tw: usize, th: usize) -> Vec<f32> {
    let (cw, ch) = (x1 - x0, y1 - y0);
    let mut out = vec![0.0f32; tw * th];
    for ty in 0..th {
        let sy0 = y0 + ty * ch / th;
        let sy1 = (y0 + (ty + 1) * ch / th).max(sy0 + 1).min(y1);
        for tx in 0..tw {
            let sx0 = x0 + tx * cw / tw;
            let sx1 = (x0 + (tx + 1) * cw / tw).max(sx0 + 1).min(x1);
            let mut s = 0.0f32;
            for y in sy0..sy1 {
                for x in sx0..sx1 {
                    s += g[y * w + x];
                }
            }
            out[ty * tw + tx] = s / ((sy1 - sy0) * (sx1 - sx0)) as f32;
        }
    }
    out
}

/// The 2-D DCT-II of a 32x32 grid, only the low LOW x LOW frequencies (all a hash uses). `out[v * LOW + u]` is
/// horizontal frequency u, vertical frequency v.
fn dct(px: &[f32]) -> [f32; LOW * LOW] {
    let mut cos = [[0.0f32; N]; LOW];
    for (k, row) in cos.iter_mut().enumerate() {
        for (x, c) in row.iter_mut().enumerate() {
            *c = (core::f64::consts::PI * (2 * x + 1) as f64 * k as f64 / (2 * N) as f64).cos() as f32;
        }
    }
    // Rows first (each row's horizontal frequencies), then columns.
    let mut rows = [[0.0f32; LOW]; N];
    for y in 0..N {
        for u in 0..LOW {
            rows[y][u] = (0..N).map(|x| px[y * N + x] * cos[u][x]).sum();
        }
    }
    let mut out = [0.0f32; LOW * LOW];
    for v in 0..LOW {
        for u in 0..LOW {
            out[v * LOW + u] = (0..N).map(|y| rows[y][u] * cos[v][y]).sum();
        }
    }
    out
}

/// 64 bits: each low frequency above (1) or below (0) the median of the 63 that aren't the overall brightness.
/// `mirror` reads the picture flipped left to right: odd horizontal frequencies change sign.
fn low_bits(f: &[f32; LOW * LOW], mirror: bool) -> u64 {
    let mut c = *f;
    if mirror {
        for v in 0..LOW {
            for u in (1..LOW).step_by(2) {
                c[v * LOW + u] = -c[v * LOW + u];
            }
        }
    }
    let mut rest: Vec<f32> = c[1..].to_vec();
    rest.sort_by(|a, b| a.partial_cmp(b).unwrap_or(core::cmp::Ordering::Equal));
    let median = (rest[30] + rest[31]) / 2.0;
    c.iter().enumerate().fold(0u64, |bits, (i, &x)| if x > median { bits | (1u64 << i) } else { bits })
}

/// 64 bits: on a 9x8 grid, whether each cell is darker than the one to its right.
fn gradient_bits(cells: &[f32]) -> u64 {
    let mut bits = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            if cells[y * 9 + x] < cells[y * 9 + x + 1] {
                bits |= 1u64 << (y * 8 + x);
            }
        }
    }
    bits
}

// ---------- WebAssembly interface (no bindings generator: four plain functions) ----------

/// Room for `len` bytes in the module's memory (the caller writes the pixels there).
#[no_mangle]
pub extern "C" fn vv_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// Gives back what vv_alloc lent.
///
/// # Safety
/// `p` and `len` must come from one vv_alloc call, freed once.
#[no_mangle]
pub unsafe extern "C" fn vv_free(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len));
}

/// Fingerprints `w` x `h` RGBA pixels at `p`; writes phash, dhash, crop, mirror, square (little-endian u64s) to `out`
/// (40 bytes) and returns 1, or returns 0 when the image is too small or blank.
///
/// # Safety
/// `p` must hold w * h * 4 bytes and `out` 40 bytes, both from vv_alloc.
#[no_mangle]
pub unsafe extern "C" fn vv_print(p: *const u8, w: u32, h: u32, out: *mut u8) -> u32 {
    let (w, h) = (w as usize, h as usize);
    if p.is_null() || out.is_null() || w.checked_mul(h).and_then(|n| n.checked_mul(4)).is_none() {
        return 0;
    }
    let px = core::slice::from_raw_parts(p, w * h * 4);
    match print_rgba(px, w, h) {
        Some(pr) => {
            for (i, v) in [pr.phash, pr.dhash, pr.crop, pr.mirror, pr.square].into_iter().enumerate() {
                core::ptr::copy_nonoverlapping(v.to_le_bytes().as_ptr(), out.add(i * 8), 8);
            }
            1
        }
        None => 0,
    }
}

/// The fingerprint version: prints from different versions are never compared.
#[no_mangle]
pub extern "C" fn vv_version() -> u32 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A photo-like test picture: smooth shapes, edges and texture from a seed (no two seeds alike).
    fn scene(w: usize, h: usize, seed: u32) -> Vec<u8> {
        let mut s = seed.wrapping_mul(2654435761).wrapping_add(12345);
        let mut rnd = || {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            (s % 1000) as f32 / 1000.0
        };
        let blobs: Vec<(f32, f32, f32, [f32; 3])> = (0..7).map(|_| (rnd(), rnd(), 0.08 + rnd() * 0.3, [rnd() * 255.0, rnd() * 255.0, rnd() * 255.0])).collect();
        let sky = [rnd() * 255.0, rnd() * 255.0, rnd() * 255.0];
        let mut out = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
                let mut c = [sky[0] * (1.0 - fy * 0.6), sky[1] * (1.0 - fy * 0.4), sky[2]];
                for (bx, by, r, col) in &blobs {
                    if (fx - bx).powi(2) + (fy - by).powi(2) < r * r {
                        c = *col;
                    }
                }
                let i = (y * w + x) * 4;
                for k in 0..3 {
                    out[i + k] = c[k].clamp(0.0, 255.0) as u8;
                }
                out[i + 3] = 255;
            }
        }
        out
    }

    fn resize(src: &[u8], w: usize, h: usize, nw: usize, nh: usize) -> Vec<u8> {
        let mut out = vec![0u8; nw * nh * 4];
        for y in 0..nh {
            for x in 0..nw {
                let (sx, sy) = (x * w / nw, y * h / nh);
                out[(y * nw + x) * 4..(y * nw + x) * 4 + 4].copy_from_slice(&src[(sy * w + sx) * 4..(sy * w + sx) * 4 + 4]);
            }
        }
        out
    }

    fn near(a: Print, b: Print) -> bool {
        distance(a.phash, b.phash) <= 10
    }

    #[test]
    fn same_photo_resized_brightened_noisy_is_near() {
        let (w, h) = (320, 240);
        let a = scene(w, h, 7);
        let pa = print_rgba(&a, w, h).unwrap();
        let small = resize(&a, w, h, 160, 120);
        assert!(near(pa, print_rgba(&small, 160, 120).unwrap()));
        let bright: Vec<u8> = a.iter().enumerate().map(|(i, &v)| if i % 4 == 3 { v } else { (v as f32 * 0.85 + 30.0).min(255.0) as u8 }).collect();
        assert!(near(pa, print_rgba(&bright, w, h).unwrap()));
        let noisy: Vec<u8> = a.iter().enumerate().map(|(i, &v)| if i % 4 == 3 { v } else { v.saturating_add(((i * 7919) % 13) as u8) }).collect();
        assert!(near(pa, print_rgba(&noisy, w, h).unwrap()));
        assert!(distance(pa.dhash, print_rgba(&small, 160, 120).unwrap().dhash) <= 12);
    }

    #[test]
    fn letterbox_bars_are_trimmed() {
        let (w, h) = (320, 240);
        let a = scene(w, h, 11);
        let pa = print_rgba(&a, w, h).unwrap();
        // The same photo inside black bars top and bottom (as a site shows a wide photo in a square box).
        let (bw, bh) = (320, 320);
        let mut boxed = vec![0u8; bw * bh * 4];
        for px in boxed.chunks_exact_mut(4) {
            px[3] = 255;
        }
        for y in 0..h {
            boxed[((y + 40) * bw) * 4..((y + 40) * bw + w) * 4].copy_from_slice(&a[y * w * 4..(y + 1) * w * 4]);
        }
        assert!(distance(pa.phash, print_rgba(&boxed, bw, bh).unwrap().phash) <= 6);
    }

    #[test]
    fn a_cropped_copy_matches_through_the_middle() {
        let (w, h) = (400, 300);
        let a = scene(w, h, 21);
        let pa = print_rgba(&a, w, h).unwrap();
        // The middle 80%, cut out and blown back up: a site's crop of the same photo.
        let (cx, cy, cw, ch) = (40, 30, 320, 240);
        let mut cut = vec![0u8; cw * ch * 4];
        for y in 0..ch {
            cut[y * cw * 4..(y + 1) * cw * 4].copy_from_slice(&a[((y + cy) * w + cx) * 4..((y + cy) * w + cx + cw) * 4]);
        }
        let pc = print_rgba(&cut, cw, ch).unwrap();
        assert!(distance(pa.crop, pc.phash) <= 10, "crop {}", distance(pa.crop, pc.phash));
    }

    #[test]
    fn a_square_thumbnail_matches_through_the_square() {
        let (w, h) = (400, 300);
        let a = scene(w, h, 33);
        let pa = print_rgba(&a, w, h).unwrap();
        // The site's thumbnail: the center 300x300, shrunk to 150x150.
        let mut sq = vec![0u8; 300 * 300 * 4];
        for y in 0..300 {
            sq[y * 300 * 4..(y + 1) * 300 * 4].copy_from_slice(&a[(y * w + 50) * 4..(y * w + 350) * 4]);
        }
        let thumb = resize(&sq, 300, 300, 150, 150);
        let pt = print_rgba(&thumb, 150, 150).unwrap();
        assert!(distance(pa.square, pt.square) <= 8, "square {}", distance(pa.square, pt.square));
    }

    #[test]
    fn a_mirrored_copy_matches_the_mirror_hash() {
        let (w, h) = (320, 240);
        let a = scene(w, h, 5);
        let mut m = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                m[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(&a[(y * w + (w - 1 - x)) * 4..(y * w + (w - 1 - x)) * 4 + 4]);
            }
        }
        let (pa, pm) = (print_rgba(&a, w, h).unwrap(), print_rgba(&m, w, h).unwrap());
        assert!(distance(pa.mirror, pm.phash) <= 4, "mirror {}", distance(pa.mirror, pm.phash));
        assert!(distance(pa.phash, pm.phash) > 10);
    }

    #[test]
    fn different_photos_are_far_apart() {
        let (w, h) = (320, 240);
        let prints: Vec<Print> = (100..130).map(|s| print_rgba(&scene(w, h, s), w, h).unwrap()).collect();
        let mut closest = 64;
        for i in 0..prints.len() {
            for j in i + 1..prints.len() {
                closest = closest.min(distance(prints[i].phash, prints[j].phash));
            }
        }
        assert!(closest > 12, "closest pair {closest}");
    }

    #[test]
    fn too_small_short_or_blank_gives_nothing() {
        assert!(print_rgba(&[0; 15 * 15 * 4], 15, 15).is_none());
        assert!(print_rgba(&[0; 10], 32, 32).is_none());
        assert!(print_rgba(&[255; 64 * 64 * 4], 64, 64).is_none());
    }
}
