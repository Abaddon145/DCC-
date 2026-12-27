use image::{DynamicImage, Rgba, RgbaImage};
use std::{fs, io::Read, path::Path, process::Command};

/// Extract embedded `TEST` RGBA thumbnail block directly from a Blender `.blend` file
/// without launching Blender! Supports 32-bit/64-bit, LE/BE, classic & Blender 5.x headers.
pub fn extract_blend_thumbnail(path: &Path) -> Result<DynamicImage, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("无法打开 .blend 文件：{e}"))?;
    let mut buf = vec![0u8; 512 * 1024]; // TEST block is always near the file header
    let n = file.read(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(n);
    parse_blend_thumbnail_bytes(&buf)
}

pub fn parse_blend_thumbnail_bytes(buf: &[u8]) -> Result<DynamicImage, String> {
    if buf.len() < 32 || &buf[..7] != b"BLENDER" {
        return Err("不是未压缩的标准 Blender (.blend) 文件头".into());
    }

    // Classic 12-byte header: BLENDER[-|_][v|V]306
    // Blender 5.0 17-byte header: BLENDER17-01v0500
    let (mut pos, ptr_size, little_endian, bhead_large) = if buf[7] == b'-' || buf[7] == b'_' {
        let ps = if buf[7] == b'-' { 8usize } else { 4usize };
        let le = buf[8] == b'v';
        (12usize, ps, le, false)
    } else if buf.len() >= 17 && buf[7..9].iter().all(|b| b.is_ascii_digit()) {
        let header_len: usize = std::str::from_utf8(&buf[7..9])
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(17);
        let le = buf.get(12).copied().unwrap_or(b'v') == b'v';
        (header_len, 8usize, le, true)
    } else {
        return Err("无法识别的 .blend 文件头格式".into());
    };

    let read_i32 = |slice: &[u8]| -> i32 {
        let arr = [slice[0], slice[1], slice[2], slice[3]];
        if little_endian {
            i32::from_le_bytes(arr)
        } else {
            i32::from_be_bytes(arr)
        }
    };
    let read_i64 = |slice: &[u8]| -> i64 {
        let mut arr = [0u8; 8];
        arr.copy_from_slice(&slice[..8]);
        if little_endian {
            i64::from_le_bytes(arr)
        } else {
            i64::from_be_bytes(arr)
        }
    };

    for _ in 0..64 {
        let bhead_size = if bhead_large {
            // BHead8: code(4) + sdna_nr(4) + old_ptr(8) + len(8) + nr(8) = 32 bytes
            32usize
        } else {
            // Classic BHead: code(4) + len(4) + old_ptr(4|8) + sdna_nr(4) + nr(4)
            16 + ptr_size
        };
        if pos + bhead_size > buf.len() {
            break;
        }
        let code = &buf[pos..pos + 4];
        if code == b"ENDB" {
            break;
        }
        let data_len: usize = if bhead_large {
            read_i64(&buf[pos + 16..pos + 24]).max(0) as usize
        } else {
            read_i32(&buf[pos + 4..pos + 8]).max(0) as usize
        };
        let payload_start = pos + bhead_size;
        let Some(payload_end) = payload_start.checked_add(data_len) else {
            break;
        };

        if code == b"TEST" {
            if payload_end > buf.len() || data_len < 8 {
                return Err(".blend TEST 缩略图区块不完整".into());
            }
            let payload = &buf[payload_start..payload_end];
            let w = read_i32(&payload[0..4]) as u32;
            let h = read_i32(&payload[4..8]) as u32;
            let expected = (w as usize)
                .checked_mul(h as usize)
                .and_then(|px| px.checked_mul(4))
                .ok_or(".blend 缩略图尺寸溢出")?;
            if w == 0 || h == 0 || w > 2048 || h > 2048 || payload.len() < 8 + expected {
                return Err(".blend 缩略图尺寸无效".into());
            }
            let raw_rgba = &payload[8..8 + expected];
            // Blender stores TEST scanlines bottom-to-top
            let mut img = RgbaImage::new(w, h);
            for y in 0..h {
                let src_y = (h - 1 - y) as usize;
                let row_offset = src_y * (w as usize) * 4;
                for x in 0..w {
                    let p = row_offset + (x as usize) * 4;
                    img.put_pixel(
                        x,
                        y,
                        Rgba([
                            raw_rgba[p],
                            raw_rgba[p + 1],
                            raw_rgba[p + 2],
                            raw_rgba[p + 3],
                        ]),
                    );
                }
            }
            return Ok(DynamicImage::ImageRgba8(img));
        }

        pos = payload_end;
    }

    Err(".blend 文件未包含内嵌 TEST 缩略图".into())
}

/// Extract embedded `FObjectThumbnail` (PNG / JPEG / raw BGRA8) from Unreal Engine `.uasset`.
pub fn extract_uasset_thumbnail(path: &Path) -> Result<DynamicImage, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取 .uasset 失败：{e}"))?;
    parse_uasset_thumbnail_bytes(&bytes)
}

pub fn parse_uasset_thumbnail_bytes(bytes: &[u8]) -> Result<DynamicImage, String> {
    if bytes.len() < 24 {
        return Err(".uasset 文件过小".into());
    }

    // 1. Check UE 4.25+ / UE 5.x compressed FObjectThumbnail:
    //    [width: i32 LE][height: i32 LE (negative when JPEG/PNG)][compressed_size: i32 LE][PNG/JPEG bytes]
    for i in 0..bytes.len().saturating_sub(20) {
        // Fast check for PNG or JPEG magic at i + 12
        let sig = &bytes[i + 12..];
        let is_png = sig.starts_with(b"\x89PNG\r\n\x1a\n");
        let is_jpeg = sig.starts_with(b"\xFF\xD8\xFF");
        if !is_png && !is_jpeg {
            continue;
        }
        let w =
            i32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]).unsigned_abs();
        let h = i32::from_le_bytes([bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]])
            .unsigned_abs();
        let size = i32::from_le_bytes([bytes[i + 8], bytes[i + 9], bytes[i + 10], bytes[i + 11]]);
        if (16..=2048).contains(&w)
            && (16..=2048).contains(&h)
            && size > 32
            && (i + 12 + (size as usize)) <= bytes.len()
        {
            let slice = &bytes[i + 12..i + 12 + (size as usize)];
            if let Ok(decoded) = image::load_from_memory(slice) {
                return Ok(decoded);
            }
        }
    }

    // 2. Fallback: raw embedded PNG stream inside package
    if let Some(png_pos) = bytes.windows(8).position(|w| w == b"\x89PNG\r\n\x1a\n") {
        let tail = &bytes[png_pos..];
        if let Some(iend_rel) = tail.windows(8).position(|w| w == b"IEND\xAE\x42\x60\x82") {
            if let Ok(decoded) = image::load_from_memory(&tail[..iend_rel + 8]) {
                return Ok(decoded);
            }
        }
    }

    // 3. Fallback: uncompressed BGRA8 FObjectThumbnail (common 128x128 or 256x256)
    for i in (0..bytes.len().saturating_sub(16)).step_by(1) {
        let w = i32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
        let h = i32::from_le_bytes([bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]]);
        if !matches!(w, 64 | 128 | 256 | 512) || w != h {
            continue;
        }
        let size = i32::from_le_bytes([bytes[i + 8], bytes[i + 9], bytes[i + 10], bytes[i + 11]]);
        let expected = w * h * 4;
        if size == expected && (i + 12 + (expected as usize)) <= bytes.len() {
            let raw = &bytes[i + 12..i + 12 + (expected as usize)];
            let mut img = RgbaImage::new(w as u32, h as u32);
            for (idx, px) in img.pixels_mut().enumerate() {
                let p = idx * 4;
                *px = Rgba([raw[p + 2], raw[p + 1], raw[p], 255]);
            }
            return Ok(DynamicImage::ImageRgba8(img));
        }
    }

    Err(".uasset 未包含可解析的内嵌缩略图".into())
}

/// Pure-Rust Adobe Photoshop `.psd` composite image reader (8-bit Raw & PackBits RLE, RGB/RGBA/Grayscale).
pub fn decode_psd_composite(path: &Path) -> Result<DynamicImage, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取 .psd 失败：{e}"))?;
    parse_psd_composite_bytes(&bytes)
}

pub fn parse_psd_composite_bytes(b: &[u8]) -> Result<DynamicImage, String> {
    if b.len() < 26 || &b[0..4] != b"8BPS" {
        return Err("不是有效的 PSD 文件头".into());
    }
    let version = u16::from_be_bytes([b[4], b[5]]);
    if version != 1 && version != 2 {
        return Err("不支持的 PSD 版本".into());
    }
    let channels = u16::from_be_bytes([b[12], b[13]]) as usize;
    let height = u32::from_be_bytes([b[14], b[15], b[16], b[17]]);
    let width = u32::from_be_bytes([b[18], b[19], b[20], b[21]]);
    let depth = u16::from_be_bytes([b[22], b[23]]);
    let color_mode = u16::from_be_bytes([b[24], b[25]]);

    if width == 0 || height == 0 || width > 16384 || height > 16384 {
        return Err("PSD 尺寸超出预览范围".into());
    }
    if depth != 8 || !matches!(color_mode, 1 | 3) || channels == 0 {
        return Err("此 PSD 色彩模式需由 FFmpeg 回退解码".into());
    }

    let mut pos = 26usize;
    // Skip Color Mode Data, Image Resources, Layer and Mask Info
    for section_idx in 0..3 {
        let len_bytes = if section_idx == 2 && version == 2 {
            8
        } else {
            4
        };
        if pos + len_bytes > b.len() {
            return Err("PSD 区块头截断".into());
        }
        let sec_len = if len_bytes == 8 {
            u64::from_be_bytes([
                b[pos],
                b[pos + 1],
                b[pos + 2],
                b[pos + 3],
                b[pos + 4],
                b[pos + 5],
                b[pos + 6],
                b[pos + 7],
            ]) as usize
        } else {
            u32::from_be_bytes([b[pos], b[pos + 1], b[pos + 2], b[pos + 3]]) as usize
        };
        pos = pos
            .checked_add(len_bytes)
            .and_then(|p| p.checked_add(sec_len))
            .ok_or("PSD 区块偏移溢出")?;
    }

    if pos + 2 > b.len() {
        return Err("PSD 缺少合成预览图像区块".into());
    }
    let compression = u16::from_be_bytes([b[pos], b[pos + 1]]);
    pos += 2;

    let plane_pixels = (width as usize) * (height as usize);
    let read_channels = channels.min(4);
    let mut planes: Vec<Vec<u8>> = Vec::with_capacity(read_channels);

    if compression == 0 {
        for ch in 0..read_channels {
            let start = pos + ch * plane_pixels;
            let end = start + plane_pixels;
            if end > b.len() {
                return Err("PSD 未压缩图像数据不完整".into());
            }
            planes.push(b[start..end].to_vec());
        }
    } else if compression == 1 {
        // PackBits RLE: row byte counts for ALL channels come first
        let count_bytes = if version == 2 { 4usize } else { 2usize };
        let total_rows = channels * (height as usize);
        let counts_len = total_rows * count_bytes;
        if pos + counts_len > b.len() {
            return Err("PSD RLE 行长度表截断".into());
        }
        let mut row_lengths = Vec::with_capacity(total_rows);
        for r in 0..total_rows {
            let off = pos + r * count_bytes;
            let len = if count_bytes == 4 {
                u32::from_be_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]]) as usize
            } else {
                u16::from_be_bytes([b[off], b[off + 1]]) as usize
            };
            row_lengths.push(len);
        }
        pos += counts_len;

        for ch in 0..channels {
            let mut plane = Vec::with_capacity(plane_pixels);
            for y in 0..(height as usize) {
                let rlen = row_lengths[ch * (height as usize) + y];
                if pos + rlen > b.len() {
                    return Err("PSD RLE 行数据截断".into());
                }
                if ch < read_channels {
                    decode_packbits(&b[pos..pos + rlen], width as usize, &mut plane);
                }
                pos += rlen;
            }
            if ch < read_channels {
                plane.resize(plane_pixels, 255);
                planes.push(plane);
            }
        }
    } else {
        return Err("此 PSD 压缩方式需由 FFmpeg 回退解码".into());
    }

    let mut out = RgbaImage::new(width, height);
    for idx in 0..plane_pixels {
        let x = (idx % (width as usize)) as u32;
        let y = (idx / (width as usize)) as u32;
        let rgba = if color_mode == 1 {
            let g = planes[0][idx];
            let a = if planes.len() >= 2 {
                planes[1][idx]
            } else {
                255
            };
            Rgba([g, g, g, a])
        } else {
            let r = planes[0][idx];
            let g = planes.get(1).map(|p| p[idx]).unwrap_or(r);
            let bl = planes.get(2).map(|p| p[idx]).unwrap_or(r);
            let a = planes.get(3).map(|p| p[idx]).unwrap_or(255);
            Rgba([r, g, bl, a])
        };
        out.put_pixel(x, y, rgba);
    }
    Ok(DynamicImage::ImageRgba8(out))
}

fn decode_packbits(src: &[u8], expected_row_len: usize, dst: &mut Vec<u8>) {
    let start_len = dst.len();
    let mut i = 0usize;
    while i < src.len() && (dst.len() - start_len) < expected_row_len {
        let header = src[i] as i8;
        i += 1;
        if header >= 0 {
            let count = (header as usize) + 1;
            let end = (i + count).min(src.len());
            dst.extend_from_slice(&src[i..end]);
            i = end;
        } else if header != -128 {
            let count = (-(header as isize) as usize) + 1;
            if i < src.len() {
                let val = src[i];
                i += 1;
                for _ in 0..count {
                    dst.push(val);
                }
            }
        }
    }
    while (dst.len() - start_len) < expected_row_len {
        dst.push(0);
    }
}

/// Decode single frame via bundled `ffmpeg` into `DynamicImage` (supports `.exr`, 16-bit/CMYK `.psd`, `.dds`, video frames).
pub fn decode_via_ffmpeg(
    path: &Path,
    ffmpeg_override: Option<&Path>,
) -> Result<DynamicImage, String> {
    let ffmpeg = match ffmpeg_override {
        Some(p) => p.to_path_buf(),
        None => crate::runtime::tools::locate(None, "ffmpeg")
            .ok_or_else(|| "未找到内置 FFmpeg 解码组件".to_string())?,
    };
    let mut cmd = Command::new(&ffmpeg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = cmd
        .args([
            "-nostdin",
            "-v",
            "error",
            "-i",
            &path.to_string_lossy(),
            "-vf",
            "scale='min(2048,iw)':-1",
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-",
        ])
        .output()
        .map_err(|e| format!("调用 FFmpeg 解码失败：{e}"))?;
    if !output.status.success() || output.stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("FFmpeg 无法解码该文件：{}", stderr.trim()));
    }
    image::load_from_memory(&output.stdout).map_err(|e| format!("解析 FFmpeg 输出图像失败：{e}"))
}

/// Unified thumbnail/image extractor across standard images + `.exr`, `.psd`, `.blend`, `.uasset`.
pub fn extract_cg_thumbnail(
    path: &Path,
    ffmpeg_override: Option<&Path>,
) -> Result<DynamicImage, String> {
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "blend" => extract_blend_thumbnail(path),
        "uasset" => extract_uasset_thumbnail(path),
        "psd" => decode_psd_composite(path).or_else(|_| decode_via_ffmpeg(path, ffmpeg_override)),
        "exr" => decode_via_ffmpeg(path, ffmpeg_override),
        "mp4" | "mov" | "mkv" | "webm" => decode_via_ffmpeg(path, ffmpeg_override),
        _ => image::open(path).or_else(|_| decode_via_ffmpeg(path, ffmpeg_override)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_embedded_blender_test_thumbnail_and_flips_scanlines() {
        let mut blend = Vec::from(&b"BLENDER-v402"[..]);
        // Classic 64-bit LE BHead: code(4) + len(4) + old_ptr(8) + sdna(4) + nr(4) = 24 bytes
        let w = 2i32;
        let h = 2i32;
        let mut payload = Vec::new();
        payload.extend_from_slice(&w.to_le_bytes());
        payload.extend_from_slice(&h.to_le_bytes());
        // Bottom row (y_src=0 -> becomes y_out=1): Blue
        for _ in 0..2 {
            payload.extend_from_slice(&[10, 20, 240, 255]);
        }
        // Top row (y_src=1 -> becomes y_out=0): Amber
        for _ in 0..2 {
            payload.extend_from_slice(&[217, 154, 66, 255]);
        }

        blend.extend_from_slice(b"TEST");
        blend.extend_from_slice(&(payload.len() as i32).to_le_bytes());
        blend.extend_from_slice(&0u64.to_le_bytes());
        blend.extend_from_slice(&0i32.to_le_bytes());
        blend.extend_from_slice(&1i32.to_le_bytes());
        blend.extend_from_slice(&payload);

        let img = parse_blend_thumbnail_bytes(&blend).unwrap().to_rgba8();
        assert_eq!(img.dimensions(), (2, 2));
        assert_eq!(img.get_pixel(0, 0).0, [217, 154, 66, 255]);
        assert_eq!(img.get_pixel(0, 1).0, [10, 20, 240, 255]);
    }

    #[test]
    fn extracts_ue5_embedded_png_uasset_thumbnail_and_psd_composite() {
        // Synthetic UE5 FObjectThumbnail with embedded PNG
        let mut mini = RgbaImage::new(32, 32);
        for px in mini.pixels_mut() {
            *px = Rgba([80, 160, 250, 255]);
        }
        let mut png_buf = Vec::new();
        DynamicImage::ImageRgba8(mini)
            .write_to(
                &mut std::io::Cursor::new(&mut png_buf),
                image::ImageFormat::Png,
            )
            .unwrap();

        let mut uasset = vec![0xC1, 0x83, 0x2A, 0x9E, 0, 0, 0, 0];
        uasset.extend_from_slice(&32i32.to_le_bytes());
        uasset.extend_from_slice(&(-32i32).to_le_bytes());
        uasset.extend_from_slice(&(png_buf.len() as i32).to_le_bytes());
        uasset.extend_from_slice(&png_buf);

        let extracted = parse_uasset_thumbnail_bytes(&uasset).unwrap();
        assert_eq!(extracted.to_rgba8().dimensions(), (32, 32));
        assert_eq!(extracted.to_rgba8().get_pixel(5, 5).0, [80, 160, 250, 255]);

        // Synthetic 2x2 RGB 8-bit Raw PSD
        let mut psd = Vec::new();
        psd.extend_from_slice(b"8BPS");
        psd.extend_from_slice(&1u16.to_be_bytes()); // version 1
        psd.extend_from_slice(&[0u8; 6]); // reserved
        psd.extend_from_slice(&3u16.to_be_bytes()); // 3 channels (RGB)
        psd.extend_from_slice(&2u32.to_be_bytes()); // height 2
        psd.extend_from_slice(&2u32.to_be_bytes()); // width 2
        psd.extend_from_slice(&8u16.to_be_bytes()); // 8-bit
        psd.extend_from_slice(&3u16.to_be_bytes()); // RGB mode
        psd.extend_from_slice(&0u32.to_be_bytes()); // color mode len
        psd.extend_from_slice(&0u32.to_be_bytes()); // image resources len
        psd.extend_from_slice(&0u32.to_be_bytes()); // layer info len
        psd.extend_from_slice(&0u16.to_be_bytes()); // compression 0 = Raw
        psd.extend_from_slice(&[200, 200, 200, 200]); // R plane
        psd.extend_from_slice(&[100, 100, 100, 100]); // G plane
        psd.extend_from_slice(&[50, 50, 50, 50]); // B plane

        let psd_img = parse_psd_composite_bytes(&psd).unwrap().to_rgba8();
        assert_eq!(psd_img.dimensions(), (2, 2));
        assert_eq!(psd_img.get_pixel(1, 1).0, [200, 100, 50, 255]);
    }
}
