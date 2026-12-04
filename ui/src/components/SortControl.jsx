import { Icon } from "./ModalShell.jsx";

/**
 * A column header that is also the sort control.
 *
 * Sorting is not part of the rule language (CEL has no ordering operator), so
 * the header itself is the control: click cycles default direction → reverse →
 * natural order, and `aria-sort` tells a screen reader what the table is doing.
 * This mirrors the item monitor's headers so the gesture is the same everywhere.
 */
export function SortHeader({ column, sort, onSort, className = "", title }) {
  const active = Boolean(sort?.key === column.key);
  const dir = active ? sort.dir : column.defaultDir;
  const description = `${title || column.label} — click to sort${active ? `, currently ${dir === "asc" ? "ascending" : "descending"}` : ""}`;
  return (
    <th
      scope="col"
      className={className}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
      title={description}
    >
      <button
        type="button"
        className="sort-header"
        onClick={() => onSort(column.key)}
        aria-label={`Sort by ${column.label}${active ? `, currently ${dir === "asc" ? "ascending" : "descending"}` : ""}`}
      >
        {column.label}
        <Icon
          name={dir === "asc" ? "i-caret-up" : "i-caret-down"}
          className={`sort-header-icon${active ? " is-active" : ""}`}
        />
      </button>
    </th>
  );
}

/**
 * Explicit sort control for surfaces without a header row: the phone list and
 * the target-fleet cards. `null` means the deck's natural order.
 */
export function SortPicker({ columns, sort, onSort, label = "Sort", className = "" }) {
  const active = Boolean(sort?.key);
  return (
    <div className={`sort-picker ${className}`.trim()} role="group" aria-label={`${label} the table`}>
      <span className="sort-picker-label">{label}</span>
      <select
        className="input input-sm sort-select"
        value={sort?.key ?? ""}
        aria-label={`${label} column`}
        title="Order the rows on screen; natural order is the deck's own ranking"
        onChange={(event) => {
          const key = event.target.value;
          if (!key) {
            onSort(null);
            return;
          }
          const column = columns.find((entry) => entry.key === key);
          onSort({ key, dir: column?.defaultDir ?? "desc" });
        }}
      >
        <option value="">Natural order</option>
        {columns.map((column) => (
          <option key={column.key} value={column.key}>
            {column.label}
          </option>
        ))}
      </select>
      {active ? (
        <button
          className="btn btn-ghost btn-sm sort-direction"
          type="button"
          onClick={() => onSort({ key: sort.key, dir: sort.dir === "asc" ? "desc" : "asc" })}
          title={sort.dir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
          aria-label={`Sort direction: ${sort.dir === "asc" ? "ascending" : "descending"}`}
        >
          <Icon name={sort.dir === "asc" ? "i-caret-up" : "i-caret-down"} className="h-2.5 w-2.5" />
          {sort.dir === "asc" ? "ASC" : "DESC"}
        </button>
      ) : null}
    </div>
  );
}
