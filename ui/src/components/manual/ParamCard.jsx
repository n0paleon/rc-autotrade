import { Icon } from "../ModalShell.jsx";
import { Badge, RichText, SpecRow } from "./blocks.jsx";
import { useManualCopy } from "./copy/index.jsx";

/** Badge tones by stable tag id; the tag label itself comes from the copy bundle. */
const TAG_TONE = {
  required: "gold",
  item: "signal",
  price: "gold",
  qty: "info",
  partial: "violet",
  risk: "danger",
  floor: "danger",
  discount: "gold",
  automatic: "info",
  doubling: "violet",
  control: "signal",
  capital: "warn",
  technical: "line",
  display: "muted",
  guard: "danger",
  derived: "warn",
  arm: "signal"
};

const DIRECTION_ICON = {
  up: "i-caret-up",
  down: "i-caret-down",
  on: "i-check",
  off: "i-minus"
};

/**
 * One parameter, answered in the order an operator asks:
 * what is it, what changes when I move it, and why it is bounded or defaulted
 * this way. The rationale block is the point of the page; do not bury it.
 *
 * `param` carries only the skeleton (id, name, tags, directions, lab frame);
 * every sentence is read from the active language bundle by the same id.
 */
export function ParamCard({ param, tryLab, onNavigate }) {
  const copy = useManualCopy();
  const text = copy.params[param.id] || {};

  return (
    <SpecRow
      id={`param-${param.id}`}
      name={param.name}
      meta={text.meta}
      tags={param.tags.map((tag) => (
        <Badge key={tag} tone={TAG_TONE[tag] || "line"}>{copy.tags[tag] || tag}</Badge>
      ))}
    >
      <p className="manual-param-summary"><RichText text={text.summary} /></p>

      {param.effects?.length ? (
        <div className="manual-effect-grid">
          {param.effects.map((effect) => {
            const effectCopy = text.effects?.[effect.key] || {};
            return (
              <div key={effect.key} className="manual-effect" data-direction={effect.direction || "none"}>
                <span className="manual-effect-label">
                  <Icon name={DIRECTION_ICON[effect.direction] || "i-info"} className="h-3 w-3" />
                  {effectCopy.label}
                </span>
                <p><RichText text={effectCopy.text} /></p>
              </div>
            );
          })}
        </div>
      ) : null}

      {text.why?.length ? (
        <div className="manual-why">
          <p className="manual-why-title">{text.whyTitle || copy.paramDefaults.whyTitle}</p>
          <ul>
            {text.why.map((reason, index) => (
              <li key={index}><RichText text={reason} /></li>
            ))}
          </ul>
        </div>
      ) : null}

      {text.example ? (
        <p className="manual-param-example">
          <span className="label">{copy.paramDefaults.example}</span> <RichText text={text.example} />
        </p>
      ) : null}

      {text.saran ? (
        <p className="manual-param-saran">
          <span className="label">{copy.paramDefaults.suggestion}</span> <RichText text={text.saran} />
        </p>
      ) : null}

      {param.link || param.lab ? (
        <div className="manual-param-actions">
          {param.link && text.link && onNavigate ? (
            <button
              type="button"
              className="manual-param-link"
              onClick={() => onNavigate(param.link.page)}
            >
              {text.link} <Icon name="i-chevron" className="h-2.5 w-2.5" />
            </button>
          ) : null}
          {param.lab && tryLab ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm manual-param-lab"
              onClick={() => tryLab(param.lab)}
            >
              {copy.paramDefaults.labButton}
            </button>
          ) : null}
        </div>
      ) : null}
    </SpecRow>
  );
}
