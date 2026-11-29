/**
 * The stats dialog's Leaderboard tab: today's three-ring totals, ranked among
 * your friends or everyone. It opens once you've finished today's rings (the
 * database enforces that, see supabase/leaderboard.sql), lists the top 50 and
 * your own row, and has the switch that keeps you off the global board.
 */
import { BOARD_TOP, type BoardRow, type BoardScope, type BoardView } from "./board";
import { friendsApi, type FriendsApi } from "./friends";
import { button, el, nameOf } from "./friends-view";
import { t } from "./i18n";
import { DAY_MAX, fmtPoints } from "./puzzle";

export interface BoardCtx {
  /** Today's day number (the player's local date). */
  today: number;
  signIn(): void;
  /** Switch to the Friends tab (to add friends, or set a nickname). */
  openFriends(): void;
}

let scope: BoardScope = "friends";
let run = 0; // a newer render replaces an older one still loading

const MAP_KEY = { easy: "diffEasy", standard: "diffStandard", hard: "diffHard" } as const;

/** Show the Leaderboard tab in `box`; while it loads, the orange ring spins (as on Friends). */
export function renderBoard(box: HTMLElement, ctx: BoardCtx): void {
  const mine = ++run;
  const loading = el("div", "friends-loading");
  loading.setAttribute("role", "status");
  loading.setAttribute("aria-label", t("boardLoading"));
  loading.append(el("span", "ring-spinner"));
  box.replaceChildren(loading);
  const show = (...parts: Node[]) => mine === run && box.replaceChildren(...parts);
  friendsApi()
    .then(async (api) => {
      if (mine !== run) return;
      if (!api) return show(signedOut(ctx));
      show(...(await boardPage(api, box, ctx)));
    })
    .catch((e) => {
      console.warn("board", e);
      show(scopeSwitch(box, ctx), el("p", "small", t("boardError")));
    });
}

function signedOut(ctx: BoardCtx) {
  const d = el("div", "friends-signin");
  d.append(el("p", "small", t("boardSignIn")), button(t("signInTitle"), ctx.signIn, "primary"));
  return d;
}

/** Friends | Everyone */
function scopeSwitch(box: HTMLElement, ctx: BoardCtx) {
  const bar = el("div", "board-scope");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", t("boardScopeLabel"));
  for (const s of ["friends", "global"] as const) {
    const b = button(t(s === "friends" ? "boardFriends" : "boardGlobal"), () => {
      if (scope === s) return;
      scope = s;
      renderBoard(box, ctx);
    });
    b.setAttribute("aria-pressed", String(scope === s));
    bar.append(b);
  }
  return bar;
}

async function boardPage(api: FriendsApi, box: HTMLElement, ctx: BoardCtx): Promise<Node[]> {
  const global = scope === "global";
  // (the switch and the nickname nudge are extras: if they can't be read, they just don't show)
  const [view, off, me] = await Promise.all([
    api.board(scope, ctx.today),
    global ? api.offBoard().catch(() => null) : null,
    api.me().catch(() => null),
  ]);
  const out: Node[] = [scopeSwitch(box, ctx)];
  out.push(...boardList(view, ctx));
  if (view.status === "ok" && !global && view.total < 2) {
    out.push(el("p", "small board-note", t("boardNoFriends")), button(t("boardAddFriends"), ctx.openFriends, "link-btn"));
  }
  if (me && !me.name && view.status === "ok") {
    const p = el("p", "small board-note");
    p.append(t("boardNoNickname"), " ");
    p.append(button(t("boardSetNickname"), ctx.openFriends, "link-btn"));
    out.push(p);
  }
  if (global && off !== null) out.push(onBoardSwitch(api, off));
  return out;
}

function boardList(view: BoardView, ctx: BoardCtx): Node[] {
  if (view.status === "locked") return [el("p", "small board-locked", t("boardLocked"))];
  const head = el("p", "small board-head", t("boardHead", { n: ctx.today, count: view.total }));
  const list = el("ol", "friends-list board-list");
  view.rows.forEach((r, i) => {
    // your row, further down than the top: a gap first
    if (i === BOARD_TOP && r.me) list.append(el("li", "board-gap", "⋯"));
    list.append(row(r));
  });
  return [head, list];
}

function row(r: BoardRow) {
  const li = el("li", r.me ? "board-row me" : "board-row");
  const who = el("span", "friend-name board-name");
  who.append(r.me ? `${nameOf(r)} ` : nameOf(r));
  if (r.me) who.append(el("small", "", t("boardYou")));
  const sub = el("small", "board-sub", r.map ? `${r.emojis} · ${t(MAP_KEY[r.map])}` : r.emojis);
  const name = el("span", "board-who");
  name.append(who, sub);
  const pts = el("span", "board-pts");
  pts.append(el("strong", "", fmtPoints(r.points)), el("small", "", ` / ${DAY_MAX}`));
  li.append(el("span", "board-rank", String(r.rank)), name, pts);
  return li;
}

/** "Show me on the global leaderboard" (on unless you switch it off) */
function onBoardSwitch(api: FriendsApi, off: boolean) {
  const label = el("label", "friends-share");
  const box = el("input");
  box.type = "checkbox";
  box.checked = !off;
  box.addEventListener("change", () => api.setOffBoard(!box.checked).catch(() => (box.checked = !box.checked)));
  const words = el("span");
  words.append(el("span", "", t("boardShowMe")), el("small", "", t("boardShowMeNote")));
  label.append(box, words);
  return label;
}
