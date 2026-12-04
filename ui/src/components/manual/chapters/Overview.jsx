import { Badge, Block, DataTable, Formula, Note, Prose, RichText } from "../blocks.jsx";
import { SignalChain } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

const BADGE_TONES = ["gold", "info", "signal", "muted"];

/**
 * Page 01 is both the cover and the short version of the whole guide: the
 * decision ladder, the difference between booked profit and economic margin,
 * and the order in which an operator should fill in numbers.
 */
export default function Overview({ onNavigate }) {
  const copy = useManualCopy();
  const page = copy.pages.ringkas;
  const chain = copy.figures.chain;
  const { profit, order, checks } = page;

  return (
    <section id="ringkas" className="manual-overview" aria-labelledby="manual-hero-title">
      <div className="manual-hero">
        <div className="manual-hero-copy">
          <p className="manual-kicker">{page.kicker}</p>
          <h1 id="manual-hero-title" className="manual-hero-title">
            {page.heroTitle[0]}
            <br />
            {page.heroTitle[1]}
          </h1>
          <p className="manual-hero-lede">{page.heroLede}</p>
          <div className="manual-hero-badges">
            {page.badges.map((badge, index) => (
              <Badge key={badge} tone={BADGE_TONES[index] || "line"}>{badge}</Badge>
            ))}
          </div>
          <div className="manual-hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onNavigate("harga")}>
              {page.startParameters}
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={() => onNavigate("kalkulator")}>
              {page.openCalculator}
            </button>
          </div>
          <dl className="manual-hero-rules">
            {page.rules.map((rule) => (
              <div key={rule.title}>
                <dt>{rule.title}</dt>
                <dd><RichText text={rule.body} /></dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="manual-hero-aside">
          <div className="manual-hero-diagram">
            <div className="manual-diagram-caption">
              <span className="manual-kicker">{chain.kicker}</span>
              <span className="manual-diagram-note">{chain.note}</span>
            </div>
            <SignalChain />
          </div>
          <p className="manual-hero-note">{page.heroNote}</p>
        </div>
      </div>

      <div className="manual-chapter-body manual-overview-body">
        <Block title={checks.title} kicker={checks.kicker}>
          <Prose>
            <p>{checks.intro}</p>
          </Prose>
          <DataTable columns={checks.columns} rows={checks.rows} />
        </Block>

        <Block title={profit.title} kicker={profit.kicker}>
          <Prose>
            {profit.paragraphs.map((paragraph) => (
              <p key={paragraph}><RichText text={paragraph} /></p>
            ))}
          </Prose>
          <DataTable columns={profit.columns} rows={profit.rows} />
          <Formula
            name={profit.formula.name}
            expression={profit.formula.expression}
            note={profit.formula.note}
            example={<p><RichText text={profit.formula.example} /></p>}
          />
          <Prose>
            <p><RichText text={profit.screenshotNote} /></p>
          </Prose>
          <ScreenshotPlate shot={SHOTS.loot} />
        </Block>

        <Block title={order.title} kicker={order.kicker}>
          <ol className="manual-order-list">
            {order.items.map((item) => (
              <li key={item}><RichText text={item} /></li>
            ))}
          </ol>
          <Note tone="safe" title={order.note.title}>
            <p>{order.note.body}</p>
          </Note>
        </Block>
      </div>
    </section>
  );
}
