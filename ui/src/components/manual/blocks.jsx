import { Icon } from "../ModalShell.jsx";

/**
 * Shared building blocks for the field manual.
 *
 * The manual is styled as the cabinet's service insert: chapters are numbered
 * plates, specifications sit on hairline rows, and formulas look like printed
 * calculator slips. Nothing here talks to the worker; the page must read the
 * same before login and with a live deck behind it.
 */

/**
 * Inline rich text for translated copy.
 *
 * The content bundles are plain data, so a paragraph cannot be a JSX fragment
 * without making every locale file a component. Two markers cover the whole
 * manual: `code` spans (backticks) and **bold** runs. Everything else stays a
 * text node, and React escapes it as usual.
 */
const RICH_TEXT_MARKER = /(`[^`]+`|\*\*[^*]+\*\*)/g;

export function RichText({ text }) {
  return String(text)
    .split(RICH_TEXT_MARKER)
    .filter(Boolean)
    .map((part, index) => {
      if (part.startsWith("`") && part.endsWith("`")) {
        return <code key={index}>{part.slice(1, -1)}</code>;
      }
      if (part.startsWith("**") && part.endsWith("**")) {
        return <b key={index}>{part.slice(2, -2)}</b>;
      }
      return <span key={index}>{part}</span>;
    });
}

const NOTE_TONE = {
  info: { border: "border-info/50", bg: "bg-info/5", text: "text-info", icon: "i-info" },
  warn: { border: "border-gold/50", bg: "bg-gold/5", text: "text-gold", icon: "i-alert" },
  danger: { border: "border-danger/50", bg: "bg-danger/5", text: "text-danger", icon: "i-alert" },
  safe: { border: "border-signal/50", bg: "bg-signal/5", text: "text-signal", icon: "i-shield" }
};

/** One numbered page. The id is the page key, hash target and heading anchor. */
export function Chapter({ id, index, title, lede, children }) {
  return (
    <section id={id} data-chapter={id} aria-labelledby={`${id}-title`} className="manual-chapter scroll-mt-24 lg:scroll-mt-20">
      <header className="manual-chapter-head">
        <span className="manual-index" aria-hidden="true">{index}</span>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="manual-chapter-title">{title}</h2>
          {lede ? <p className="manual-lede">{lede}</p> : null}
        </div>
      </header>
      <div className="manual-chapter-body">{children}</div>
    </section>
  );
}

/** A titled sub-section inside a chapter, separated by a rule. */
export function Block({ title, kicker, children, className = "" }) {
  return (
    <section className={`manual-block ${className}`}>
      {title || kicker ? (
        <header className="manual-block-head">
          {kicker ? <span className="manual-kicker">{kicker}</span> : null}
          {title ? <h3>{title}</h3> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** Plain prose at a readable measure. */
export function Prose({ children, className = "" }) {
  return <div className={`manual-prose ${className}`}>{children}</div>;
}

/** The one-paragraph answer that opens a page, before the detail. */
export function Thesis({ children }) {
  return <p className="manual-thesis">{children}</p>;
}

/** A boxed aside: warning, tip, safety note. */
export function Note({ tone = "info", title, children }) {
  const style = NOTE_TONE[tone] || NOTE_TONE.info;
  return (
    <aside className={`manual-note ${style.border} ${style.bg}`}>
      <span className={`manual-note-icon ${style.text}`}>
        <Icon name={style.icon} className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0">
        {title ? <p className={`manual-note-title ${style.text}`}>{title}</p> : null}
        <div className="manual-note-body">{children}</div>
      </div>
    </aside>
  );
}

/** Small mono badge: ranges, roles, defaults. */
export function Badge({ tone = "line", children, title }) {
  return <span className="manual-badge" data-tone={tone} title={title}>{children}</span>;
}

/** Label + value in one line, used by the cheat sheets. */
export function Fact({ label, value, hint }) {
  return (
    <div className="manual-fact">
      <span className="label">{label}</span>
      <div className="manual-fact-value">{value}</div>
      {hint ? <p className="manual-fact-hint">{hint}</p> : null}
    </div>
  );
}

/**
 * A formula plate: the expression, what it means, and one worked example.
 * Expressions are passed as plain strings so the reader can copy them.
 */
export function Formula({ name, expression, note, example, tone = "gold" }) {
  return (
    <div className="manual-formula">
      <div className="manual-formula-head">
        <span className="manual-kicker">FORMULA</span>
        <h3>{name}</h3>
      </div>
      <pre className="manual-formula-expr" data-tone={tone}><code>{expression}</code></pre>
      {note ? <p className="manual-formula-note">{note}</p> : null}
      {example ? <div className="manual-formula-example">{example}</div> : null}
    </div>
  );
}

/**
 * A spec row: field identity on the left, behaviour on the right. This is the
 * manual's parameter sheet, so it uses rules instead of a stack of cards.
 */
export function SpecRow({ id, name, meta, tags, children }) {
  return (
    <article id={id} className="manual-spec-row scroll-mt-24">
      <div className="manual-spec-id">
        <code className="manual-spec-name">{name}</code>
        {meta ? <p className="manual-spec-meta">{meta}</p> : null}
        {tags?.length ? <div className="manual-spec-tags">{tags}</div> : null}
      </div>
      <div className="manual-spec-body">{children}</div>
    </article>
  );
}

/** Responsive data table with a caption and a sticky header on wide screens. */
export function DataTable({ columns, rows, caption, dense = false }) {
  // Copy cells are strings and may carry inline code/bold markers; JSX cells
  // (counters, custom fragments) pass through untouched.
  const renderCell = (cell) => (typeof cell === "string" ? <RichText text={cell} /> : cell);

  return (
    <div className="manual-table-wrap">
      <table className={`manual-table${dense ? " manual-table-dense" : ""}`}>
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">{renderCell(column)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                cellIndex === 0
                  ? <th key={cellIndex} scope="row">{renderCell(cell)}</th>
                  : <td key={cellIndex}>{renderCell(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A compact table for key/value cheat sheets (no long prose). */
export function KeyValue({ rows }) {
  return (
    <dl className="manual-kv">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
