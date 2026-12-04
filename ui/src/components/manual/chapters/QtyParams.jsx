import { Block, Chapter, DataTable, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { StockRuler } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { QTY_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

export default function QtyParams({ tryLab }) {
  const page = useManualCopy().pages.qty;

  return (
    <Chapter id="qty" index="04" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <DataTable
        dense
        caption={page.quick.caption}
        columns={page.quick.columns}
        rows={page.quick.rows}
      />

      <StockRuler />

      <Block title={page.form.title} kicker={page.form.kicker}>
        <ScreenshotPlate shot={SHOTS.formQty} />
      </Block>

      {QTY_PARAMS.map((param) => (
        <ParamCard key={param.id} param={param} tryLab={tryLab} />
      ))}

      <Block title={page.scenarios.title} kicker={page.scenarios.kicker}>
        <DataTable columns={page.scenarios.columns} rows={page.scenarios.rows} />
      </Block>
    </Chapter>
  );
}
