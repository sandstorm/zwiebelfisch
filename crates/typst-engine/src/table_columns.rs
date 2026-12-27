//! Where the columns of a document's tables are. Typst leaves a tag at the left
//! edge of every cell, so they are exact, also for a table without lines. See
//! `Ground` in ground.rs.

use std::collections::BTreeMap;

use typst::foundations::Smart;
use typst::introspection::{Location, Tag};
use typst::model::{TableCell, TableElem};

/// The edges of a table's columns on the page it starts on, in points.
#[derive(Debug, Clone, Default)]
pub struct Columns {
    /// By column: its left edge; none for one without a cell that starts in it.
    pub left: BTreeMap<usize, f64>,
    /// The right edge of the table; `None` for a tiny one whose frame Typst
    /// dissolved.
    pub right: Option<f64>,
}

/// The tables passed on a walk over the pages (`walk_items`).
#[derive(Default)]
pub struct Tables {
    all: Vec<Table>,
    /// Those open at the current item (indices), innermost last.
    open: Vec<usize>,
}

struct Table {
    location: Option<Location>,
    page: usize,
    left: BTreeMap<usize, f64>,
    /// The right edge of the frame passed last, unless something ended since.
    frame: Option<f64>,
    /// Those of the frames right around cells: the cell's own, its row's or the
    /// table's, as Typst dissolves small ones.
    around_cells: Vec<f64>,
}

impl Tables {
    /// A tag at `x`.
    pub fn pass(&mut self, tag: &Tag, page: usize, x: f64) {
        match tag {
            Tag::Start(elem, _) if elem.is::<TableElem>() => {
                self.open.push(self.all.len());
                self.all.push(Table { location: elem.location(), page, left: BTreeMap::new(), frame: None, around_cells: Vec::new() });
            }
            Tag::Start(elem, _) => {
                let cell = elem.to_packed::<TableCell>();
                if let Some(Some(Smart::Custom(column))) = cell.map(|cell| *cell.x.as_option())
                    && let Some(table) = self.current_on(page)
                {
                    table.left.entry(column).or_insert(x);
                    table.around_cells.extend(table.frame.take());
                }
            }
            Tag::End(location, ..) => {
                if let Some(table) = self.current_on(page) {
                    table.frame = None;
                }
                if self.current().is_some_and(|table| self.all[table].location == Some(*location)) {
                    self.open.pop();
                }
            }
        }
    }

    /// A frame of its own whose right edge is at `right`.
    pub fn pass_frame(&mut self, page: usize, right: f64) {
        if let Some(table) = self.current_on(page) {
            table.frame = Some(right);
        }
    }

    /// The innermost table open.
    pub fn current(&self) -> Option<usize> {
        self.open.last().copied()
    }

    pub fn columns(&self, table: usize) -> Columns {
        let Table { left, around_cells, .. } = &self.all[table];
        let last = left.values().copied().fold(f64::MIN, f64::max);
        // past the last column's left edge only that column's cells, the rows and
        // the table end, or what a rule put around the table, further right
        let right = around_cells.iter().copied().filter(|right| *right > last + 0.01).min_by(f64::total_cmp);
        Columns { left: left.clone(), right }
    }

    fn current_on(&mut self, page: usize) -> Option<&mut Table> {
        self.open.last().map(|table| &mut self.all[*table]).filter(|table| table.page == page)
    }
}
