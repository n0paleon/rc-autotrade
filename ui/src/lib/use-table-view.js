import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { compileCel } from "./cel.js";
import { nextSort, normalizeTableView, tableViewKey, viewSort } from "./table-view.js";

/**
 * The saved rule + sort of one table, compiled and pushed back to the worker.
 *
 * The view is persisted next to the table on the worker, so a reload, a worker
 * restart or another browser restores it without retyping. Saving is explicit
 * (Enter or a button), never on every keystroke.
 *
 * `saved` is `snapshot.filters[table]`; when another tab changes it, the hook
 * adopts the new value unless one of this tab's saves is still in flight.
 */
export function useTableView({ table, saved, fields, setTableFilter, localValidation = true }) {
  const [view, setView] = useState(() => normalizeTableView(saved));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const savedRef = useRef(normalizeTableView(saved));

  const persisted = normalizeTableView(saved);
  const persistedKey = tableViewKey(persisted);
  const persistedRef = useRef(persisted);
  persistedRef.current = persisted;

  useEffect(() => {
    const incoming = persistedRef.current;
    if (tableViewKey(incoming) === tableViewKey(savedRef.current)) return;
    savedRef.current = incoming;
    setView(incoming);
    setSaveError("");
  }, [persistedKey]);

  const compiled = useMemo(() => {
    if (!view.expression || !Array.isArray(fields) || fields.length === 0) {
      return { program: null, error: null };
    }
    const result = compileCel(view.expression, fields);
    return result.ok
      ? { program: result.program, error: null }
      : { program: null, error: result.error };
  }, [view.expression, fields]);

  const persist = useCallback(
    async (next, previous) => {
      if (!setTableFilter) return false;
      setSaving(true);
      setSaveError("");
      setView(next);
      try {
        const result = await setTableFilter(table, {
          expression: next.expression,
          sortKey: next.sortKey,
          sortDir: next.sortDir
        });
        // The worker echoes the normalised view; trust it over the draft.
        const echoed = normalizeTableView(result?.filter ?? next);
        savedRef.current = echoed;
        setView(echoed);
        return true;
      } catch (error) {
        // Keep what the worker still has instead of showing a rule that was
        // never saved, and say why on the bar itself.
        setView(previous);
        setSaveError({
          message:
            error?.fields?.expression ||
            error?.fields?.sortKey ||
            error?.fields?.sortDir ||
            error?.message ||
            "Could not save the view.",
          position: Number.isFinite(error?.position) ? error.position : null
        });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [setTableFilter, table]
  );

  const applyExpression = useCallback(
    (expression) => {
      const next = normalizeTableView({ ...view, expression });
      if (tableViewKey(next) === tableViewKey(view)) return Promise.resolve(true);
      return persist(next, view);
    },
    [persist, view]
  );

  const applySort = useCallback(
    (sort) => {
      const next = normalizeTableView({
        ...view,
        sortKey: sort?.key ?? null,
        sortDir: sort?.dir ?? null
      });
      if (tableViewKey(next) === tableViewKey(view)) return Promise.resolve(true);
      return persist(next, view);
    },
    [persist, view]
  );

  /** Cycle a column's sort when its header is clicked. */
  const toggleSort = useCallback(
    (columnKey, columns) => {
      const column = columns?.find((entry) => entry.key === columnKey);
      return applySort(nextSort(viewSort(view), column));
    },
    [applySort, view]
  );

  const clearExpression = useCallback(() => applyExpression(""), [applyExpression]);

  return {
    view,
    program: compiled.program,
    // A locally invalid draft is only blocking when this table has a local
    // validator (the fleet and profit tables). The order log is validated by
    // the worker, so its CEL errors come back through `saveError` instead.
    error: localValidation ? compiled.error : null,
    saving,
    saveError,
    applyExpression,
    applySort,
    toggleSort,
    clearExpression
  };
}
