import { Block, Chapter, DataTable, Formula, Note, RichText, Thesis } from "../blocks.jsx";
import { AutoPriceTrace } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

export default function AutoLevel() {
  const page = useManualCopy().pages.auto;

  return (
    <Chapter id="auto" index="03" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <Block title={page.mechanics.title} kicker={page.mechanics.kicker}>
        <DataTable columns={page.mechanics.columns} rows={page.mechanics.rows} />
      </Block>

      <Formula
        name={page.formula.name}
        expression={page.formula.expression}
        note={page.formula.note}
        example={<p><RichText text={page.formula.example} /></p>}
      />

      <Block title={page.card.title} kicker={page.card.kicker}>
        <ScreenshotPlate shot={SHOTS.cardAuto} />
      </Block>

      <AutoPriceTrace />

      <Block title={page.scenarios.title} kicker={page.scenarios.kicker}>
        <DataTable columns={page.scenarios.columns} rows={page.scenarios.rows} />
      </Block>

      <Block title={page.calibration.title} kicker={page.calibration.kicker}>
        <ol className="manual-order-list">
          {page.calibration.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
        <Note tone="warn" title={page.calibration.note.title}>
          <p>{page.calibration.note.body}</p>
        </Note>
      </Block>
    </Chapter>
  );
}
