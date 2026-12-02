import { useEffect, useRef, useState } from "react";

const EXAMPLE = `ISS (ZARYA)
1 25544U 98067A   24067.54791435  .00016717  00000+0  10270-3 0  9993
2 25544  51.6436  21.4977 0007417  69.6797  42.8652 15.49815384435014
HUBBLE SPACE TELESCOPE
1 20580U 90037B   24066.91065741  .00000518  00000+0  19991-4 0  9993
2 20580  28.4694  84.0643 0002957  52.3874 307.7426 15.09265245431464`;

export default function TleModal({
  open,
  initial,
  onClose,
  onSubmit,
}: {
  open: boolean;
  initial?: string;
  onClose: () => void;
  onSubmit: (text: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(initial ?? "");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setText(initial ?? "");
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open, initial]);

  const records = text.split("\n").filter((l) => /^1 \d/.test(l.trim())).length;

  return (
    <dialog ref={ref} className="tle-modal glass" onClose={onClose} onCancel={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (records >= 2) onSubmit(text);
        }}
      >
        <h2>Screen your own TLEs</h2>
        <p className="muted">
          Paste two or more element sets in 2-line or 3-line (name + 2 lines) format — e.g. from CelesTrak or
          Space-Track. The window starts at the current UTC time.
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          placeholder={EXAMPLE}
          rows={10}
          aria-label="TLE text"
        />
        <div className="modal-foot">
          <span className="muted small">{records} element set{records === 1 ? "" : "s"} detected</span>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={() => setText(EXAMPLE)}>Use example</button>
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={records < 2}>Screen objects</button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
