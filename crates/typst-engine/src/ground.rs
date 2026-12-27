//! What text stands on and between in a laid-out document: the filled or
//! framed area around it (a callout, a table cell) and the lines next to it (a
//! table's), for an editor that shows its text the same way.

use typst::layout::{FrameItem, Point, Transform};
use typst::syntax::Span;
use typst::visualize::{FixedStroke, Geometry, Paint, Shape};
use typst_layout::PagedDocument;

use crate::highlight::{glyph_rects, walk_items, Rect};
use crate::table_columns::{Columns, Tables};
use crate::text_style::Copies;

/// The surroundings of a range's text, on the first page it is drawn on.
#[derive(Debug, Clone)]
pub struct Ground {
    pub page: usize,
    /// Around the text itself, in points.
    pub text: Bounds,
    /// The smallest area drawn around all of it.
    pub area: Option<Area>,
    /// The lines nearest to it.
    pub lines: Sides<Line>,
    /// The columns of the table it is in.
    pub columns: Option<Columns>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

#[derive(Debug, Clone)]
pub struct Area {
    pub bounds: Bounds,
    /// As `#rrggbb`; `None` for a frame only, a gradient or a tiling.
    pub fill: Option<String>,
    pub frame: Sides<Line>,
    pub rounded: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Sides<T> {
    pub top: Option<T>,
    pub right: Option<T>,
    pub bottom: Option<T>,
    pub left: Option<T>,
}

/// A horizontal or vertical line at `at` (its y or x), in points.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub at: f64,
    pub width: f64,
    pub color: String,
}

/// The ground of each of `count` ranges, `None` for one that draws no text.
/// `range_of(span, offset)` says which range a glyph's text is in, if any.
/// Copies of the text in an outline or a page's marginals do not count.
pub fn range_grounds(
    document: &PagedDocument,
    count: usize,
    mut range_of: impl FnMut(Span, u16) -> Option<usize>,
) -> Vec<Option<Ground>> {
    let mut grounds: Vec<Option<Ground>> = vec![None; count];
    let mut copies = Copies::default();
    let mut tables = Tables::default();
    let mut table_of: Vec<Option<usize>> = vec![None; count];
    for (page, p) in document.pages().iter().enumerate() {
        let mut texts: Vec<Option<Bounds>> = vec![None; count];
        let mut drawn = Drawn::default();
        walk_items(&p.frame, Transform::identity(), &mut |ts, pos, item| match item {
            FrameItem::Tag(tag) => {
                copies.pass(tag);
                tables.pass(tag, page, pos.transform(ts).x.to_pt());
            }
            _ if !copies.is_empty() => {}
            FrameItem::Group(group) => {
                let corner = pos + group.frame.size().to_point();
                tables.pass_frame(page, corner.transform(ts).x.to_pt());
            }
            FrameItem::Text(text) => {
                for ((span, offset), rect) in glyph_rects(ts, pos, text) {
                    if let Some(range) = range_of(span, offset)
                        && grounds[range].is_none()
                    {
                        let bounds = Bounds::of(rect);
                        table_of[range] = tables.current();
                        texts[range] = Some(texts[range].map_or(bounds, |text| text.union(bounds)));
                    }
                }
            }
            FrameItem::Shape(shape, _) => drawn.add(ts, pos, shape),
            _ => {}
        });
        let size = p.frame.size();
        // what covers the page is its background, however it was made
        drawn.areas.retain(|area| area.bounds.width() < 0.9 * size.x.to_pt() || area.bounds.height() < 0.9 * size.y.to_pt());
        for (ground, text) in grounds.iter_mut().zip(texts) {
            if let Some(text) = text {
                *ground = Some(Ground { page, text, area: drawn.area_around(text), lines: drawn.lines_around(text), columns: None });
            }
        }
    }
    for (ground, table) in grounds.iter_mut().zip(table_of) {
        if let (Some(ground), Some(table)) = (ground, table) {
            ground.columns = Some(tables.columns(table));
        }
    }
    grounds
}

/// The areas and lines of a page.
#[derive(Default)]
struct Drawn {
    areas: Vec<Area>,
    horizontal: Vec<Segment>,
    vertical: Vec<Segment>,
}

/// A line from `from` to `to` in its own direction.
struct Segment {
    line: Line,
    from: f64,
    to: f64,
}

impl Drawn {
    fn add(&mut self, ts: Transform, pos: Point, shape: &Shape) {
        let bbox = shape.geometry.bbox(None);
        let bounds = Bounds::of(Rect::transformed(ts, pos + bbox.min, pos + bbox.max));
        let fill = shape.fill.as_ref().and_then(solid);
        let stroke = shape.stroke.as_ref().and_then(stroke_line);
        if let Some((width, color)) = &stroke
            && bounds.width().min(bounds.height()) < 0.01
        {
            self.add_line(bounds, *width, color.clone());
        } else if let Some(color) = &fill
            && bounds.width().min(bounds.height()) < MAX_LINE_WIDTH
        {
            // one side of a frame whose sides differ is drawn as a filled strip
            self.add_line(bounds, bounds.width().min(bounds.height()), color.clone());
        } else if fill.is_some() || stroke.is_some() {
            let side = |at: f64| stroke.clone().map(|(width, color)| Line { at, width, color });
            let frame = Sides { top: side(bounds.top), right: side(bounds.right), bottom: side(bounds.bottom), left: side(bounds.left) };
            self.areas.push(Area { bounds, fill, frame, rounded: matches!(shape.geometry, Geometry::Curve(_)) });
        }
    }

    fn add_line(&mut self, bounds: Bounds, width: f64, color: String) {
        let Bounds { left, top, right, bottom } = bounds;
        if bounds.width() > bounds.height() {
            self.horizontal.push(Segment { line: Line { at: (top + bottom) / 2.0, width, color }, from: left, to: right });
        } else {
            self.vertical.push(Segment { line: Line { at: (left + right) / 2.0, width, color }, from: top, to: bottom });
        }
    }

    fn area_around(&self, text: Bounds) -> Option<Area> {
        let around = self.areas.iter().filter(|area| area.bounds.contains(text));
        let mut area = around.min_by(|a, b| a.bounds.size().total_cmp(&b.bounds.size()))?.clone();
        // a side drawn as a line of its own (`stroke: (left: 2pt)`)
        let Bounds { left, top, right, bottom } = area.bounds;
        let along = |lines: &[Segment], at: f64, from: f64, to: f64| {
            let side = |s: &&Segment| (s.line.at - at).abs() <= s.line.width + 0.5 && s.from <= from + 0.1 * (to - from) && s.to >= to - 0.1 * (to - from);
            lines.iter().find(side).map(|segment| segment.line.clone())
        };
        let frame = &mut area.frame;
        frame.top = frame.top.take().or_else(|| along(&self.horizontal, top, left, right));
        frame.bottom = frame.bottom.take().or_else(|| along(&self.horizontal, bottom, left, right));
        frame.left = frame.left.take().or_else(|| along(&self.vertical, left, top, bottom));
        frame.right = frame.right.take().or_else(|| along(&self.vertical, right, top, bottom));
        Some(area)
    }

    fn lines_around(&self, text: Bounds) -> Sides<Line> {
        let (x, y) = ((text.left + text.right) / 2.0, (text.top + text.bottom) / 2.0);
        let beside = |lines: &[Segment], across: f64, middle: f64, after: bool| {
            lines
                .iter()
                .filter(|s| s.from <= across && across <= s.to && (s.line.at > middle) == after)
                .min_by(|a, b| (a.line.at - middle).abs().total_cmp(&(b.line.at - middle).abs()))
                .map(|segment| segment.line.clone())
        };
        Sides {
            top: beside(&self.horizontal, x, y, false),
            bottom: beside(&self.horizontal, x, y, true),
            left: beside(&self.vertical, y, x, false),
            right: beside(&self.vertical, y, x, true),
        }
    }
}

impl Bounds {
    fn of(rect: Rect) -> Bounds {
        Bounds { left: rect.min.x.to_pt(), top: rect.min.y.to_pt(), right: rect.max.x.to_pt(), bottom: rect.max.y.to_pt() }
    }

    fn width(self) -> f64 {
        self.right - self.left
    }

    fn height(self) -> f64 {
        self.bottom - self.top
    }

    fn size(self) -> f64 {
        self.width() * self.height()
    }

    fn union(self, other: Bounds) -> Bounds {
        Bounds {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    /// Whether `text` is in it; its ascenders and descenders may stick out of a tight one.
    fn contains(self, text: Bounds) -> bool {
        let slack = 0.3 * text.height().min(12.0);
        self.left <= text.left + 0.5 && self.right >= text.right - 0.5 && self.top <= text.top + slack && self.bottom >= text.bottom - slack
    }
}

fn solid(paint: &Paint) -> Option<String> {
    match paint {
        Paint::Solid(color) => Some(color.to_hex().to_string()),
        _ => None,
    }
}

/// The width and color of `stroke`; `None` for one that draws nothing.
fn stroke_line(stroke: &FixedStroke) -> Option<(f64, String)> {
    let width = stroke.thickness.to_pt();
    (width > 0.0).then_some(())?;
    Some((width, solid(&stroke.paint)?))
}

/// A filled strip thinner than this (in points) is a line.
const MAX_LINE_WIDTH: f64 = 6.0;
