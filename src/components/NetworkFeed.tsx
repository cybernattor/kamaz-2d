import React from 'react';
import { nameColorForId } from '../game/nameGenerator';

export interface FeedEvent {
  id: string;
  type: 'chat' | 'join' | 'leave' | 'notice';
  playerId: string;
  name: string;
  text?: string;
  // Lifetime in ms; drives the fade-out so it ends exactly when App.tsx
  // removes the event. Falls back to a plain toast without a fade.
  ttl?: number;
  // A chat line written by another player (as opposed to a system notice).
  incoming?: boolean;
}

interface NetworkFeedProps {
  events: FeedEvent[];
}

const FADE_OUT_MS = 1200;

function lifetimeAnimation(ev: FeedEvent, entry: string) {
  if (!ev.ttl) return entry;
  return `${entry}, feedFadeOut ${FADE_OUT_MS}ms ease-in ${Math.max(0, ev.ttl - FADE_OUT_MS)}ms forwards`;
}

/**
 * On-screen radio feed: chat lines and join/leave announcements, so you see
 * them while driving instead of only inside the multiplayer modal. Each event
 * is pushed once by App.tsx and expires itself (see FEED_EVENT_TTL_MS there);
 * this component just renders whatever is still in the list, oldest on top.
 * Older lines are dimmed so the newest message always stands out.
 */
export const NetworkFeed: React.FC<NetworkFeedProps> = ({ events }) => {
  if (events.length === 0) return null;

  return (
    <div
      id="network-feed"
      // Sits in the HUD's normal flex flow, directly above the controls-legend
      // panel (see HUD.tsx) — anchored there instead of at a guessed pixel
      // offset so it never overlaps it or the minimap, at any screen size.
      className="pointer-events-none w-full sm:max-w-md flex flex-col font-mono text-[13px] leading-snug"
      aria-live="polite"
    >
      {events.map((ev, index) => {
        const color = nameColorForId(ev.playerId);
        const isLatest = index === events.length - 1;
        const dim = isLatest ? 1 : Math.max(0.7, 1 - (events.length - 1 - index) * 0.08);
        // Minecraft-style lines: plain text with a shadow on a thin dark strip,
        // no cards or icons, so the chat reads as part of the game screen.
        const style = { opacity: dim, animation: lifetimeAnimation(ev, 'fadeIn 0.15s ease-out') };

        if (ev.type === 'chat') {
          return (
            <div key={ev.id} style={style} className="chat-line break-words bg-black/40 px-1.5 py-0.5 text-white">
              <span style={{ color }}>&lt;{ev.name}&gt;</span> {ev.text}
            </div>
          );
        }

        if (ev.type === 'notice') {
          return (
            <div key={ev.id} style={style} className="chat-line break-words bg-black/40 px-1.5 py-0.5 text-amber-300">
              {ev.text}
            </div>
          );
        }

        return (
          <div key={ev.id} style={style} className="chat-line bg-black/40 px-1.5 py-0.5 text-yellow-300">
            {ev.name} {ev.type === 'join' ? 'зашёл в эфир' : 'вышел из эфира'}
          </div>
        );
      })}
    </div>
  );
};
