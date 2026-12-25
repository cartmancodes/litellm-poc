import { memo, useCallback } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";

import { CHROME_SCALE, dim, radius, spacing, themed, type, useLargeText, type Theme } from "../theme";

/** A command the phone runs itself, from the prompt line. */
export interface SlashCommand {
  cmd: "/model" | "/mode" | "/new" | "/session" | "/export" | "/help";
  desc: string;
}

/** `/model` opens the ▾ menu, `/mode` moves to the next mode (as ⇧tab), and `/new`, `/session`,
 * `/export` and `/help` are the desk's own handlers, run through the hub's `command` request. Any
 * other `/` text is the desk's alone (`isSlash`), and is not sent. */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { cmd: "/model", desc: "Switch model" },
  { cmd: "/mode", desc: "Permissions" },
  { cmd: "/new", desc: "Fresh context" },
  { cmd: "/session", desc: "Session info" },
  { cmd: "/export", desc: "Save journal" },
  { cmd: "/help", desc: "List commands" },
];

const NONE: readonly SlashCommand[] = [];

/**
 * The commands `text` could be: it is one `/` word (leading spaces aside, no space after it), and
 * each command starts with it, ignoring case. A command it names exactly comes first; the rest
 * keep their order.
 */
export function slashMatches(text: string): readonly SlashCommand[] {
  const word = text.trimStart().toLowerCase();
  if (!word.startsWith("/") || /\s/.test(word)) return NONE;
  const found = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(word));
  const exact = found.findIndex((c) => c.cmd === word);
  if (exact <= 0) return found;
  return [found[exact] as SlashCommand, ...found.filter((_, i) => i !== exact)];
}

/** A row's least height, and the menu's most: its six rows at the default text size. A larger size
 * grows each row to its words, and the menu scrolls past this. */
const ROW = 44;
const PAD = 6;
const MENU_MAX = SLASH_COMMANDS.length * ROW + 2 * PAD + 2;
/** Under the menu, over the prompt line's notes: it never gives way with the menu. */
const MENU_GAP = spacing.sm;
/** The least the open menu takes on a short screen: its gap and its border. */
export const MENU_LEAST = MENU_GAP + 2;

function makeSheet(theme: Theme) {
  return StyleSheet.create({
    menu: {
      flexGrow: 0,
      // On a short screen it takes what the field and the key bar leave, and scrolls.
      flexShrink: 1,
      maxHeight: MENU_MAX,
      marginHorizontal: 14,
      marginBottom: MENU_GAP,
      backgroundColor: theme.panel,
      borderColor: theme.edge,
      borderWidth: 1,
      borderRadius: radius.card,
    },
    content: { padding: PAD },
    row: { minHeight: ROW, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, borderRadius: 8 },
    // At a large text size what a command does (and its value) goes on a line of its own.
    wrap: { flexWrap: "wrap", alignContent: "center", paddingVertical: spacing.xs },
    own: { flexBasis: "100%" },
    top: { backgroundColor: theme.selected },
    mark: { ...type.body, width: 20, color: theme.accent },
    cmd: { ...type.body, minWidth: 92, flexShrink: 0, color: theme.fg },
    cmdTop: { ...type.body, minWidth: 92, flexShrink: 0, color: theme.accent },
    desc: { ...type.body, flex: 1, color: theme.fg },
    descTop: { ...type.body, flex: 1, color: theme.accent },
    value: { ...type.body, color: theme.muted, flexShrink: 1 },
    off: { opacity: dim.off },
  });
}
type Sheet = ReturnType<typeof makeSheet>;

/** A row's style for each state, made once: a list row gets no new style object per draw. */
const rowLooks = (s: Sheet) => ({
  top: [s.row, s.top],
  plain: [s.row],
  topOff: [s.row, s.top, s.off],
  plainOff: [s.row, s.off],
  topLarge: [s.row, s.wrap, s.top],
  plainLarge: [s.row, s.wrap],
  topOffLarge: [s.row, s.wrap, s.top, s.off],
  plainOffLarge: [s.row, s.wrap, s.off],
  desc: [s.desc],
  descTop: [s.descTop],
  descLarge: [s.desc, s.own],
  descTopLarge: [s.descTop, s.own],
  value: [s.value],
  valueLarge: [s.value, s.own],
});
const useStyles = themed((theme) => {
  const s = makeSheet(theme);
  return { ...s, looks: rowLooks(s) };
});
type Styles = ReturnType<typeof useStyles>;
const rowStyle = (s: Styles, top: boolean, off: boolean, large: boolean) =>
  s.looks[`${top ? "top" : "plain"}${off ? "Off" : ""}${large ? "Large" : ""}` as const];

interface SlashMenuProps {
  /** `slashMatches` of the prompt's text; the first is marked ▸. */
  matches: readonly SlashCommand[];
  /** Each command's current value, where it has one: the model's name, the mode. */
  values: Readonly<Partial<Record<SlashCommand["cmd"], string>>>;
  /** The Mac can't be reached: the rows do nothing. */
  disabled: boolean;
  /** Runs a command. Must be stable. */
  onRun: (cmd: SlashCommand["cmd"]) => void;
}

/** Over the prompt line while its text is a `/` word: ▸ /cmd, what it does, its current value. */
export const SlashMenu = memo(function SlashMenu({ matches, values, disabled, onRun }: SlashMenuProps) {
  const s = useStyles();
  const large = useLargeText();
  if (matches.length === 0) return null;
  return (
    // A row answers its first tap with the keyboard up.
    <ScrollView
      testID="slash-menu"
      style={s.menu}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
      alwaysBounceVertical={false}
    >
      {matches.map((c, i) => (
        <SlashRow key={c.cmd} command={c} top={i === 0} value={values[c.cmd] ?? ""} disabled={disabled} large={large} s={s} onRun={onRun} />
      ))}
    </ScrollView>
  );
});

interface RowProps {
  command: SlashCommand;
  top: boolean;
  value: string;
  disabled: boolean;
  /** The system's text size is a large one (`useLargeText`). */
  large: boolean;
  s: Styles;
  onRun: (cmd: SlashCommand["cmd"]) => void;
}

const SlashRow = memo(function SlashRow({ command, top, value, disabled, large, s, onRun }: RowProps) {
  const run = useCallback(() => onRun(command.cmd), [onRun, command.cmd]);
  const label = value === "" ? `${command.cmd}, ${command.desc}` : `${command.cmd}, ${command.desc}, ${value}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: top }}
      disabled={disabled}
      onPress={run}
      style={rowStyle(s, top, disabled, large)}
    >
      {/* A marker in a 20 pt column: capped to stay in it. */}
      <Text maxFontSizeMultiplier={CHROME_SCALE} style={s.mark}>
        {top ? "▸" : " "}
      </Text>
      <Text style={top ? s.cmdTop : s.cmd}>{command.cmd}</Text>
      <Text style={s.looks[`${top ? "descTop" : "desc"}${large ? "Large" : ""}` as const]}>{command.desc}</Text>
      {value !== "" ? (
        <Text numberOfLines={1} style={large ? s.looks.valueLarge : s.looks.value}>
          {value}
        </Text>
      ) : null}
    </Pressable>
  );
});
