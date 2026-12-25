import { Platform, useColorScheme, useWindowDimensions } from "react-native";

/** The colour roles, named after the terminal UI's (crates/octet-tui/src/view.rs). */
export interface Theme {
  bg: string;
  panel: string;
  fg: string;
  muted: string;
  edge: string;
  accent: string;
  /** Warnings and permission decisions only. */
  amber: string;
  selected: string;
}

/** The terminal UI's palette, exactly. */
export const dark: Theme = {
  bg: "#161113",
  panel: "#1f171a",
  fg: "#eae0da",
  muted: "#ae979a",
  edge: "#58333d",
  accent: "#d87c82",
  amber: "#e0b477",
  selected: "#40242c",
};

/**
 * The design review's light palette. `panel` and `selected` are derived: each
 * steps a little darker than `bg`, with the same crimson tint, and every text
 * colour still clears AA on both (checked in theme.test.ts).
 */
export const light: Theme = {
  bg: "#faf6f5",
  panel: "#f2eae8",
  fg: "#302329",
  muted: "#725960",
  edge: "#d6bcc4",
  accent: "#943f53",
  amber: "#825510",
  selected: "#ecdde1",
};

/** `make`'s styles for each theme, made now when the module loads; the hook it returns hands back
 * the same object for the theme in use. */
export function themed<S>(make: (theme: Theme) => S): () => S {
  const forDark = make(dark);
  const forLight = make(light);
  return () => (useTheme() === light ? forLight : forDark);
}

/** The screens' side margin: their horizontal padding, which a diff's lines run past. (The drawer's
 * panel keeps its own.) */
export const layout = { side: 20 } as const;

/** Opacities: `off` is a disabled control's. */
export const dim = { off: 0.4 } as const;

/** What lies over a screen behind a sheet or a menu: dark ink in both themes, half seen through.
 * The drawer takes only the colour, as its opacity moves with the drag. */
export const scrim = { backgroundColor: dark.bg, opacity: 0.5 } as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** `card`: every card's corners, with its 1 px edge border. */
export const radius = { sm: 6, md: 10, lg: 16, card: 12 } as const;

/** The one face of the terminal look. One family name: React Native takes no CSS fallback list. */
export const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

/** The type scale. `body`, `label` and `mono` are the terminal look's (monospace; labels are
 * upper-case and muted where they are drawn). `caption`, `title` and `display` are in the system
 * face: `caption` is the small print of Recent's rows, the Settings cards and footer, the
 * Conversation's Task strip, its "New output below" and offline lines and the full-access confirm,
 * and a reply's Markdown; `title` is a reply's top heading and Pair's "Pair with this Mac?";
 * `display` is the six digits Pair shows and the notifications step's heading. */
export const type = {
  body: { fontSize: 14, lineHeight: 20, fontFamily: MONO },
  label: { fontSize: 12, lineHeight: 16, fontFamily: MONO },
  caption: { fontSize: 12, lineHeight: 16 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: "600" },
  display: { fontSize: 28, lineHeight: 34, fontWeight: "700" },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: MONO },
} as const;

/** The most the system's text size may scale a piece of chrome that cannot grow: the key bar, the
 * Inbox's tabs and a menu's segments, a header's glyph buttons (☰ ‹ + Aa ⋯) and the drawer's +.
 * Past it their text would be cut or drawn over its neighbours. Words the user reads (messages,
 * names, commands, a button that says what it does) are never capped, nor is the count on the
 * drawer's Inbox badge: the badge has a least size, not a fixed one, and grows with its count. */
export const CHROME_SCALE = 1.6;

/** From this text size on (iOS's accessibility sizes start at 1.786 times the default), what sits
 * side by side in a row (two buttons, a key and its value) is stacked: it no longer fits across. */
export const LARGE_TEXT = 1.7;

/** The system's text size, as a scale of the default (1); a screen drawn with it draws again when
 * it changes. */
export const useFontScale = (): number => useWindowDimensions().fontScale;

/** Whether the system's text size is one of the large ones (`LARGE_TEXT` and up). */
export const useLargeText = (): boolean => useWindowDimensions().fontScale >= LARGE_TEXT;

/** The theme for the system's colour scheme (dark when it is unset). */
export function useTheme(): Theme {
  return useColorScheme() === "light" ? light : dark;
}
