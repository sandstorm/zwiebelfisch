//! How the text of source ranges is set in a laid-out document (font, size,
//! color, line spacing), for an editor that shows its text the same way.

use std::collections::HashMap;

use typst::introspection::{Location, Tag};
use typst::layout::Transform;
use typst::model::OutlineElem;
use typst::syntax::Span;
use typst::text::{FontStyle, TextItem};
use typst::visualize::Paint;
use typst_layout::PagedDocument;

use crate::highlight::{is_marginal, walk_items};

/// How most of a range's text looks, and where its lines are.
#[derive(Debug, Clone, PartialEq)]
pub struct RangeStyle {
    pub family: String,
    /// In points.
    pub size: f64,
    pub weight: u16,
    pub italic: bool,
    /// `#rrggbb` (or `#rrggbbaa`); `None` for a gradient or tiling.
    pub fill: Option<String>,
    /// Whether all of its text is strong or emphasized: `weight` and `italic`
    /// say how that looks.
    pub emphasized: bool,
    pub first: Baseline,
    pub last: Baseline,
    /// Between the baselines of two lines, in points; `None` for one line.
    pub pitch: Option<f64>,
}

/// Where a line of text stands: its page (0-based) and points from its top.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Baseline {
    pub page: usize,
    pub y: f64,
}

/// The style of each of `count` ranges, `None` for one that draws no text.
/// `range_of(span, offset)` says which range a glyph's text is in, if any, and
/// whether it is emphasized: that counts only where a range has no other text.
///
/// A range has the style most of its glyphs have. Copies of its text in an
/// outline or a page's header, footer or background do not count: they look
/// as the outline or header does.
pub fn range_styles(
    document: &PagedDocument,
    count: usize,
    mut range_of: impl FnMut(Span, u16) -> Option<(usize, bool)>,
) -> Vec<Option<RangeStyle>> {
    let mut plain: Vec<HashMap<Look, Tally>> = vec![HashMap::new(); count];
    let mut emphasized = plain.clone();
    let mut copies = Copies::default();
    for (page, p) in document.pages().iter().enumerate() {
        walk_items(&p.frame, Transform::identity(), &mut |ts, pos, item| match item {
            typst::layout::FrameItem::Tag(tag) => copies.pass(tag),
            typst::layout::FrameItem::Text(text) if copies.is_empty() => {
                let mut look = None;
                let line = Baseline { page, y: pos.transform(ts).y.to_pt() };
                for glyph in &text.glyphs {
                    if let Some((range, is_emphasized)) = range_of(glyph.span.0, glyph.span.1) {
                        let look = look.get_or_insert_with(|| Look::of(text)).clone();
                        let tallies = if is_emphasized { &mut emphasized } else { &mut plain };
                        tallies[range].entry(look).or_default().add(line);
                    }
                }
            }
            _ => {}
        });
    }
    let styles = plain.into_iter().zip(emphasized);
    styles.map(|(plain, emphasized)| most_used(plain, false).or_else(|| most_used(emphasized, true))).collect()
}

/// The outlines and page marginals open at the current item, innermost last.
#[derive(Default)]
pub struct Copies {
    open: Vec<Location>,
}

impl Copies {
    pub fn is_empty(&self) -> bool {
        self.open.is_empty()
    }

    pub fn pass(&mut self, tag: &Tag) {
        match tag {
            Tag::Start(elem, _) if elem.is::<OutlineElem>() || is_marginal(elem) => self.open.extend(elem.location()),
            Tag::End(location, ..) if self.open.last() == Some(location) => {
                self.open.pop();
            }
            _ => {}
        }
    }
}

/// What makes two runs of text look alike (`size` in 1/100 pt, to compare).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Look {
    family: String,
    size: u32,
    weight: u16,
    italic: bool,
    fill: Option<String>,
}

impl Look {
    fn of(text: &TextItem) -> Look {
        let info = text.font.info();
        Look {
            family: info.family.to_string(),
            size: (text.size.to_pt() * 100.0).round() as u32,
            weight: info.variant.weight.to_number(),
            italic: info.variant.style != FontStyle::Normal,
            fill: match &text.fill {
                Paint::Solid(color) => Some(color.to_hex().to_string()),
                _ => None,
            },
        }
    }
}

/// The glyphs a range draws in one look, and the lines they are in.
#[derive(Debug, Clone, Default)]
struct Tally {
    glyphs: usize,
    lines: Vec<Baseline>,
}

impl Tally {
    fn add(&mut self, line: Baseline) {
        self.glyphs += 1;
        if self.lines.last() != Some(&line) {
            self.lines.push(line);
        }
    }
}

fn most_used(tallies: HashMap<Look, Tally>, emphasized: bool) -> Option<RangeStyle> {
    // of two looks used as much, the one drawn first
    let (look, Tally { lines, .. }) = tallies
        .into_iter()
        .max_by(|(_, a), (_, b)| a.glyphs.cmp(&b.glyphs).then(b.lines[0].order().total_cmp(&a.lines[0].order())))?;
    let pitch = lines
        .windows(2)
        .filter(|pair| pair[0].page == pair[1].page)
        .map(|pair| pair[1].y - pair[0].y)
        // the next line, not the same one again or the top of the next column
        .filter(|distance| *distance > 0.1)
        .min_by(f64::total_cmp);
    Some(RangeStyle {
        family: look.family,
        size: f64::from(look.size) / 100.0,
        weight: look.weight,
        italic: look.italic,
        fill: look.fill,
        emphasized,
        first: lines[0],
        last: lines[lines.len() - 1],
        pitch,
    })
}

impl Baseline {
    /// Grows down the page and with the pages.
    fn order(self) -> f64 {
        self.page as f64 * 1e6 + self.y
    }
}
