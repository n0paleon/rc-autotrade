import { Block, Chapter, DataTable, Note, RichText, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { PRICE_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

export default function PriceParams({ tryLab, onNavigate }) {
  const page = useManualCopy().pages.harga;

  return (
    <Chapter id="harga" index="02" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <DataTable
        dense
        caption={page.quick.caption}
        columns={page.quick.columns}
        rows={page.quick.rows}
      />

      <Block title={page.form.title} kicker={page.form.kicker}>
        <ScreenshotPlate shot={SHOTS.formPrice} />
      </Block>

      {PRICE_PARAMS.map((param) => (
        <ParamCard key={param.id} param={param} tryLab={tryLab} onNavigate={onNavigate} />
      ))}

      <Block title={page.scenarios.title} kicker={page.scenarios.kicker}>
        <DataTable
          columns={page.scenarios.columns}
          rows={page.scenarios.rows}
        />
      </Block>

      <Note tone="warn" title={page.mistakes.title}>
        <ul>
          {page.mistakes.items.map((item) => (
            <li key={item}><RichText text={item} /></li>
          ))}
        </ul>
      </Note>
    </Chapter>
  );
}
