use std::sync::Arc;
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;
/// The draft's rows at a width, and the cursor's column and row in them.
pub(crate) type Layout = (Vec<String>, (usize, usize));
#[cfg(test)]
thread_local! {
    /// Drafts laid out on this thread, for tests.
    pub(crate) static LAID_OUT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
/// The prompt being written: its text and a cursor that is always on a
/// grapheme boundary, which every edit relies on (so the fields are private).
#[derive(Default)]
pub(crate) struct Editor {
    text: String,
    cursor: usize,
    /// Counts changes to `text`: every change goes through `text_mut`.
    revision: u64,
    /// The last layout, and the revision, cursor and width it was made for.
    laid: Option<((u64, usize, usize), Arc<Layout>)>,
}
/// Columns between tab stops, as the composer shows a tab.
const TAB_STOP: usize = 4;
/// How many columns grapheme `g` takes at column `col`: a tab reaches the
/// next tab stop.
fn columns(g: &str, col: usize) -> usize {
    if g == "\t" {
        TAB_STOP - col % TAB_STOP
    } else {
        g.width()
    }
}
impl Editor {
    /// The draft.
    pub(crate) fn text(&self) -> &str {
        &self.text
    }
    /// Where the cursor is, as a byte offset into `text`.
    pub(crate) fn cursor(&self) -> usize {
        self.cursor
    }
    /// The text, to change it: the next layout is made afresh.
    fn text_mut(&mut self) -> &mut String {
        self.revision += 1;
        &mut self.text
    }
    #[must_use = "false means the text did not fit the prompt limit"]
    pub(crate) fn insert(&mut self, text: &str) -> bool {
        if self.text.len() + text.len() > octet_core::PROMPT_LIMIT {
            return false;
        }
        let at = self.cursor;
        self.text_mut().insert_str(at, text);
        self.cursor += text.len();
        true
    }
    /// Replaces `start..cursor` with `text`; false when it would not fit the
    /// prompt limit, or `start` is not a character boundary before the cursor.
    #[must_use = "false means the text did not fit the prompt limit"]
    pub(crate) fn replace(&mut self, start: usize, text: &str) -> bool {
        if start > self.cursor || !self.text.is_char_boundary(start) {
            return false;
        }
        if self.text.len() - (self.cursor - start) + text.len() > octet_core::PROMPT_LIMIT {
            return false;
        }
        let end = self.cursor;
        self.text_mut().replace_range(start..end, text);
        self.cursor = start + text.len();
        true
    }
    pub(crate) fn left(&mut self) {
        self.cursor = self.text[..self.cursor]
            .grapheme_indices(true)
            .next_back()
            .map_or(0, |(i, _)| i);
    }
    pub(crate) fn right(&mut self) {
        if let Some(g) = self.text[self.cursor..].graphemes(true).next() {
            self.cursor += g.len();
        }
    }
    pub(crate) fn backspace(&mut self) {
        let end = self.cursor;
        self.left();
        let start = self.cursor;
        self.text_mut().replace_range(start..end, "");
    }
    pub(crate) fn delete(&mut self) {
        let start = self.cursor;
        self.right();
        let end = self.cursor;
        self.text_mut().replace_range(start..end, "");
        self.cursor = start;
    }
    pub(crate) fn home(&mut self) {
        self.cursor = self.text[..self.cursor].rfind('\n').map_or(0, |i| i + 1);
    }
    pub(crate) fn end(&mut self) {
        self.cursor += self.text[self.cursor..]
            .find('\n')
            .unwrap_or(self.text.len() - self.cursor);
    }
    pub(crate) fn set(&mut self, text: String) {
        self.cursor = text.len();
        *self.text_mut() = text;
    }
    pub(crate) fn take(&mut self) -> String {
        self.cursor = 0;
        std::mem::take(self.text_mut())
    }
    pub(crate) fn vertical(&mut self, down: bool) {
        let start = self.text[..self.cursor].rfind('\n').map_or(0, |i| i + 1);
        let column = UnicodeWidthStr::width(&self.text[start..self.cursor]);
        let target = if down {
            self.text[self.cursor..]
                .find('\n')
                .map(|i| self.cursor + i + 1)
        } else if start > 0 {
            Some(self.text[..start - 1].rfind('\n').map_or(0, |i| i + 1))
        } else {
            None
        };
        if let Some(target) = target {
            let line = self.text[target..].split('\n').next().unwrap_or("");
            let mut width = 0;
            self.cursor = target;
            for g in line.graphemes(true) {
                let w = columns(g, width);
                if width + w > column {
                    break;
                }
                width += w;
                self.cursor += g.len();
            }
        }
    }
    /// The draft laid out at `width`: the last layout while the text, the
    /// cursor and the width are as they were, so a frame without an edit
    /// costs nothing however long the draft is.
    pub(crate) fn laid_out(&mut self, width: usize) -> Arc<Layout> {
        let key = (self.revision, self.cursor, width);
        if let Some((made_for, layout)) = &self.laid
            && *made_for == key
        {
            return Arc::clone(layout);
        }
        let layout = Arc::new(self.layout(width));
        self.laid = Some((key, Arc::clone(&layout)));
        layout
    }
    pub(crate) fn layout(&self, width: usize) -> Layout {
        #[cfg(test)]
        LAID_OUT.set(LAID_OUT.get() + 1);
        let width = width.max(1);
        let mut lines = vec![String::new()];
        let mut col = 0;
        let mut cursor = (0, 0);
        let mut byte = 0;
        for g in self.text.graphemes(true) {
            if g != "\n" && col + columns(g, col) > width {
                lines.push(String::new());
                col = 0;
            }
            if byte == self.cursor {
                cursor = (col, lines.len() - 1);
            }
            if g == "\n" {
                lines.push(String::new());
                col = 0;
            } else {
                // A tab is shown as spaces to the next stop; the text keeps it.
                let w = columns(g, col);
                let line = lines.last_mut().expect("lines starts non-empty");
                if g == "\t" {
                    line.push_str(&" ".repeat(w));
                } else {
                    line.push_str(g);
                }
                col += w;
            }
            byte += g.len();
        }
        if col >= width {
            lines.push(String::new());
            col = 0;
        }
        if byte == self.cursor {
            cursor = (col, lines.len() - 1);
        }
        (lines, cursor)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edits_unicode_graphemes_without_splitting() {
        let mut e = Editor::default();
        assert!(e.insert("a👩‍💻e\u{301}"));
        e.backspace();
        assert_eq!(e.text, "a👩‍💻");
        e.left();
        e.delete();
        assert_eq!(e.text, "a");
        assert!(e.insert("界"));
        assert_eq!(e.layout(3).1, (0, 1));
    }
    #[test]
    fn preserves_pasted_newlines_and_vertical_column() {
        let mut e = Editor::default();
        assert!(e.insert("first\n界x"));
        e.vertical(false);
        assert_eq!(e.cursor, 3);
        e.end();
        assert_eq!(e.cursor, 5);
        e.home();
        assert_eq!(e.cursor, 0);
    }
    #[test]
    fn editor_layout_measures_like_ratatui() {
        let mut e = Editor::default();
        assert!(e.insert(&"لا".repeat(20)));
        for line in e.layout(7).0 {
            let drawn: usize = line.graphemes(true).map(UnicodeWidthStr::width).sum();
            assert!(drawn <= 7, "{line:?} is {drawn} wide");
        }
    }
    #[test]
    fn tabs_are_laid_out_to_the_next_stop() {
        let mut e = Editor::default();
        assert!(e.insert("a\tb"));
        let (lines, cursor) = e.layout(20);
        assert_eq!(lines, ["a   b"]);
        assert_eq!(cursor, (5, 0));
        assert_eq!(e.text(), "a\tb");
    }
    #[test]
    fn a_kept_layout_is_never_stale_after_an_edit() {
        let mut e = Editor::default();
        // One width, so each check finds the layout the last one kept.
        let fresh = |e: &mut Editor, what: &str| {
            assert_eq!(*e.laid_out(20), e.layout(20), "{what}");
        };
        fresh(&mut e, "empty");
        assert!(e.insert("first line\nsecond 界 line"));
        fresh(&mut e, "insert");
        e.backspace();
        fresh(&mut e, "backspace");
        e.left();
        e.left();
        fresh(&mut e, "left");
        e.delete();
        fresh(&mut e, "delete");
        e.right();
        fresh(&mut e, "right");
        e.home();
        fresh(&mut e, "home");
        e.end();
        fresh(&mut e, "end");
        e.vertical(false);
        fresh(&mut e, "up");
        e.vertical(true);
        fresh(&mut e, "down");
        e.set("recalled from history\tor the external editor, see @ma".into());
        fresh(&mut e, "set");
        let mention = e.text().len() - 3;
        assert!(e.replace(mention, "@src/main.rs "));
        fresh(&mut e, "replace");
        let _ = e.take();
        fresh(&mut e, "take");
        assert!(e.insert("x"));
        fresh(&mut e, "insert");
        let _ = e.take();
        assert!(e.insert("y"));
        fresh(&mut e, "a new draft of the same length and cursor");
        e.left();
        fresh(&mut e, "left");
        e.delete();
        fresh(&mut e, "a deletion that keeps the cursor");
        assert!(e.insert("a\nb"));
        fresh(&mut e, "insert");
        assert_eq!(*e.laid_out(1), e.layout(1), "a new width");
    }
    #[test]
    fn oversized_paste_does_not_destroy_draft() {
        let mut e = Editor::default();
        assert!(e.insert("draft"));
        assert!(!e.insert(&"x".repeat(octet_core::PROMPT_LIMIT)));
        assert_eq!(e.text, "draft");
    }
    #[test]
    fn replace_swaps_the_text_before_the_cursor() {
        let mut editor = Editor::default();
        assert!(editor.insert("see @ma now"));
        editor.cursor = 7;
        assert!(editor.replace(4, "@src/main.rs "));
        assert_eq!(editor.text, "see @src/main.rs  now");
        assert_eq!(editor.cursor, 17);
        assert!(!editor.replace(0, &"x".repeat(octet_core::PROMPT_LIMIT + 1)));
    }
    #[test]
    fn replace_refuses_a_start_past_the_cursor_or_inside_a_character() {
        let mut editor = Editor::default();
        assert!(editor.insert("héllo"));
        editor.cursor = 1;
        assert!(!editor.replace(3, "x"), "start after the cursor");
        editor.cursor = editor.text.len();
        assert!(!editor.replace(2, "x"), "start inside é");
        assert_eq!(editor.text, "héllo");
    }
}
