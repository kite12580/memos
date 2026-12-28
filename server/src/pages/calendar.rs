use crate::app::App;
use crate::content;
use crate::db::attachments::{self as atts, Kind};
use crate::db::memos;
use crate::query::{Atom, Term};
use crate::h;
use crate::http::{Request, Response};
use crate::views::{self as v, Ctx, Sidebar};
use askama::Template;
use jiff::Timestamp;
use jiff::civil::Date;
use std::collections::BTreeMap;
use std::sync::Arc;

const MONTHS: [&str; 12] = [
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December",
];

/// memos' DAY_CELL_FILLS: an empty day, then the quarter of the busiest day a count reaches.
const DAY_CELL_FILLS: [&str; 5] = [
    "bg-mu-surface hover:bg-mu-hover",
    "bg-mu-primary/4 hover:bg-mu-primary/6",
    "bg-mu-primary/6 hover:bg-mu-primary/8",
    "bg-mu-primary/8 hover:bg-mu-primary/10",
    "bg-mu-primary/10 hover:bg-mu-primary/12",
];
const CELL: &str = "group/day relative flex min-h-14 min-w-0 flex-col overflow-hidden px-1.5 py-2 max-md:py-1.5 text-start no-underline transition-colors sm:px-3 sm:min-h-20 md:min-h-[5.5rem]";
const CELL_BORDER: &str = "border border-mu-line/70 border-s-transparent border-t-transparent mu-focus focus-visible:border-mu-focus";
const TODAY_BADGE: &str = "inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-mu-md px-[5px] bg-mu-primary text-mu-on-primary";
const OPEN_BADGE: &str = "inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-mu-md px-[5px] bg-mu-text/10 text-mu-text";
const WEEKDAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/// Memos one day's panel lists; a day holds far fewer.
const DAY_LIMIT: usize = 500;
/// Rows a day carries for the page script, which shows as many as its cell fits.
const MAX_ROWS: usize = 20;
/// Lines a cell shows until the script has measured it, alone and above photos.
const LINES: usize = 3;
const LINES_WITH_IMAGES: usize = 2;
const MAX_IMAGES: usize = 2;

pub struct Day {
    pub date: String,
    pub href: String,
    pub label: String,
    pub day: i8,
    pub in_month: bool,
    pub focus: bool,
    pub open: bool,
    pub today: bool,
    pub class: String,
    pub numeral: &'static str,
    /// The numeral's look when the day is not open, which the page script restores.
    pub numeral_base: &'static str,
    pub has_memos: bool,
    pub rows: Vec<Excerpt>,
    /// Memos with something to read, and those a blurred tag hides.
    pub excerpts: usize,
    pub hidden: usize,
    pub images: Vec<String>,
}

impl Day {
    /// A day's only memo keeps a short excerpt; among several, each gets its first line.
    pub fn lone(&self) -> bool {
        self.excerpts == 1 && self.hidden == 0
    }

    pub fn lines(&self) -> usize {
        if self.images.is_empty() { LINES } else { LINES_WITH_IMAGES }
    }
}

#[derive(Clone)]
pub struct Excerpt {
    pub text: String,
    pub code: bool,
}

impl Excerpt {
    pub fn first_line(&self) -> &str {
        self.text.lines().next().unwrap_or("")
    }
}

pub struct Calendar {
    pub key: String,
    /// The view and search the month is narrowed by, as a query string for its links.
    pub qs: String,
    pub title: String,
    pub prev: String,
    pub next: String,
    pub today_href: String,
    pub today_open: bool,
    pub today: String,
    pub current: String,
    pub weekdays: [&'static str; 7],
    pub days: Vec<Day>,
}

#[derive(Template)]
#[template(path = "pages/calendar.html")]
struct CalendarPage<'a> {
    c: Ctx<'a>,
    sb: Sidebar,
    title: String,
    cal: Calendar,
    panel: Option<DayPanel>,
}

/// memos' MemoPanel for one day: its memos and a composer that dates new memos to it.
pub struct DayPanel {
    pub date: String,
    pub label: String,
    pub close_href: String,
    pub cards: Vec<v::Card>,
    pub composer: super::Composer,
}

#[derive(Template)]
#[template(path = "partials/day_panel.html")]
struct DayPanelFragment<'a> {
    c: Ctx<'a>,
    panel: DayPanel,
}

struct DayMemo {
    ts: i64,
    content: String,
    html: String,
    files: Vec<atts::Attachment>,
}

#[derive(Default)]
struct Summary {
    count: usize,
    excerpts: Vec<Excerpt>,
    hidden: usize,
    images: Vec<String>,
}

fn parse_month(s: &str) -> Option<Date> {
    let (y, m) = s.split_once('-')?;
    if y.len() != 4 || m.is_empty() || m.len() > 2 {
        return None;
    }
    Date::new(y.parse().ok()?, m.parse().ok()?, 1).ok()
}

fn parse_day(s: &str) -> Option<Date> {
    let d: Date = s.parse().ok()?;
    (s.len() == 10).then_some(d)
}

fn month_key(d: Date) -> String {
    d.strftime("%Y-%m").to_string()
}

fn shift(d: Date, months: i64) -> Date {
    d.checked_add(jiff::Span::new().months(months)).unwrap_or(d)
}

fn level(count: usize, max: usize) -> usize {
    if count == 0 {
        return 0;
    }
    let ratio = count as f64 / max.max(1) as f64;
    if ratio > 0.75 {
        4
    } else if ratio > 0.5 {
        3
    } else if ratio > 0.25 {
        2
    } else {
        1
    }
}

/// Each day's count, one excerpt per memo with something to read, its text or
/// else its file's name, and up to two photos, one per memo. A blurred memo
/// counts but shows nothing.
fn summarize(c: &Ctx, memos: &[DayMemo]) -> BTreeMap<String, Summary> {
    let mut out: BTreeMap<String, Summary> = BTreeMap::new();
    for m in memos {
        let Ok(t) = Timestamp::from_second(m.ts) else { continue };
        let date = t.to_zoned_datetime(c.prefs.tz.clone()).date().strftime("%Y-%m-%d").to_string();
        let s = out.entry(date).or_default();
        s.count += 1;
        if c.tags.blurs(&m.html) {
            s.hidden += 1;
            continue;
        }
        let file = || m.files.iter().find(|a| a.kind != Kind::Image && a.motion.is_none()).map(|a| (a.filename.clone(), false));
        s.excerpts.extend(content::excerpt(&m.content).or_else(file).map(|(text, code)| Excerpt { text, code }));
        if s.images.len() < MAX_IMAGES {
            let attached = m.files.iter().filter(|a| a.kind == Kind::Image).map(|a| v::thumb_url(c.base, a));
            let written = content::image_sources(&m.html).into_iter().filter_map(|src| match content::managed_uid(&src, c.base) {
                Some(uid) => m.files.iter().find(|a| a.uid == uid && a.kind == Kind::Image).map(|a| v::thumb_url(c.base, a)),
                None => Some(src),
            });
            if let Some(src) = written.chain(attached).find(|src| !s.images.contains(src)) {
                s.images.push(src);
            }
        }
    }
    out
}

fn build(c: &Ctx, start: Date, memos: &[DayMemo], open: Option<&str>, qs: &str) -> Calendar {
    let t = &c.t;
    let summaries = summarize(c, memos);
    let max = summaries.values().map(|s| s.count).max().unwrap_or(1);
    let today = v::today(c.now, &c.prefs.tz);
    let today_key = today.strftime("%Y-%m-%d").to_string();
    let key = month_key(start);
    let current = month_key(today);
    let focus = open.map(str::to_string).unwrap_or_else(|| if current == key { today_key.clone() } else { format!("{key}-01") });
    let lead = start.weekday().to_sunday_zero_offset() as i64;
    let first = start.checked_sub(jiff::Span::new().days(lead)).unwrap_or(start);
    let total = (lead + start.days_in_month() as i64 + 6) / 7 * 7;
    let days = (0..total)
        .filter_map(|i| first.checked_add(jiff::Span::new().days(i)).ok().map(|d| (i, d)))
        .map(|(i, d)| {
            let date = d.strftime("%Y-%m-%d").to_string();
            let in_month = d.month() == start.month();
            let s = if in_month { summaries.get(&date) } else { None };
            let count = s.map_or(0, |s| s.count);
            let mut class = CELL.to_string();
            class.push_str(match i {
                0 => " rounded-ss-mu-lg",
                6 => " rounded-se-mu-lg",
                _ if i == total - 7 => " rounded-es-mu-lg",
                _ if i == total - 1 => " rounded-ee-mu-lg",
                _ => "",
            });
            class.push(' ');
            class.push_str(CELL_BORDER);
            if i % 7 == 6 {
                class.push_str(" border-e-transparent");
            }
            if i >= total - 7 {
                class.push_str(" border-b-transparent");
            }
            class.push(' ');
            class.push_str(if in_month { DAY_CELL_FILLS[level(count, max)] } else { "bg-mu-well/25 hover:bg-mu-hover" });
            let today = date == today_key;
            let open = open == Some(date.as_str());
            let numeral_base = if today {
                TODAY_BADGE
            } else if !in_month {
                "text-mu-text-secondary/40"
            } else if count > 0 {
                "text-mu-text"
            } else {
                "text-mu-text-secondary"
            };
            Day {
                href: format!("{}/calendar/{date}{qs}", c.base),
                label: v::day_label(t, count, &date, c.prefs.by_updated),
                focus: date == focus,
                numeral: if open && !today { OPEN_BADGE } else { numeral_base },
                numeral_base,
                open,
                today,
                day: d.day(),
                in_month,
                class,
                has_memos: count > 0,
                rows: s.map(|s| s.excerpts.iter().take(MAX_ROWS).cloned().collect()).unwrap_or_default(),
                excerpts: s.map_or(0, |s| s.excerpts.len()),
                hidden: s.map_or(0, |s| s.hidden),
                images: s.map(|s| s.images.clone()).unwrap_or_default(),
                date,
            }
        })
        .collect();
    let cal_href = |d: Date| format!("{}/calendar/{}{qs}", c.base, month_key(d));
    Calendar {
        qs: qs.to_string(),
        title: format!("{} {}", MONTHS[start.month() as usize - 1], start.year()),
        prev: cal_href(shift(start, -1)),
        next: cal_href(shift(start, 1)),
        today_href: if current == key && open != Some(today_key.as_str()) {
            format!("{}/calendar/{today_key}{qs}", c.base)
        } else {
            format!("{}/calendar{qs}", c.base)
        },
        today_open: open == Some(today_key.as_str()),
        today: today_key,
        weekdays: [
            t.s("common.days.sun"),
            t.s("common.days.mon"),
            t.s("common.days.tue"),
            t.s("common.days.wed"),
            t.s("common.days.thu"),
            t.s("common.days.fri"),
            t.s("common.days.sat"),
        ],
        key,
        current,
        days,
    }
}

pub async fn calendar(app: &Arc<App>, req: &Request, month: Option<&str>) -> Response {
    let c = app.ctx(req);
    let etag = match super::validator(app, req, &c) {
        Ok(etag) => etag,
        Err(not_modified) => return not_modified,
    };
    let open = month.and_then(parse_day);
    let start = match month {
        Some(m) => match open.map(|d| v::month_start(d.year(), d.month())).or_else(|| parse_month(m)) {
            Some(d) => d,
            None => {
                let year = m.parse::<i16>().ok().filter(|y| (100..=9999).contains(y) && *y != v::today(c.now, &c.prefs.tz).year());
                return Response::redirect(&format!("{}/calendar{}", c.base, year.map(|y| format!("/{y:04}-01")).unwrap_or_default()));
            }
        },
        None => {
            let today = v::today(c.now, &c.prefs.tz);
            v::month_start(today.year(), today.month())
        }
    };
    let (from, to) = v::month_range(start, &c.prefs.tz);
    let ts = if c.prefs.by_updated { "updated_ts" } else { "created_ts" };
    let (view_id, q) = super::view_and_query(req);
    let terms = crate::query::parse(&q);
    let qs = super::with_query("", view_id, &q);
    let tz = c.prefs.tz.clone();
    let app2 = app.clone();
    let filter = terms.clone();
    let data = app
        .db
        .with(move |conn| {
            let views = crate::db::views::list(conn)?;
            let all = filtered(&views, view_id, filter);
            let (conds, params) = in_range(&all, &tz, ts, from, to);
            let rows = conn
                .prepare(&format!("SELECT m.id, m.{ts}, m.content, m.html FROM memo m WHERE {conds} ORDER BY m.{ts}, m.uid"))?
                .query_map(rusqlite::params_from_iter(params.iter()), |r| Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
                .collect::<rusqlite::Result<Vec<(i64, i64, String, String)>>>()?;
            let ids: Vec<i64> = rows.iter().map(|r| r.0).collect();
            let mut files = atts::for_memos(conn, &ids)?;
            let memos: Vec<DayMemo> = rows
                .into_iter()
                .map(|(id, ts, content, html)| DayMemo {
                    ts,
                    content,
                    html,
                    files: files.remove(&id).unwrap_or_default(),
                })
                .collect();
            Ok((memos, views, app2.tag_counts(conn)?))
        })
        .await;
    let (memos, views, tags) = match data {
        Ok(d) => d,
        Err(e) => return e.into(),
    };
    let links = super::Filters {
        path: format!("{}/calendar/{}", c.base, month_key(start)),
        view: view_id,
        terms: terms.clone(),
    };
    let sb = Sidebar {
        active: "calendar",
        views: Some(super::view_rows(&views, &links)),
        active_view: view_id.filter(|id| views.iter().any(|w| w.id == *id)),
        tags: Some(v::tag_rows(&tags, c.prefs.tag_tree, super::active_tag(&terms).as_deref(), &|t| links.tag(t))),
        ..Default::default()
    };
    let open_key = open.map(|d| d.strftime("%Y-%m-%d").to_string());
    let panel = match open {
        Some(d) => match day_panel(app, &c, d, view_id, terms, &qs).await {
            Ok(p) => Some(p),
            Err(e) => return e.into(),
        },
        None => None,
    };
    let p = CalendarPage {
        title: c.page_title(c.t.s("common.calendar")),
        cal: build(&c, start, &memos, open_key.as_deref(), &qs),
        panel,
        sb,
        c,
    };
    super::page(&etag, &p)
}

/// The condition for top-level memos from `from` up to `to` that match `terms`.
fn in_range(terms: &[Term], tz: &jiff::tz::TimeZone, ts: &str, from: i64, to: i64) -> (String, Vec<rusqlite::types::Value>) {
    let (mut conds, mut params) = crate::query::to_sql(terms, tz, ts);
    conds.insert(0, format!("m.parent_id IS NULL AND m.archived = 0 AND m.{ts} >= ? AND m.{ts} < ?"));
    params.splice(0..0, [from.into(), to.into()]);
    (conds.join(" AND "), params)
}

/// The month's filter: the chosen view's query and the search, as on Home.
fn filtered(views: &[crate::db::views::View], view: Option<i64>, terms: Vec<Term>) -> Vec<Term> {
    let mut all = view
        .and_then(|id| views.iter().find(|w| w.id == id))
        .map(|w| crate::query::parse(&w.query))
        .unwrap_or_default();
    all.extend(terms);
    all
}

async fn day_panel(app: &Arc<App>, c: &Ctx<'_>, day: Date, view: Option<i64>, terms: Vec<Term>, qs: &str) -> Result<DayPanel, crate::db::DbError> {
    let date = day.strftime("%Y-%m-%d").to_string();
    let mut lq = super::list_query(c, super::Scope::Home, vec![], None);
    let on = Atom::On(date.clone());
    lq.order.asc = true;
    lq.limit = DAY_LIMIT;
    let by_updated = c.prefs.by_updated;
    let (ms, extras) = app
        .db
        .with(move |conn| {
            let mut lq = lq;
            lq.terms = filtered(&crate::db::views::list(conn)?, view, terms);
            lq.terms.push(Term { neg: false, atom: on });
            let (mut ms, _) = memos::list(conn, &lq)?;
            ms.sort_by_key(|m| (if by_updated { m.updated_ts } else { m.created_ts }, m.id));
            let extras = super::Extras::load(conn, &ms, true)?;
            Ok((ms, extras))
        })
        .await?;
    let mut composer = super::Composer::new(c);
    composer.mode = "day";
    Ok(DayPanel {
        label: format!(
            "{}, {} {}",
            WEEKDAYS[day.weekday().to_sunday_zero_offset() as usize],
            MONTHS[day.month() as usize - 1],
            day.day()
        ),
        close_href: format!("{}/calendar/{}{qs}", c.base, month_key(day)),
        cards: super::cards(c, &ms, &extras, false),
        composer,
        date,
    })
}

/// The open day's panel, for the page script to show without reloading the month.
pub async fn day_fragment(app: &Arc<App>, req: &Request) -> Response {
    let c = app.ctx(req);
    let Some(day) = req.query("d").as_deref().and_then(parse_day) else {
        return Response::error(400, "d must be a date");
    };
    let (view_id, q) = super::view_and_query(req);
    let qs = super::with_query("", view_id, &q);
    match day_panel(app, &c, day, view_id, crate::query::parse(&q), &qs).await {
        Ok(panel) => super::html(&DayPanelFragment { c, panel }).with("cache-control", "private, no-cache"),
        Err(e) => e.into(),
    }
}

pub struct YearMonth {
    pub key: String,
    pub name: &'static str,
    pub href: String,
    pub label: String,
    pub shown: bool,
    pub total: usize,
    pub height: i64,
    pub empty: String,
    pub active: String,
    pub current: String,
}

/// memos' CalendarYear, the month picker: a heatmap for each month of one year.
#[derive(Template)]
#[template(path = "partials/calendar_year.html")]
struct YearFragment<'a> {
    c: Ctx<'a>,
    year: i16,
    /// The month that takes Tab: the one shown, or January of another year.
    tab_stop: String,
    months: Vec<YearMonth>,
}

fn year_month(c: &Ctx, start: Date, counts: &BTreeMap<Date, usize>, shown: &str, qs: &str) -> YearMonth {
    let today = v::today(c.now, &c.prefs.tz);
    let lead = start.weekday().to_sunday_zero_offset() as i64;
    let days = start.days_in_month() as i64;
    let (mut empty, mut active, mut current, mut total) = (String::new(), String::new(), String::new(), 0);
    for (i, day) in (1..=days).enumerate() {
        let cell = lead + i as i64;
        let (x, y) = (cell % 7 * 12, cell / 7 * 12);
        let date = Date::constant(start.year(), start.month(), day as i8);
        let count = counts.get(&date).copied().unwrap_or(0);
        total += count;
        let square = || format!("M{} {y}h8q1 0 1 1v8q0 1-1 1h-8q-1 0-1-1v-8q0-1 1-1z", x + 1);
        if date == today {
            current = square();
        } else if count > 0 {
            active.push_str(&square());
        } else {
            empty.push_str(&format!("M{} {}a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", x + 3, y + 5));
        }
    }
    let key = month_key(start);
    YearMonth {
        name: MONTHS[start.month() as usize - 1],
        href: format!("{}/calendar/{key}{qs}", c.base),
        label: v::day_label(&c.t, total, &key, c.prefs.by_updated),
        shown: key == shown,
        height: (lead + days + 6) / 7 * 12,
        key,
        total,
        empty,
        active,
        current,
    }
}

pub async fn year_fragment(app: &Arc<App>, req: &Request) -> Response {
    let c = app.ctx(req);
    let Some(year) = req.query("y").and_then(|y| y.parse::<i16>().ok()).filter(|y| (100..=9999).contains(y)) else {
        return Response::error(400, "y must be a year");
    };
    let shown = req.query("shown").unwrap_or_default();
    let (view_id, q) = super::view_and_query(req);
    let qs = super::with_query("", view_id, &q);
    let tz = c.prefs.tz.clone();
    let (from, _) = v::month_range(Date::constant(year, 1, 1), &tz);
    let (_, to) = v::month_range(Date::constant(year, 12, 1), &tz);
    let ts = if c.prefs.by_updated { "updated_ts" } else { "created_ts" };
    let terms = crate::query::parse(&q);
    let data = app
        .db
        .with(move |conn| {
            let all = filtered(&crate::db::views::list(conn)?, view_id, terms);
            let (conds, params) = in_range(&all, &tz, ts, from, to);
            let times = conn
                .prepare(&format!("SELECT m.{ts} FROM memo m WHERE {conds}"))?
                .query_map(rusqlite::params_from_iter(params.iter()), |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<i64>>>()?;
            Ok(times)
        })
        .await;
    let times = match data {
        Ok(d) => d,
        Err(e) => return e.into(),
    };
    let mut counts: BTreeMap<Date, usize> = BTreeMap::new();
    for t in times.into_iter().filter_map(|t| Timestamp::from_second(t).ok()) {
        *counts.entry(t.to_zoned_datetime(c.prefs.tz.clone()).date()).or_default() += 1;
    }
    let months: Vec<YearMonth> = (1..=12).map(|m| year_month(&c, Date::constant(year, m, 1), &counts, &shown, &qs)).collect();
    let tab_stop = months.iter().find(|m| m.shown).unwrap_or(&months[0]).key.clone();
    super::html(&YearFragment { c, year, tab_stop, months }).with("cache-control", "private, no-cache")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn months() {
        assert_eq!(parse_month("2026-11"), Some(Date::constant(2026, 11, 1)));
        assert_eq!(parse_month("2026-2"), Some(Date::constant(2026, 2, 1)));
        assert_eq!(parse_month("2026-13"), None);
        assert_eq!(parse_month("nope"), None);
        assert_eq!(parse_day("2026-11-20"), Some(Date::constant(2026, 11, 20)));
        assert_eq!((parse_day("2026-11"), parse_day("2026-02-30")), (None, None));
        assert_eq!((level(0, 4), level(1, 4), level(4, 4)), (0, 1, 4));
    }
}
