import { formatInt, winRatePct } from "./format.js";

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function profitClass(value) {
  const number = Number(value) || 0;
  return number > 0 ? "text-gold" : number < 0 ? "text-danger" : "text-ink-dim";
}

export function winrateClass(value) {
  const number = Number(value);
  if (value == null || !Number.isFinite(number)) return "text-faint";
  return number >= 80 ? "text-signal" : number >= 50 ? "text-gold" : "text-danger";
}

export function percentText(value, digits = 1) {
  const number = Number(value);
  return value != null && Number.isFinite(number) ? `${number.toFixed(digits)}%` : "—";
}

/**
 * Winrate for a report row: non-negative-profit fills (zero included) over
 * completed attempts. The worker derives `successPct`; an older worker still
 * gets the same number from its raw counters.
 */
export function reportWinRate(row) {
  if (!row) return null;
  if (row.successPct != null) {
    const value = Number(row.successPct);
    return Number.isFinite(value) ? value : null;
  }
  const completed = (Number(row.fills) || 0) + (Number(row.failed) || 0);
  return winRatePct(row.wins, completed);
}

export function rateText(value) {
  return value == null ? "—" : `${formatInt(value)}%`;
}
