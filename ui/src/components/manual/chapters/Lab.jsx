import { Block, Chapter, DataTable, Note, Prose, Thesis } from "../blocks.jsx";
import { PlannerLab } from "../PlannerLab.jsx";
import { useManualCopy } from "../copy/index.jsx";

export default function Lab({ request }) {
  const page = useManualCopy().pages.kalkulator;

  return (
    <Chapter id="kalkulator" index="07" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <Block title={page.labBlock.title} kicker={page.labBlock.kicker}>
        <PlannerLab request={request} />
      </Block>

      <Block title={page.diagnosis.title} kicker={page.diagnosis.kicker}>
        <DataTable columns={page.diagnosis.columns} rows={page.diagnosis.rows} />
        <Prose>
          <p>{page.diagnosis.prose}</p>
        </Prose>
      </Block>

      <Block title={page.liveChecklist.title} kicker={page.liveChecklist.kicker}>
        <ul className="manual-checklist manual-checklist-box">
          {page.liveChecklist.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Block>

      <Note tone="safe" title={page.finalNote.title}>
        <p>{page.finalNote.body}</p>
      </Note>
    </Chapter>
  );
}
