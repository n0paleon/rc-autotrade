import { Icon } from "../ModalShell.jsx";
import { Badge, SpecRow } from "./blocks.jsx";

const TAG_TONE = {
  WAJIB: "gold",
  ITEM: "signal",
  HARGA: "gold",
  QTY: "info",
  PARTIAL: "violet",
  RISIKO: "danger",
  FLOOR: "danger",
  DISKON: "gold",
  OTOMATIS: "info",
  DOUBLING: "violet",
  KONTROL: "signal",
  MODAL: "warn",
  TEKNIS: "line",
  TAMPILAN: "muted",
  PENGAMAN: "danger",
  TURUNAN: "warn",
  ARM: "signal"
};

const DIRECTION_ICON = {
  up: "i-caret-up",
  down: "i-caret-down",
  on: "i-check",
  off: "i-minus"
};

/** Inline code in the spec copy: text between backticks becomes a code span. */
function RichText({ text }) {
  const parts = String(text).split(/(`[^`]+`)/g);
  return parts.map((part, index) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={index}>{part.slice(1, -1)}</code>
    ) : (
      <span key={index}>{part}</span>
    )
  );
}

/**
 * One parameter, answered in the order an operator asks:
 * what is it, what changes when I move it, and why it is bounded or defaulted
 * this way. The rationale block is the point of the page; do not bury it.
 */
export function ParamCard({ param, tryLab, onNavigate }) {
  return (
    <SpecRow
      id={`param-${param.id}`}
      name={param.name}
      meta={param.meta}
      tags={param.tags.map((tag) => (
        <Badge key={tag} tone={TAG_TONE[tag] || "line"}>{tag}</Badge>
      ))}
    >
      <p className="manual-param-summary">{param.summary}</p>

      {param.effects?.length ? (
        <div className="manual-effect-grid">
          {param.effects.map((effect) => (
            <div key={effect.label} className="manual-effect" data-direction={effect.direction || "none"}>
              <span className="manual-effect-label">
                <Icon name={DIRECTION_ICON[effect.direction] || "i-info"} className="h-3 w-3" />
                {effect.label}
              </span>
              <p><RichText text={effect.text} /></p>
            </div>
          ))}
        </div>
      ) : null}

      {param.why?.length ? (
        <div className="manual-why">
          <p className="manual-why-title">{param.whyTitle || "Kenapa angka ini"}</p>
          <ul>
            {param.why.map((reason, index) => (
              <li key={index}><RichText text={reason} /></li>
            ))}
          </ul>
        </div>
      ) : null}

      {param.example ? (
        <p className="manual-param-example">
          <span className="label">Contoh</span> <RichText text={param.example} />
        </p>
      ) : null}

      {param.saran ? (
        <p className="manual-param-saran">
          <span className="label">Saran</span> <RichText text={param.saran} />
        </p>
      ) : null}

      {param.link || param.lab ? (
        <div className="manual-param-actions">
          {param.link && onNavigate ? (
            <button
              type="button"
              className="manual-param-link"
              onClick={() => onNavigate(param.link.page)}
            >
              {param.link.label} <Icon name="i-chevron" className="h-2.5 w-2.5" />
            </button>
          ) : null}
          {param.lab && tryLab ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm manual-param-lab"
              onClick={() => tryLab(param.lab)}
            >
              Hitung di kalkulator
            </button>
          ) : null}
        </div>
      ) : null}
    </SpecRow>
  );
}
