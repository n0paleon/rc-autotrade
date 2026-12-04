import { useEffect, useRef, useState } from "react";
import { Icon } from "../ModalShell.jsx";
import { formatCopy, useManualCopy } from "./copy/index.jsx";

/**
 * An annotated screenshot plate for the manual.
 *
 * The screenshot is the point: it shows the operator the exact field, chip or
 * row the copy is talking about. Numbered pins and translucent boxes tie the
 * image to the legend below it; the "Full size" button opens the 2× capture
 * in a native dialog so small labels stay readable on a phone without the
 * plate itself becoming a wall-sized image in the prose column.
 *
 * Geometry comes from `screenshots.js`; label, alt text, caption and pin legend
 * come from the active language bundle under `plates.<shot id>`.
 *
 * Everything is measured in percentages, because the plate width changes with
 * the viewport while the crop's aspect ratio does not.
 */
export function ScreenshotPlate({ shot }) {
  const copy = useManualCopy();
  const plateCopy = copy.plates[shot.id] || {};
  const [active, setActive] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const dialogRef = useRef(null);
  // Tables, form crops and card close-ups all read as thumbnails on a phone at
  // column width. Everything except the narrow config strip therefore pans
  // sideways at the capture's native size below the phone breakpoint instead of
  // shrinking its mono labels into pixels.
  const canPan = shot.size !== "compact";

  // The native dialog closes itself on Escape; remember it so the page can stop
  // swallowing the close state and the plate can drop back to its normal view.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const handleClose = () => setZoomed(false);
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  // The manual sheet also listens for Escape to close itself. While the zoom
  // dialog is open, that key belongs to the dialog: swallow it in the capture
  // phase so ManualPage's document listener never sees it.
  useEffect(() => {
    if (!zoomed) return undefined;
    const swallowEscape = (event) => {
      if (event.key === "Escape") event.stopPropagation();
    };
    document.addEventListener("keydown", swallowEscape, true);
    return () => document.removeEventListener("keydown", swallowEscape, true);
  }, [zoomed]);

  const openZoom = () => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    setZoomed(true);
    dialog.showModal();
  };

  const closeZoom = () => dialogRef.current?.close();

  const highlightFrom = (index) => setActive(index);
  const releaseFrom = (index) =>
    setActive((current) => (current === index ? null : current));
  const toggleFrom = (index) =>
    setActive((current) => (current === index ? null : index));

  return (
    <figure className={`manual-plate manual-plate-${shot.size || "standard"}`} data-shot={shot.id}>
      <div className="manual-plate-bar">
        <span className="manual-plate-label">
          <span className="manual-plate-dot" aria-hidden="true" />
          {plateCopy.label}
        </span>
        <button
          type="button"
          className="manual-plate-zoom"
          onClick={openZoom}
          aria-label={formatCopy(copy.plate.zoomAria, { label: plateCopy.label })}
        >
          <Icon name="i-search" className="h-3 w-3" />
          {copy.plate.zoom}
        </button>
        {canPan ? (
          <span className="manual-plate-pan-hint" aria-hidden="true">
            <Icon name="i-chevron" className="h-2.5 w-2.5 rotate-180" />
            {copy.plate.panHint}
            <Icon name="i-chevron" className="h-2.5 w-2.5" />
          </span>
        ) : null}
      </div>

      <div className="manual-plate-frame">
        <div className="manual-plate-canvas" style={{ "--plate-native-width": `${shot.width}px` }}>
          <img
            className="manual-plate-img"
            src={shot.src}
            width={shot.width}
            height={shot.height}
            alt={plateCopy.alt}
            loading="lazy"
            decoding="async"
          />
          {shot.pins.map((pin, index) =>
            pin.box ? (
              <span
                key={`box-${pin.id}`}
                className="manual-highlight"
                data-active={active === index ? "true" : undefined}
                aria-hidden="true"
                style={{
                  left: `${pin.box.x}%`,
                  top: `${pin.box.y}%`,
                  width: `${pin.box.w}%`,
                  height: `${pin.box.h}%`
                }}
              />
            ) : null
          )}
          {shot.pins.map((pin, index) => (
            <button
              key={pin.id}
              type="button"
              className="manual-pin"
              style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
              aria-label={formatCopy(copy.plate.pinAria, { n: index + 1, label: plateCopy.pins?.[pin.id]?.label })}
              aria-pressed={active === index}
              data-active={active === index ? "true" : undefined}
              onMouseEnter={() => highlightFrom(index)}
              onMouseLeave={() => releaseFrom(index)}
              onFocus={() => highlightFrom(index)}
              onBlur={() => releaseFrom(index)}
              onClick={() => toggleFrom(index)}
            >
              <span aria-hidden="true">{index + 1}</span>
            </button>
          ))}
        </div>
      </div>

      <figcaption className="manual-plate-caption">{plateCopy.caption}</figcaption>

      <ol className="manual-legend" aria-label={formatCopy(copy.plate.legendAria, { label: plateCopy.label })}>
        {shot.pins.map((pin, index) => {
          const pinCopy = plateCopy.pins?.[pin.id] || {};
          return (
            <li key={pin.id} data-active={active === index ? "true" : undefined}>
              <span className="manual-legend-num" aria-hidden="true">
                {index + 1}
              </span>
              <div>
                <b>{pinCopy.label}</b>
                <p>{pinCopy.text}</p>
              </div>
            </li>
          );
        })}
      </ol>

      <dialog
        ref={dialogRef}
        className="manual-plate-dialog"
        aria-label={formatCopy(copy.plate.dialogAria, { label: plateCopy.label })}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeZoom();
        }}
      >
        <div className="manual-plate-dialog-bar">
          <span className="manual-plate-label">
            <span className="manual-plate-dot" aria-hidden="true" />
            {plateCopy.label}
          </span>
          <button
            type="button"
            className="manual-plate-zoom"
            onClick={closeZoom}
            aria-label={copy.plate.closeAria}
          >
            <Icon name="i-x" className="h-3.5 w-3.5" />
            {copy.plate.close}
          </button>
        </div>
        <div className="manual-plate-dialog-canvas">
          <img
            src={shot.src}
            width={shot.width * 2}
            height={shot.height * 2}
            alt={plateCopy.alt}
            decoding="sync"
          />
        </div>
        <p className="manual-plate-dialog-note">
          {plateCopy.caption} <span className="manual-plate-dialog-hint">{copy.plate.dialogHint}</span>
        </p>
      </dialog>
    </figure>
  );
}
