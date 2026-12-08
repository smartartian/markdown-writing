//! PDF 文本层修复：把 ToUnicode 里的康熙部首换回正字。
//!
//! 背景：WKWebView 的打印链路按字形反查 Unicode，中文字形的反查表落在
//! U+2F00–U+2FDF（康熙部首）上，于是 PDF 里看着正常，复制出来却是「⼀⽤⾥」。
//! 换字体无效——问题不在字体的 cmap，而在 WebKit 生成的 ToUnicode CMap 本身。
//!
//! 能做的是导出后重写这张表：字形（显示效果）一个字都不动，只把字符映射的目标
//! 码位按 NFKC 归一化，康熙部首于是变回它对应的正字（U+2F00 → U+4E00）。
//! 复制、搜索、无障碍读取都会跟着恢复。

use std::path::Path;

use lopdf::{Document, Object};
use unicode_normalization::UnicodeNormalization;

/// 康熙部首区段。这个区段里的字符在 NFKC 下都等价于某个 CJK 正字。
const KANGXI_START: char = '\u{2F00}';
const KANGXI_END: char = '\u{2FDF}';

/// 替换结果统计，便于在日志里说明这次到底改了多少。
#[derive(Debug, Default, Clone, Copy)]
pub struct FixReport {
    /// 重写过的 ToUnicode 流数量。
    pub maps: usize,
    /// 被归一化掉的码位数量。
    pub chars: usize,
}

impl FixReport {
    pub fn touched(&self) -> bool {
        self.chars > 0
    }
}

/// 打开 PDF，重写所有 ToUnicode 流中的康熙部首，再原地存回。
pub fn fix_document(path: &Path) -> Result<FixReport, String> {
    let mut doc = Document::load(path).map_err(|error| format!("PDF 打不开：{}", error))?;

    // 先收集，避免边遍历边改。
    let mut targets: Vec<lopdf::ObjectId> = Vec::new();
    for object in doc.objects.values() {
        if let Object::Dictionary(dict) = object {
            if let Ok(Object::Reference(id)) = dict.get(b"ToUnicode") {
                targets.push(*id);
            }
        }
    }

    let mut report = FixReport::default();
    for id in targets {
        let Ok(Object::Stream(stream)) = doc.get_object(id) else {
            continue;
        };
        let Ok(content) = stream.decompressed_content() else {
            continue;
        };
        let Some((rewritten, changed)) = rewrite_cmap(&content) else {
            continue;
        };
        if changed == 0 {
            continue;
        }
        let Ok(Object::Stream(stream)) = doc.get_object_mut(id) else {
            continue;
        };
        // 重写后的内容是明文，压缩标记必须摘掉，否则读的人会按旧字典解压。
        stream.set_content(rewritten);
        stream.dict.remove(b"Filter");
        stream.dict.remove(b"DecodeParms");
        report.maps += 1;
        report.chars += changed;
    }

    if report.touched() {
        doc.save(path)
            .map_err(|error| format!("PDF 存不回去：{}", error))?;
    }
    Ok(report)
}

/// 把 CMap 里所有康熙部首都换成正字，其余字节原样保留。
///
/// 只做「就地替换」而不是整表重建：ToUnicode 一旦丢了条目，阅读器就会退回
/// 按字形猜字，猜出来的可能是完全不相干的字（实测「口」被猜成「又」）。
/// 保留原表结构、只改目标码位，就不会有这种连带损伤。
///
/// 返回 `None` 表示这张表看不懂（语法超出预期），调用方应当原样保留。
fn rewrite_cmap(content: &[u8]) -> Option<(Vec<u8>, usize)> {
    let text = std::str::from_utf8(content).ok()?;
    let tokens = tokenize(text);
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    let mut changed = 0usize;

    #[derive(PartialEq)]
    enum Block {
        None,
        Char,
        Range,
    }
    let mut block = Block::None;
    let mut index = 0usize;

    while index < tokens.len() {
        let token = &tokens[index];
        match token.text.as_str() {
            "beginbfchar" => {
                block = Block::Char;
                index += 1;
                continue;
            }
            "endbfchar" => {
                block = Block::None;
                index += 1;
                continue;
            }
            "beginbfrange" => {
                block = Block::Range;
                index += 1;
                continue;
            }
            "endbfrange" => {
                block = Block::None;
                index += 1;
                continue;
            }
            _ => {}
        }

        if block == Block::Char {
            let (Some(source), Some(target)) = (tokens.get(index), tokens.get(index + 1)) else {
                return None;
            };
            if !source.is_hex() || !target.is_hex() {
                index += 1;
                continue;
            }
            let units = parse_hex(&target.text)?;
            let (normalized, hits) = normalize_units(&units)?;
            if hits > 0 {
                changed += hits;
                edits.push((target.start, target.end, format_units(&normalized)));
            }
            index += 2;
            continue;
        }

        if block == Block::Range {
            let array_form = tokens.get(index + 2).map(|t| t.text == "[").unwrap_or(false);
            if array_form {
                // `<lo> <hi> [ <d1> <d2> … ]`
                let Some(hi) = tokens.get(index + 1) else {
                    return None;
                };
                if !tokens[index].is_hex() || !hi.is_hex() {
                    index += 1;
                    continue;
                }
                let lo = parse_hex(&tokens[index].text)?;
                let span = to_number(&hi_hex(&tokens[index + 1])?)? - to_number(&lo)? + 1;
                let mut cursor = index + 3;
                let mut seen = 0u32;
                while cursor < tokens.len() && tokens[cursor].text != "]" {
                    let item = &tokens[cursor];
                    if item.is_hex() {
                        let units = parse_hex(&item.text)?;
                        let (normalized, hits) = normalize_units(&units)?;
                        if hits > 0 {
                            changed += hits;
                            edits.push((item.start, item.end, format_units(&normalized)));
                        }
                        seen += 1;
                    }
                    cursor += 1;
                }
                if seen != span {
                    // 列表项数量和区间长度对不上，说明理解错了语法，整张放弃。
                    return None;
                }
                index = cursor + 1;
                continue;
            }

            let (Some(lo_token), Some(hi_token), Some(dest_token)) = (
                tokens.get(index),
                tokens.get(index + 1),
                tokens.get(index + 2),
            ) else {
                return None;
            };
            if !lo_token.is_hex() || !hi_token.is_hex() || !dest_token.is_hex() {
                index += 1;
                continue;
            }
            let lo = parse_hex(&lo_token.text)?;
            let hi = parse_hex(&hi_token.text)?;
            let dest = parse_hex(&dest_token.text)?;
            let lows = to_number(&lo)?;
            let highs = to_number(&hi)?;
            if highs < lows || hi.len() != lo.len() {
                return None;
            }
            let base = to_units(&dest)?;

            if highs == lows {
                let (normalized, hits) = normalize_units(&dest)?;
                if hits > 0 {
                    changed += hits;
                    edits.push((dest_token.start, dest_token.end, format_units(&normalized)));
                }
                index += 3;
                continue;
            }

            // 展开式区间：只要目标串里有部首，就得按逐项区间拆开，
            // 否则没法在一个「起点 + 递增」的写法里塞进不连续的码位。
            let mut expanded = String::new();
            let mut affected = false;
            for offset in 0..=(highs - lows) {
                let mut units = base.clone();
                if let Some(last) = units.last_mut() {
                    *last = last.wrapping_add(offset as u16);
                }
                let (normalized, hits) = normalize_values(&units)?;
                if hits > 0 {
                    affected = true;
                    changed += hits;
                }
                if !expanded.is_empty() {
                    expanded.push('\n');
                }
                expanded.push_str(&format!(
                    "{} {} {}",
                    hex_string(&number_to_bytes(lows + offset, lo.len())?),
                    hex_string(&number_to_bytes(lows + offset, lo.len())?),
                    format_units(&normalized)
                ));
            }
            if affected {
                edits.push((lo_token.start, dest_token.end, expanded));
            }
            index += 3;
            continue;
        }

        index += 1;
    }

    if changed == 0 {
        return Some((content.to_vec(), 0));
    }

    // 按出现顺序套用改动；字符串本身是 ASCII，字节下标可直接当字符下标用。
    let mut out = String::with_capacity(text.len() + edits.len() * 8);
    let mut cursor = 0usize;
    for (start, end, replacement) in edits {
        if start < cursor || end > text.len() {
            return None;
        }
        out.push_str(&text[cursor..start]);
        out.push_str(&replacement);
        cursor = end;
    }
    out.push_str(&text[cursor..]);
    Some((out.into_bytes(), changed))
}

/// CJK 部首补充区（U+2E80–U+2EFF）在 Unicode 里没有兼容分解，NFKC 对它无效。
/// 这张表是按系统字体里「某个部首字符和哪个汉字共用同一个字形」反推出来的：
/// 同一字形被拆成多个码位时，取其中的汉字那一个。
/// 重新生成的办法见 `docs/pdf-text-layer.md`。
const RADICAL_SUPPLEMENT: &[(u16, u16)] = &[
    (0x2E82, 0x4E5B),
    (0x2E83, 0x4E5A),
    (0x2E85, 0x4EBB),
    (0x2E89, 0x5202),
    (0x2E8E, 0x5140),
    (0x2E90, 0x5C22),
    (0x2E91, 0x5C23),
    (0x2E92, 0x5DF3),
    (0x2E93, 0x5E7A),
    (0x2E94, 0x5F51),
    (0x2E95, 0x5F50),
    (0x2E96, 0x5FC4),
    (0x2E98, 0x624C),
    (0x2E99, 0x6535),
    (0x2E9B, 0x65E1),
    (0x2E9E, 0x6B7A),
    (0x2E9F, 0x6BCD),
    (0x2EA0, 0x6C11),
    (0x2EA1, 0x6C35),
    (0x2EA2, 0x6C3A),
    (0x2EA3, 0x706C),
    (0x2EA6, 0x4E2C),
    (0x2EA8, 0x72AD),
    (0x2EA9, 0x738B),
    (0x2EAB, 0x76EE),
    (0x2EAD, 0x793B),
    (0x2EAF, 0x7CF9),
    (0x2EB0, 0x7E9F),
    (0x2EB1, 0x7F53),
    (0x2EB2, 0x7F52),
    (0x2EB4, 0x7F51),
    (0x2EB8, 0x7F8B),
    (0x2EB9, 0x8002),
    (0x2EBA, 0x8080),
    (0x2EBD, 0x81FC),
    (0x2EC0, 0x8279),
    (0x2EC1, 0x864E),
    (0x2EC2, 0x8864),
    (0x2EC3, 0x8980),
    (0x2EC4, 0x897F),
    (0x2EC5, 0x89C1),
    (0x2EC6, 0x89D2),
    (0x2EC8, 0x8BA0),
    (0x2EC9, 0x8D1D),
    (0x2ECB, 0x8F66),
    (0x2ECE, 0x8FB6),
    (0x2ED0, 0x9485),
    (0x2ED1, 0x9577),
    (0x2ED2, 0x9578),
    (0x2ED3, 0x957F),
    (0x2ED4, 0x95E8),
    (0x2ED8, 0x9752),
    (0x2ED9, 0x97E6),
    (0x2EDA, 0x9875),
    (0x2EDB, 0x98CE),
    (0x2EDC, 0x98DE),
    (0x2EDD, 0x98DF),
    (0x2EDF, 0x98E0),
    (0x2EE0, 0x9963),
    (0x2EE2, 0x9A6C),
    (0x2EE3, 0x9AA8),
    (0x2EE4, 0x9B3C),
    (0x2EE5, 0x9C7C),
    (0x2EE6, 0x9E1F),
    (0x2EE7, 0x9E75),
    (0x2EE8, 0x9EA6),
    (0x2EE9, 0x9EC4),
    (0x2EEA, 0x9EFE),
    (0x2EEB, 0x6589),
    (0x2EEC, 0x9F50),
    (0x2EED, 0x6B6F),
    (0x2EEE, 0x9F7F),
    (0x2EEF, 0x9F8D),
    (0x2EF0, 0x9F99),
    (0x2EF1, 0x9F9C),
    (0x2EF2, 0x4E80),
    (0x2EF3, 0x9F9F),
];

/// 部首补充区的字符换成对应的汉字；不在表里返回 `None`。
fn radical_replacement(ch: char) -> Option<char> {
    let code = ch as u16;
    if !(0x2E80..=0x2EFF).contains(&code) {
        return None;
    }
    RADICAL_SUPPLEMENT
        .binary_search_by_key(&code, |(radical, _)| *radical)
        .ok()
        .map(|index| char::from_u32(RADICAL_SUPPLEMENT[index].1 as u32))
        .flatten()
}

/// 把一串 UTF-16 码元按 NFKC 归一化，返回新串和命中的部首个数。
fn normalize_units(bytes: &[u8]) -> Option<(Vec<u16>, usize)> {
    let units = to_units(bytes)?;
    normalize_values(&units)
}

fn normalize_values(units: &[u16]) -> Option<(Vec<u16>, usize)> {
    let mut out = String::with_capacity(units.len());
    let mut hits = 0usize;
    for unit in units {
        let ch = char::from_u32(*unit as u32)?;
        if let Some(replacement) = radical_replacement(ch) {
            hits += 1;
            out.push(replacement);
        } else if (KANGXI_START..=KANGXI_END).contains(&ch) {
            hits += 1;
            out.extend(ch.to_string().nfkc());
        } else {
            out.push(ch);
        }
    }
    Some((out.encode_utf16().collect(), hits))
}

/// 一个 token：原文片段在整体文本里的起止位置。
#[derive(Debug)]
struct Token {
    text: String,
    start: usize,
    end: usize,
}

impl Token {
    fn is_hex(&self) -> bool {
        self.text.starts_with('<') && self.text.ends_with('>') && self.text.len() > 2
    }
}

/// 把 CMap 文本切成 token：十六进制串保留尖括号形式，结构符号单独成词。
fn tokenize(text: &str) -> Vec<Token> {
    let mut tokens = Vec::new();
    let bytes = text.as_bytes();
    let mut index = 0usize;
    while index < bytes.len() {
        let byte = bytes[index];
        match byte {
            b'<' => {
                if bytes.get(index + 1) == Some(&b'<') {
                    index += 2;
                    continue;
                }
                let start = index;
                index += 1;
                while index < bytes.len() && bytes[index] != b'>' {
                    index += 1;
                }
                index = (index + 1).min(bytes.len());
                tokens.push(Token {
                    text: text[start..index].to_string(),
                    start,
                    end: index,
                });
            }
            b'[' | b']' => {
                tokens.push(Token {
                    text: (byte as char).to_string(),
                    start: index,
                    end: index + 1,
                });
                index += 1;
            }
            _ if byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-' => {
                let start = index;
                while index < bytes.len()
                    && (bytes[index].is_ascii_alphanumeric()
                        || bytes[index] == b'_'
                        || bytes[index] == b'-')
                {
                    index += 1;
                }
                tokens.push(Token {
                    text: text[start..index].to_string(),
                    start,
                    end: index,
                });
            }
            _ => index += 1,
        }
    }
    tokens
}

/// `<00E9>` → `[0x00, 0xE9]`。
fn parse_hex(token: &str) -> Option<Vec<u8>> {
    let inner = token.strip_prefix('<')?.strip_suffix('>')?;
    if inner.is_empty() || inner.len() % 2 != 0 {
        return None;
    }
    let mut bytes = Vec::with_capacity(inner.len() / 2);
    let raw = inner.as_bytes();
    let mut index = 0;
    while index < raw.len() {
        let pair = std::str::from_utf8(&raw[index..index + 2]).ok()?;
        bytes.push(u8::from_str_radix(pair, 16).ok()?);
        index += 2;
    }
    Some(bytes)
}

fn hi_hex(token: &Token) -> Option<Vec<u8>> {
    parse_hex(&token.text)
}

/// 字节串按大端整数解释（区间端点用）。
fn to_number(bytes: &[u8]) -> Option<u32> {
    if bytes.len() > 4 {
        return None;
    }
    let mut value = 0u32;
    for byte in bytes {
        value = (value << 8) | *byte as u32;
    }
    Some(value)
}

fn number_to_bytes(value: u32, len: usize) -> Option<Vec<u8>> {
    if len == 0 || len > 4 || (len < 4 && value >= (1u32 << (len * 8))) {
        return None;
    }
    Some(value.to_be_bytes()[4 - len..].to_vec())
}

/// 目标串按 UTF-16BE 码元解释。
fn to_units(bytes: &[u8]) -> Option<Vec<u16>> {
    if bytes.is_empty() || bytes.len() % 2 != 0 {
        return None;
    }
    Some(
        bytes
            .chunks(2)
            .map(|pair| ((pair[0] as u16) << 8) | pair[1] as u16)
            .collect(),
    )
}

/// `<4E00>`。
fn hex_string(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2 + 2);
    out.push('<');
    for byte in bytes {
        out.push_str(&format!("{:02X}", byte));
    }
    out.push('>');
    out
}

/// `<4E00>`：UTF-16 码元按四位数写。
fn format_units(units: &[u16]) -> String {
    let mut out = String::with_capacity(units.len() * 4 + 2);
    out.push('<');
    for unit in units {
        out.push_str(&format!("{:04X}", unit));
    }
    out.push('>');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n\
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n\
1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
2 beginbfchar\n<0003> <2F00>\n<0004> <0041>\nendbfchar\n\
1 beginbfrange\n<0010> <0013> <2F01>\nendbfrange\n\
endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";

    #[test]
    fn kangxi_radicals_become_ideographs() {
        let (rewritten, changed) = rewrite_cmap(SAMPLE.as_bytes()).expect("应当能解析");
        assert_eq!(changed, 5, "1 个 bfchar 部首 + bfrange 展开的 4 个部首");
        let text = String::from_utf8(rewritten).unwrap();
        // U+2F00 → U+4E00（一），U+2F01 → U+4E28（丨）
        assert!(text.contains("<0003> <4E00>"), "部首应映射回正字：{}", text);
        assert!(text.contains("<0004> <0041>"), "普通字符不该被动：{}", text);
        // 展开式区间要拆成逐项，四对源码各自对上自己的正字
        assert!(text.contains("<0010> <0010> <4E28>"), "{}", text);
        assert!(text.contains("<0013> <0013> <4E59>"), "{}", text);
        assert!(!text.contains("2F00") && !text.contains("2F01"));
        // 没涉及部首的部分逐字节保留，包括头尾的字典与收尾指令
        assert!(text.starts_with("/CIDInit /ProcSet findresource begin"));
        assert!(text.ends_with("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n"));
    }

    #[test]
    fn already_clean_map_is_untouched() {
        let clean = "/CIDInit /ProcSet findresource begin\nbegincmap\n\
1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
1 beginbfchar\n<0003> <4E00>\nendbfchar\nendcmap\nend\nend\n";
        let (rewritten, changed) = rewrite_cmap(clean.as_bytes()).expect("应当能解析");
        assert_eq!(changed, 0);
        assert_eq!(rewritten, clean.as_bytes());
    }

    #[test]
    fn unsupported_syntax_is_left_alone() {
        // 目标串长度为奇数，看不懂就整体放弃，不能改成半成品。
        let broken = "1 beginbfchar\n<0003> <2F0>\nendbfchar\n";
        assert!(rewrite_cmap(broken.as_bytes()).is_none());
    }

    #[test]
    fn radical_supplement_becomes_ideograph() {
        // 部首补充区没有 NFKC 分解，必须靠表：⺫→目、⺴→网、⺽→臼。
        let supplement = "1 beginbfchar\n<0003> <2EAB>\n<0004> <2EB4>\n<0005> <2EBD>\nendbfchar\n";
        let (rewritten, changed) = rewrite_cmap(supplement.as_bytes()).expect("应当能解析");
        assert_eq!(changed, 3);
        let text = String::from_utf8(rewritten).unwrap();
        assert!(text.contains("<0003> <76EE>"), "{}", text);
        assert!(text.contains("<0004> <7F51>"), "{}", text);
        assert!(text.contains("<0005> <81FC>"), "{}", text);
    }

    #[test]
    fn array_form_bfrange_is_supported() {
        let array = "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
1 beginbfrange\n<0020> <0021> [<2F02> <0042>]\nendbfrange\n";
        let (rewritten, changed) = rewrite_cmap(array.as_bytes()).expect("应当能解析");
        assert_eq!(changed, 1);
        let text = String::from_utf8(rewritten).unwrap();
        assert!(text.contains("<0020> <0021> [<4E36> <0042>]"), "{}", text);
    }
}