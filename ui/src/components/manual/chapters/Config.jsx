import { Block, Chapter, DataTable, Formula, Note, Prose, RichText, Thesis } from "../blocks.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";
import { useManualCopy } from "../copy/index.jsx";

export default function Config() {
  const page = useManualCopy().pages.config;

  return (
    <Chapter id="config" index="06" title={page.title} lede={page.lede}>
      <Thesis>{page.thesis}</Thesis>

      <Block title={page.panel.title} kicker={page.panel.kicker}>
        <ScreenshotPlate shot={SHOTS.config} />
      </Block>

      <Block title={page.modes.title} kicker={page.modes.kicker}>
        <DataTable columns={page.modes.columns} rows={page.modes.rows} />
        <Note tone="info" title={page.modes.note.title}>
          <p>{page.modes.note.body}</p>
        </Note>
      </Block>

      <Block title={page.pacing.title} kicker={page.pacing.kicker}>
        <Formula
          name={page.pacing.formula.name}
          expression={page.pacing.formula.expression}
          note={page.pacing.formula.note}
          example={<p><RichText text={page.pacing.formula.example} /></p>}
        />
        <Prose>
          {page.pacing.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </Prose>
        <DataTable columns={page.pacing.columns} rows={page.pacing.rows} />
      </Block>

      <Block title={page.markup.title} kicker={page.markup.kicker}>
        <Formula
          name={page.markup.formula.name}
          expression={page.markup.formula.expression}
          note={page.markup.formula.note}
          example={<p><RichText text={page.markup.formula.example} /></p>}
        />
        <Prose>
          {page.markup.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </Prose>
        <DataTable columns={page.markup.columns} rows={page.markup.rows} />
        <Note tone="warn" title={page.markup.note.title}>
          <p>{page.markup.note.body}</p>
        </Note>
      </Block>
    </Chapter>
  );
}
