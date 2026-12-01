// One look for everything drawn over the game: slate surfaces with a thin light
// border, cyan as the only accent. Colour otherwise means state: green is money
// or healthy, amber a warning or a lit signal lamp, red damage or unread.

export const PANEL = 'rounded-xl border border-white/10 bg-slate-950/85 shadow-lg shadow-slate-950/40';

const INTERACTIVE = 'cursor-pointer transition focus-visible:outline-2 focus-visible:outline-cyan-400 active:scale-[0.97]';

// HUD toolbars.
export const TOOL_GROUP = `pointer-events-auto flex h-11 items-center p-1 ${PANEL}`;
export const TOOL_BTN = `flex h-full min-w-9 items-center justify-center gap-1.5 rounded-lg px-2 text-slate-200 hover:bg-white/10 hover:text-white ${INTERACTIVE}`;
export const TOOL_LABEL = 'hidden text-xs font-semibold lg:inline';
export const TOOL_KEY = 'rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] leading-none text-slate-400';

/** A button standing on a panel (instrument pod, menu pages). */
export const CHIP_BTN = `flex items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${INTERACTIVE}`;
export const CHIP_IDLE = 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 hover:text-white';
/** The one main action of a menu page. */
export const PRIMARY_BTN = `flex items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40 ${INTERACTIVE}`;

/** List rows on menu pages, the same as the pause menu rows. */
export const ROW = 'border-l-2 transition-colors';
export const ROW_IDLE = 'border-transparent bg-white/[0.03] hover:border-cyan-400/60 hover:bg-white/[0.07]';
export const ROW_ACTIVE = 'border-cyan-400 bg-cyan-400/10';
export const SECTION_TITLE = 'font-display text-xs font-semibold uppercase tracking-widest text-slate-400';
export const FIELD = 'min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none';
