import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { feedAtBottom, feedScrollIntent } from "../lib/feed.js";
import { formatInt, formatTime, isRecent } from "../lib/format.js";

/** Tone for the feed's active log-level badge, keyed by `LOG_LEVEL`. */
const LOG_LEVEL_TONES = {
  debug: "text-info",
  info: "text-signal",
  warn: "text-gold",
  error: "text-danger"
};

export function FeedPanel({ logs, onClear, notify, epm, logLevel }) {
  const [paused, setPaused] = useState(false);
  const [tailing, setTailing] = useState(true);
  const [frozen, setFrozen] = useState([]);
  const [unread, setUnread] = useState(0);
  const feedRef = useRef(null);
  // A `scroll` event is not proof that the user scrolled: the browser also
  // fires one when the capped window drops its oldest row (scroll anchoring)
  // and when a resize reflows the lines. Only a real gesture may pause the
  // tail, so remember when the wheel, touch, scrollbar or keyboard was used.
  const lastScrollTopRef = useRef(0);
  const gestureUntilRef = useRef(0);
  const mouseDownRef = useRef(false);
  // The scrollback is capped: 400 mounted log lines cost layout on every
  // worker event and the oldest ones are far outside the visible screen.
  const FEED_WINDOW = 120;
  const shown = (paused ? frozen : logs).slice(-FEED_WINDOW);
  const isTailing = tailing && !paused;
  const activeLevel = String(logLevel || "info").toLowerCase();
  const levelTone = LOG_LEVEL_TONES[activeLevel] || "text-muted";

  const scrollToLatest = useCallback(() => {
    const feed = feedRef.current;
    if (!feed) return;
    feed.scrollTop = feed.scrollHeight;
  }, []);

  useEffect(() => {
    if (paused) {
      setUnread(Math.max(0, logs.length - frozen.length));
      return;
    }
    if (!tailing) return;
    scrollToLatest();
  }, [logs, paused, tailing, frozen.length, scrollToLatest]);

  const markScrollGesture = useCallback(() => {
    gestureUntilRef.current = Date.now() + 400;
  }, []);

  const enableTail = useCallback(() => {
    if (paused) {
      setPaused(false);
      setFrozen([]);
      setUnread(0);
    }
    setTailing(true);
    requestAnimationFrame(scrollToLatest);
  }, [paused, scrollToLatest]);

  useEffect(() => {
    const release = () => {
      mouseDownRef.current = false;
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  const handleFeedScroll = () => {
    if (paused) return;
    const feed = feedRef.current;
    if (!feed) return;
    const top = feed.scrollTop;
    const previous = lastScrollTopRef.current;
    lastScrollTopRef.current = top;
    const gesture = mouseDownRef.current || Date.now() < gestureUntilRef.current;
    const intent = feedScrollIntent({
      top,
      previous,
      gesture,
      atBottom: feedAtBottom(feed),
      tailing
    });
    if (intent === "pause") setTailing(false);
    else if (intent === "resume") setTailing(true);
  };

  const handleFeedWheel = (event) => {
    if (paused || event.deltaY === 0) return;
    markScrollGesture();
    // A wheel-down at the bottom has no remaining scroll distance, so there
    // is no `scroll` event to re-arm from; treat it as a request to follow.
    if (event.deltaY > 0 && !tailing && feedAtBottom(feedRef.current)) enableTail();
  };

  const handleFeedTouchMove = () => {
    if (!paused) markScrollGesture();
  };

  const handleFeedKeyDown = (event) => {
    if (paused) return;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) {
      markScrollGesture();
    }
  };

  const handleFeedPointerDown = (event) => {
    if (paused) return;
    // Overlay scrollbars press through to the log row below, so any mouse
    // press is a possible scrollbar drag. The direction check keeps a plain
    // text selection from pausing the feed.
    if (event.pointerType === "mouse") {
      mouseDownRef.current = true;
    }
  };

  const toggleTail = () => {
    if (isTailing) {
      setTailing(false);
      return;
    }
    enableTail();
  };

  const togglePause = () => {
    if (paused) {
      enableTail();
      return;
    }
    setFrozen(logs);
    setUnread(0);
    setPaused(true);
  };

  return (
    <section className="panel flex h-[clamp(15rem,52dvh,27.5rem)] flex-col xl:h-[560px]" data-accent="lime">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-[0.14em] text-muted">
          <span className="led led-pulse bg-signal" />Live system log
        </div>
        <div className="flex items-center gap-1">
          <button
            className={`btn btn-sm max-sm:w-11 max-sm:px-0 ${isTailing ? "btn-signal" : ""}`}
            type="button"
            title={isTailing ? "Stop tailing and hold this line" : "Tail newest log lines"}
            aria-label={isTailing ? "Stop tailing the event log" : "Tail newest event log lines"}
            aria-pressed={isTailing}
            onClick={toggleTail}
          >
            <Icon name="i-arrow-down" className="h-3 w-3" />
            <span className="hidden sm:inline">{isTailing ? "Tailing" : "Tail logs"}</span>
          </button>
          <button
            className="icon-btn h-9 w-9 sm:h-8 sm:w-8"
            type="button"
            title={paused ? "Resume feed" : "Pause feed"}
            aria-label={paused ? "Resume event feed" : "Pause event feed"}
            aria-pressed={paused}
            onClick={togglePause}
          >
            <Icon name={paused ? "i-play" : "i-pause"} className="h-3.5 w-3.5" />
          </button>
          <button
            className="icon-btn h-9 w-9 sm:h-8 sm:w-8"
            type="button"
            title="Clear feed"
            aria-label="Clear event feed"
            onClick={() => {
              setPaused(false);
              setTailing(true);
              setFrozen([]);
              setUnread(0);
              onClear();
            }}
          >
            <Icon name="i-trash" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-carbon-900 to-transparent" />
        <div
          className="feed-screen h-full overflow-y-auto"
          ref={feedRef}
          role="log"
          aria-live="polite"
          aria-label="Worker event log"
          tabIndex={0}
          onScroll={handleFeedScroll}
          onWheel={handleFeedWheel}
          onTouchMove={handleFeedTouchMove}
          onKeyDown={handleFeedKeyDown}
          onPointerDown={handleFeedPointerDown}
        >
          {shown.length === 0 ? <div className="px-3 py-2 font-mono text-[12px] text-faint">[SYS] Waiting for events…</div> : null}
          {shown.map((entry) => (
            <div className={`log-line${isRecent(entry.at, 4000) ? " log-line-new" : ""}`} key={entry.id} data-level={entry.level || "info"} data-scope={String(entry.scope || "sys").toLowerCase()}>
              <span className="log-time">{formatTime(entry.at)}</span>
              <span className="log-scope">{String(entry.scope || "sys").toUpperCase()}</span>
              <span className="log-msg">{entry.message}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t-2 border-line px-3 py-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
        <span
          className={`tag ${levelTone}`}
          id="feed-log-level"
          title={`Active worker log level (LOG_LEVEL=${activeLevel})`}
        >
          Level {activeLevel}
        </span>
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {paused && unread > 0 ? <span className="text-gold">{formatInt(unread)} buffered</span> : null}
          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap bg-info/10 px-1.5 font-semibold tabular-nums text-info"
            id="feed-epm"
            title="All lines appended to the live system log per minute, system and market events alike"
          >
            <span className="inline-block min-w-[calc(6ch+0.48em)] text-right">{epm.toFixed(1)}</span>
            <span>events/min</span>
          </span>
        </span>
      </div>
    </section>
  );
}
