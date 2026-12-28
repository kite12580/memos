//! Markup helpers the templates call for the pieces they repeat.

use std::fmt::{self, Write};
use std::sync::OnceLock;

static SPRITE: OnceLock<String> = OnceLock::new();

/// Where icons come from: the sprite's URL, set once at startup.
pub fn set_sprite(url: String) {
    let _ = SPRITE.set(url);
}

fn sprite() -> &'static str {
    SPRITE.get().map_or("", String::as_str)
}

/// Markup that is already escaped.
pub struct Html(pub String);

impl fmt::Display for Html {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl askama::filters::HtmlSafe for Html {}

pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// A Lucide icon from the page's sprite.
pub fn icon(name: &str, class: &str) -> Html {
    let mut s = String::with_capacity(220);
    let _ = write!(
        s,
        r##"<svg class="lucide lucide-{name}{}{class}" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="{}#i-{name}"/></svg>"##,
        if class.is_empty() { "" } else { " " },
        sprite()
    );
    Html(s)
}

/// memos' UserAvatar: the picture, or a portrait tinted by the name.
pub fn avatar(size: &str, src: Option<&str>, name: &str) -> Html {
    if let Some(src) = src {
        return Html(format!(
            r#"<div class="flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-mu-line {size}" aria-hidden="true"><img class="size-full object-cover" src="{}" decoding="async" loading="lazy" alt=""></div>"#,
            escape(src)
        ));
    }
    let mut hash: i32 = 0;
    for c in name.trim().to_lowercase().chars() {
        hash = hash.wrapping_mul(31).wrapping_add(c as i32);
    }
    let hue = if name.trim().is_empty() { 330 } else { (hash as u32 % 12) * 30 };
    Html(format!(
        r##"<div class="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[oklch(0.82_0.09_var(--avatar-hue))] text-[oklch(0.5_0.1_var(--avatar-hue))] [[data-theme=dark]_&amp;]:bg-[oklch(0.42_0.09_var(--avatar-hue))] [[data-theme=dark]_&amp;]:text-[oklch(0.85_0.06_var(--avatar-hue))] {size}" aria-hidden="true" style="--avatar-hue: {hue}deg;"><svg class="lucide lucide-user-round size-full translate-y-[12.5%] [&amp;_circle]:-translate-y-px [&amp;_path]:origin-center [&amp;_path]:scale-x-110" width="24" height="24" fill="currentColor" stroke="currentColor" stroke-width="0" aria-hidden="true"><use href="{}#i-user-round"/></svg></div>"##,
        sprite()
    ))
}

/// The memos mark at `width`×`height`.
pub fn mark(width: u32, height: u32) -> Html {
    Html(format!(
        r##"<svg viewBox="112 32 288 448" width="{width}" height="{height}" fill="currentColor" aria-hidden="true" focusable="false" class="memos-mark shrink-0 text-mu-primary"><use href="{}#memos-mark"/></svg>"##,
        sprite()
    ))
}

fn slot(name: &str, size: &str) -> Html {
    Html(format!(
        r##"<span class="flex size-5 shrink-0 items-center justify-center" aria-hidden="true">{}</span>"##,
        icon(name, &format!("{size} me-auto shrink-0 text-mu-text-secondary/70 group-data-current:text-current group-data-checked:text-mu-primary"))
    ))
}

/// The 20px slot sidebar rows put their icon in.
pub fn row_icon(name: &str) -> Html {
    slot(name, "mu-icon")
}

/// A tag row's #, one icon step below the other rows'.
pub fn tag_mark() -> Html {
    slot("hash", "mu-icon-sm")
}

/// A file's name on a metadata row: on phones, where the row leaves out the type, a short
/// extension stays visible when the name is cut.
pub fn filename(name: &str) -> Html {
    let ext = name.rfind('.').filter(|&at| {
        let ext = &name[at + 1..];
        at > 0 && (1..=8).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric())
    });
    Html(match ext {
        Some(at) => format!(
            r#"<span class="min-w-0 flex-1 truncate text-mu-text max-sm:flex"><span class="truncate">{}</span><span class="shrink-0">{}</span></span>"#,
            escape(&name[..at]),
            escape(&name[at..])
        ),
        None => format!(r#"<span class="min-w-0 flex-1 truncate text-mu-text">{}</span>"#, escape(name)),
    })
}

/// The hue memos tints a selected reaction with, by its first character.
pub fn reaction_hue(emoji: &str) -> u32 {
    match emoji.chars().next().unwrap_or_default() {
        '❤' | '💕' | '💖' | '💗' | '💓' | '💞' | '💘' | '💝' | '🩷' | '😍' | '🥰' | '😘' | '🌸' => 355,
        '🔥' | '🧡' | '💥' | '💯' | '😡' | '🤬' => 40,
        '👍' | '👎' | '👏' | '🤝' | '💪' | '💛' | '⭐' | '🌟' | '✨' | '😀'..='🙏' => 75,
        '✅' | '💚' | '🌱' | '🌿' | '🍀' => 150,
        '🎉' | '🥳' | '🚀' | '💜' | '🦄' => 295,
        _ => 255,
    }
}

pub fn human_size(bytes: i64) -> String {
    const UNITS: [&str; 4] = ["KB", "MB", "GB", "TB"];
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let mut v = bytes as f64 / 1024.0;
    let mut unit = 0;
    while v >= 1024.0 && unit < UNITS.len() - 1 {
        v /= 1024.0;
        unit += 1;
    }
    if v < 10.0 {
        format!("{v:.1} {}", UNITS[unit])
    } else {
        format!("{v:.0} {}", UNITS[unit])
    }
}

/// `2026-11-19T18:29:46.000Z`, as `<relative-time>` and `<time>` take it.
pub fn iso(ts: i64) -> String {
    jiff::Timestamp::from_second(ts)
        .map(|t| t.strftime("%Y-%m-%dT%H:%M:%S.000Z").to_string())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes() {
        assert_eq!(human_size(10), "10 B");
        assert_eq!(human_size(1536), "1.5 KB");
        assert_eq!(human_size(5 * 1024 * 1024), "5.0 MB");
        assert_eq!(human_size(50 * 1024 * 1024), "50 MB");
    }

    #[test]
    fn avatar_hue_follows_memos() {
        assert!(avatar("", None, "").0.contains("--avatar-hue: 330deg"));
        assert!(avatar("", None, "a").0.contains("--avatar-hue: 30deg"));
        assert!(avatar("", Some("/avatar?v=1"), "a").0.contains(r#"src="/avatar?v=1""#));
    }

    #[test]
    fn times() {
        assert_eq!(iso(1_763_576_986), "2025-11-19T18:29:46.000Z");
    }
}
