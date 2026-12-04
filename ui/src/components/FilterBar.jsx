import { useEffect, useId, useRef, useState } from "react";

import { Icon, ModalShell } from "./ModalShell.jsx";
import { compileCel } from "../lib/cel.js";

const DRAFT_VALIDATION_MS = 350;
const MAX_RULE_CHARS = 2000;

/**
 * The rule and sort strip that sits under a table's header.
 *
 * The rule is a CEL-style boolean expression (`docs/filter-rules.md`). It is
 * validated here against the table's field catalogue before it is sent to the
 * worker, so a typo becomes a red line in the editor instead of a rejected save
 * round trip. The editor and the short field reference live in one modal
 * (`Filter rules · <table>`); opening it never pushes the table down.
 *
 * The sort control is `extra`: tables render it in their column headers on
 * desktop and pass the explicit picker for phones.
 */
export function FilterBar({
  tableId,
  title,
  placeholder = 'status == "filled" && profitRlt > 0.05',
  rule,
  error = null,
  fields = [],
  examples = [],
  count = null,
  saving = false,
  saveError = "",
  onApply,
  onClear,
  extra = null,
  localValidation = true,
  note = ""
}) {
  const inputRef = useRef(null);
  const errorId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const applied = rule?.expression ?? "";
  const [draft, setDraft] = useState(applied);
  const [focused, setFocused] = useState(false);
  const [draftError, setDraftError] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const lastApplied = useRef(applied);

  const canValidate = localValidation && Array.isArray(fields) && fields.length > 0;
  const hasRule = applied.trim() !== "";
  const dirty = draft.trim() !== applied;

  // The saved rule owns the field while it is not being edited, so a reload or
  // a save from another tab lands without stomping on a half-typed draft.
  useEffect(() => {
    if (lastApplied.current === applied) return;
    lastApplied.current = applied;
    if (focused || saving) return;
    setDraft(applied);
    setDraftError(null);
  }, [applied, focused, saving]);

  // Typing is validated after a short pause: a half-typed rule is not an error
  // yet, and flashing red on every keystroke makes the editor unreadable.
  useEffect(() => {
    if (!canValidate) return undefined;
    const text = draft.trim();
    if (!text || text === applied) {
      setDraftError(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      const result = compileCel(text, fields);
      setDraftError(result.ok ? null : result.error);
    }, DRAFT_VALIDATION_MS);
    return () => clearTimeout(timer);
  }, [applied, canValidate, draft, fields]);

  // The server's save error wins, then the applied rule's compile error (a
  // stored rule that no longer compiles), then the live draft check.
  // `saveError` is either an old string or the structured `{message, position}`
  // the worker sends for a rejected CEL rule.
  const serverError = saveError
    ? typeof saveError === "string"
      ? { message: saveError, position: null }
      : saveError
    : null;
  const shownError = serverError || (draft.trim() === applied ? error : draftError);

  const applyText = async (text) => {
    if (canValidate) {
      const result = text ? compileCel(text, fields) : { ok: true };
      if (!result.ok) {
        setDraftError(result.error);
        inputRef.current?.focus();
        return false;
      }
    }
    setDraftError(null);
    setDraft(text);
    const saved = (await onApply?.(text)) !== false;
    if (saved) setDialogOpen(false);
    return saved;
  };

  const apply = () => applyText(draft.trim());

  const clear = async () => {
    setDraft("");
    setDraftError(null);
    const cleared = (await onClear?.()) !== false;
    // A failed clear keeps the old rule; the worker's reason is shown in the
    // editor, so open it instead of hiding the error behind a closed window.
    setDialogOpen(!cleared);
    if (!cleared) inputRef.current?.focus();
    return cleared;
  };

  /** Closing with the X or the backdrop keeps the draft for a later retry. */
  const close = () => setDialogOpen(false);

  /** Cancel does what its name says: the saved rule wins. */
  const cancel = () => {
    setDraft(applied);
    setDraftError(null);
    setDialogOpen(false);
  };

  const loadExample = (example) => {
    setDraft(example);
    setDraftError(null);
    // The modal body is at the editor after opening; keep the caret there so
    // the example can be edited and applied without hunting for the field.
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <>
      <div
        className={`rule-strip${shownError ? " is-invalid" : ""}`}
        data-table={tableId}
        data-active={hasRule ? "true" : undefined}
      >
        <button
          className="rule-open"
          type="button"
          onClick={() => setDialogOpen(true)}
          aria-haspopup="dialog"
          title={hasRule ? "Edit the saved rule" : "Write a rule for this table"}
          aria-label={
            hasRule ? `Edit the ${title} rule` : `Add a rule to the ${title}`
          }
        >
          <span className="filter-bar-label" aria-hidden="true">fx</span>
          {hasRule ? (
            <span className="rule-summary" title={applied}>
              {applied.replace(/\s+/g, " ").trim()}
            </span>
          ) : (
            <span className="rule-empty">Rule</span>
          )}
          {count ? (
            <span
              className="filter-count"
              data-active={hasRule ? "true" : undefined}
              role="status"
              title="Live match count, recalculated from the current rows; never saved."
            >
              {count}
            </span>
          ) : null}
          <Icon name="i-edit" className="rule-open-icon h-3 w-3" />
        </button>
        <div className="rule-strip-actions">
          {extra}
          {hasRule ? (
            <button
              className="icon-btn h-6 w-6"
              type="button"
              onClick={clear}
              title="Clear the rule; the sort is kept"
              aria-label={`Clear the ${title} rule`}
            >
              <Icon name="i-x" className="h-3 w-3" />
            </button>
          ) : null}
        </div>
        {shownError ? (
          <p className="filter-error w-full" id={errorId} role="alert">
            {formatRuleError(shownError)}
          </p>
        ) : null}
      </div>

      {dialogOpen ? (
        <ModalShell
          title={`Filter rules · ${title}`}
          onClose={close}
          wide
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="rule-editor-hint"
                data-over={draft.length > MAX_RULE_CHARS ? "true" : undefined}
              >
                Ctrl/Cmd+Enter to apply · {draft.length} / {MAX_RULE_CHARS}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {hasRule ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={clear}
                    disabled={saving}
                    title="Clear the rule; the sort is kept"
                  >
                    <Icon name="i-x" className="h-3 w-3" /> Clear rule
                  </button>
                ) : null}
                <button className="btn btn-ghost btn-sm" type="button" onClick={cancel} disabled={saving}>
                  Cancel
                </button>
                <button
                  className="btn btn-signal btn-sm"
                  type="button"
                  onClick={apply}
                  disabled={saving}
                  data-busy={saving ? "true" : undefined}
                >
                  <Icon name="i-check" className="h-3 w-3" /> {saving ? "Saving…" : "Apply"}
                </button>
              </div>
            </div>
          }
        >
          <div className="space-y-4 px-4 py-4 sm:px-5">
            <p className="text-body leading-relaxed text-ink-dim">
              A rule is a boolean expression over this table's fields. It is saved as a{" "}
              <b className="text-ink">template</b>; the sort and the results are separate — every
              load recalculates the rows from the current data.
            </p>

            <div>
              <label className="label" htmlFor={`${errorId}-rule`}>
                Rule
              </label>
              <textarea
                ref={inputRef}
                id={`${errorId}-rule`}
                className="input rule-input rule-textarea mt-1.5"
                rows={10}
                data-autofocus
                value={draft}
                aria-invalid={shownError ? true : undefined}
                aria-describedby={shownError ? `${errorId}-editor` : undefined}
                placeholder={placeholder}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                enterKeyHint="enter"
                onChange={(event) => {
                  setDraft(event.target.value);
                  setDraftError(null);
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onKeyDown={(event) => {
                  // Enter is a line break; the shortcut is the deliberate save.
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    apply();
                  }
                }}
              />
              {shownError ? (
                <p className="filter-error" id={`${errorId}-editor`} role="alert">
                  {formatRuleError(shownError)}
                </p>
              ) : null}
            </div>

            <RuleReference
              fields={fields}
              examples={examples}
              note={note}
              saving={saving}
              onUse={loadExample}
            />
          </div>
        </ModalShell>
      ) : null}
    </>
  );
}

/**
 * The editor's error line.
 *
 * The engine reports the failing character, and pointing at a column is what
 * turns "unknown field" into an actionable message for a long rule.
 */
export function formatRuleError(error) {
  if (!error) return "";
  const message = String(error.message || "The rule is not valid.");
  if (typeof error.position === "number" && error.position >= 0) {
    return `${message} (column ${error.position + 1})`;
  }
  return message;
}

/**
 * Short field reference and examples, rendered inside the editor window.
 *
 * The field table is generated from the same catalogue the evaluator validates
 * against, so a field can never be documented here without existing. Examples
 * load into the editor instead of applying immediately: the operator can tweak
 * one before it touches the worker.
 */
function RuleReference({ fields, examples, note, saving, onUse }) {
  return (
    <div className="space-y-3 border-t-2 border-line pt-3">
      <div>
        <h3 className="label">Short reference</h3>
        <p className="mt-1 font-mono text-[12px] leading-relaxed text-faint">
          <b className="text-ink-dim">!</b> not · <b className="text-ink-dim">&amp;&amp;</b> and ·{" "}
          <b className="text-ink-dim">||</b> or · <b className="text-ink-dim">==</b>{" "}
          <b className="text-ink-dim">!=</b> <b className="text-ink-dim">&lt;</b>{" "}
          <b className="text-ink-dim">&lt;=</b> <b className="text-ink-dim">&gt;</b>{" "}
          <b className="text-ink-dim">&gt;=</b> · <b className="text-ink-dim">in</b> list ·{" "}
          <b className="text-ink-dim">+ - * /</b> · <b className="text-ink-dim">a ? b : c</b>
          <br />
          Functions: <b className="text-ink-dim">now()</b>,{" "}
          <b className="text-ink-dim">seconds/minutes/hours/days(n)</b>,{" "}
          <b className="text-ink-dim">abs(n)</b>; text:{" "}
          <b className="text-ink-dim">
            contains, startsWith, endsWith, lowerAscii, upperAscii, trim, size
          </b>
          . Line breaks are allowed.
        </p>
      </div>

      {note ? (
        <p className="border-l-2 border-violet pl-3 text-body leading-relaxed text-ink-dim">
          {note}
        </p>
      ) : null}

      {examples.length > 0 ? (
        <div>
          <h3 className="label">Examples</h3>
          <div className="mt-2 flex flex-col gap-1.5">
            {examples.map((example) => (
              <button
                key={example}
                className="filter-example"
                type="button"
                disabled={saving}
                onClick={() => onUse(example)}
                title="Load this example into the editor"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <h3 className="label">
          {fields.length} field{fields.length === 1 ? "" : "s"}
        </h3>
        {fields.length === 0 ? (
          <p className="mt-1 text-body text-faint">
            This worker does not publish a field catalogue yet; rules are still checked on save.
          </p>
        ) : (
          <div className="rule-fields mt-2 max-h-[30vh] overflow-y-auto overscroll-contain">
            <table className="rule-fields-table">
              <thead className="sticky top-0 bg-night-900">
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Type</th>
                  <th scope="col">What it means</th>
                </tr>
              </thead>
              <tbody>
                {fields.map((field) => (
                  <tr key={field.name}>
                    <td className="whitespace-nowrap text-ink">{field.name}</td>
                    <td className="whitespace-nowrap text-faint">
                      {field.type}
                      {field.nullable ? " / null" : ""}
                    </td>
                    <td className="text-ink-dim">{field.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-meta leading-relaxed text-faint">
        Only the rule template and its sort are stored; the rows and the count are recalculated on
        every load. Empty the rule to show every row again.
      </p>
    </div>
  );
}
