import { Block, Chapter, DataTable, Note, RichText, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { ITEM_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

export default function ItemParams({ tryLab }) {
  const page = useManualCopy().pages.item;
  const itemId = ITEM_PARAMS.find((param) => param.id === "itemId");
  const active = ITEM_PARAMS.find((param) => param.id === "active");

  return (
    <Chapter id="item" index="05" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <Block title={page.card.title} kicker={page.card.kicker}>
        <ScreenshotPlate shot={SHOTS.cardItem} />
      </Block>

      {itemId ? <ParamCard param={itemId} tryLab={tryLab} /> : null}

      <Block title={page.fields.title} kicker={page.fields.kicker}>
        <DataTable columns={page.fields.columns} rows={page.fields.rows} />
      </Block>

      {active ? <ParamCard param={active} tryLab={tryLab} /> : null}

      <Block title={page.criteria.title} kicker={page.criteria.kicker}>
        <ul className="manual-checklist manual-checklist-box">
          {page.criteria.items.map((item) => (
            <li key={item}><RichText text={item} /></li>
          ))}
        </ul>
        <Note tone="warn" title={page.criteria.note.title}>
          <p>{page.criteria.note.body}</p>
        </Note>
      </Block>
    </Chapter>
  );
}
