import { useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { sound } from "../lib/sound.js";
import { URL_KEY, isRemembered, readStoredToken } from "../useWorker.js";

export function BootScreen({ onLogin, busy, error, onManual }) {
  const [url, setUrl] = useState(() => localStorage.getItem(URL_KEY) || window.location.origin);
  const [token, setToken] = useState(readStoredToken);
  const [remember, setRemember] = useState(isRemembered);
  const [showToken, setShowToken] = useState(false);

  const submit = (event) => {
    event.preventDefault();
    sound.ensure();
    onLogin(url, token.trim(), remember);
  };

  const perks = [
    { icon: "i-shield", tone: "border-signal/50 bg-signal/10 text-signal", text: "Nothing leaves this browser — local worker only" },
    { icon: "i-wifi", tone: "border-info/50 bg-info/10 text-info", text: "Live market feed, even when trading is off" },
    { icon: "i-bolt", tone: "border-gold/50 bg-gold/10 text-gold", text: "Price ceilings and burst protection per target" }
  ];

  return (
    <section className="boot-shell relative flex min-h-dvh items-center justify-center overflow-hidden px-4 sm:px-6">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <span className="sparkle absolute left-[7%] top-[16%] h-2 w-2 bg-gold" />
        <span className="sparkle absolute left-[16%] top-[70%] h-1.5 w-1.5 bg-pink [animation-delay:0.7s]" />
        <span className="sparkle absolute right-[12%] top-[24%] h-1.5 w-1.5 bg-info [animation-delay:1.2s]" />
        <span className="sparkle absolute right-[24%] bottom-[18%] h-2 w-2 bg-violet [animation-delay:0.4s]" />
        <span className="absolute left-[46%] top-[10%] h-1 w-1 bg-ink/40" />
      </div>
      <div className="boot-grid relative grid w-full max-w-6xl items-center lg:grid-cols-[1.08fr_0.92fr] lg:gap-14">
        <div className="boot-intro">
          <p className="inline-flex items-center gap-2 border-2 border-line bg-night-900 px-2 py-1 font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-gold shadow-[3px_3px_0_#05030f]">
            <span className="led led-pulse bg-gold" /> Player 1 · TURU.RC
          </p>
          <div className="mt-5 flex items-start gap-4">
            <div className="hero-coin flex h-14 w-14 shrink-0 items-center justify-center border-2 border-[#05030f] bg-gold text-[#1a1000] shadow-[0_0_0_2px_var(--color-line-strong),4px_4px_0_#05030f]">
              <svg viewBox="0 0 16 16" className="h-8 w-8" aria-hidden="true"><use href="#i-coin" /></svg>
            </div>
            <h1 className="boot-title text-[clamp(2.6rem,7vw,5.4rem)]">
              MARKET<br /><span className="accent">SNIPER</span>
            </h1>
          </div>
          <p className="boot-lede mt-4 max-w-md text-copy text-muted sm:mt-6">
            A headless Rollercoin marketplace sniper. It watches the wire, prices your targets, and buys the dip while you sleep.
          </p>
          <ul className="mt-6 hidden space-y-2 sm:block">
            {perks.map((perk) => (
              <li key={perk.text} className="flex items-center gap-2.5 text-[13px] text-ink-dim">
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center border-2 border-[#05030f] shadow-[2px_2px_0_#05030f] ${perk.tone}`}>
                  <Icon name={perk.icon} className="h-4 w-4" />
                </span>
                {perk.text}
              </li>
            ))}
          </ul>
          <div className="mt-7 hidden flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] uppercase tracking-[0.08em] text-faint sm:flex">
            <span className="text-gold">8-bit loot run</span>
            <span aria-hidden="true">■</span>
            <span>Control deck v1.0</span>
            <span aria-hidden="true">■</span>
            <span>Rollercoin marketplace</span>
          </div>
        </div>

        <div className="panel boot-intro-delay w-full overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b-2 border-line bg-night-850/70 px-4 py-3">
            <span className="panel-title"><span className="led led-pulse bg-signal" />Player login</span>
            <span className="font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-gold">Insert key</span>
          </div>
          <form className="space-y-4 p-4 sm:p-5" autoComplete="off" onSubmit={submit}>
            <label className="field">
              <span>Worker URL</span>
              <input
                className="input"
                type="url"
                inputMode="url"
                autoComplete="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="http://127.0.0.1:8787"
                spellCheck="false"
                required
              />
            </label>
            <label className="field">
              <span>Access key</span>
              <div className="input-with-action">
                <input
                  className="input"
                  type={showToken ? "text" : "password"}
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder="Paste access key"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck="false"
                  required
                />
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={showToken ? "Hide access key" : "Show access key"}
                  aria-pressed={showToken}
                  onClick={() => setShowToken((value) => !value)}
                >
                  <Icon name={showToken ? "i-eye-off" : "i-eye"} />
                </button>
              </div>
            </label>
            <label className="toggle-row">
              <span>Remember on this device<small>Stay signed in after the tab is closed</small></span>
              <input
                type="checkbox"
                className="sr-only"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              <span className="switch" aria-hidden="true" />
            </label>
            {error ? (
              <div className="border-2 border-danger/60 bg-danger/10 px-3 py-2 font-mono text-[12px] uppercase tracking-[0.08em] text-danger shadow-[3px_3px_0_#05030f]" role="alert">
                {error}
              </div>
            ) : null}
            <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy} data-busy={busy ? "true" : undefined} aria-busy={busy}>
              {busy ? "Connecting…" : <>Press start <Icon name="i-play" className="h-3.5 w-3.5" /></>}
            </button>
            <button className="btn btn-sm btn-block" type="button" onClick={onManual}>
              <Icon name="i-book" className="h-3.5 w-3.5 text-gold" />
              First time? Open the field manual
            </button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-line bg-night-950/50 px-4 py-2.5 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
            <span className="flex items-center gap-1.5">
              <Icon name="i-shield" className="h-3 w-3 text-signal" />
              {remember ? "Key saved in this browser" : "Key kept for this tab only"}
            </span>
            <span className="text-violet">Worker v1.0</span>
          </div>
        </div>

        <p className="text-center text-meta text-faint lg:col-span-2">
          {remember
            ? "First run? The access key is printed in the worker terminal. Lock the deck to forget it."
            : "First run? The access key is printed in the worker terminal. It is dropped when this tab closes."}
        </p>
      </div>
    </section>
  );
}
