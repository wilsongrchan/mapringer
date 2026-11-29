/**
 * The daily leaderboard's data (the stats dialog's Leaderboard tab, board-view.ts).
 * The real board is ranked by the database (supabase/leaderboard.sql
 * mapringer_board); `rankBoard` does the same in the browser for the dev
 * server's made-up players (friends-fake.ts) and the tests.
 */
import type { Difficulty } from "./difficulty";

export type BoardScope = "friends" | "global";

export interface BoardRow {
  /** 1 = top; equal points share a rank */
  rank: number;
  name: string;
  points: number;
  /** the three rings' emoji, ring 1 first */
  emojis: string;
  map: Difficulty | null;
  me: boolean;
}

/** Today's board, or locked until you've finished today's three rings. */
export type BoardView = { status: "ok"; total: number; rows: BoardRow[] } | { status: "locked" };

/** How many rows the board lists before it skips to yours (as mapringer_board does). */
export const BOARD_TOP = 50;

export interface BoardEntry {
  name: string;
  points: number;
  emojis: string;
  map: Difficulty | null;
  me: boolean;
  /** when they finished (ms): the earlier of two equal scores goes first */
  finished: number;
}

/** Rank finished days: points high to low, then who finished first; the top `top`, plus you. */
export function rankBoard(entries: BoardEntry[], top = BOARD_TOP): BoardView {
  const sorted = [...entries].sort((a, b) => b.points - a.points || a.finished - b.finished);
  let rank = 0;
  const rows = sorted.map((e, i): BoardRow => {
    if (i === 0 || e.points !== sorted[i - 1].points) rank = i + 1;
    return { rank, name: e.name, points: e.points, emojis: e.emojis, map: e.map, me: e.me };
  });
  return { status: "ok", total: rows.length, rows: rows.filter((r, i) => i < top || r.me) };
}
