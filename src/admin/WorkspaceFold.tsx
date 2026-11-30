import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import "../ownerWorkspace.css";

/** Secondary work stays out of the daily view and is fetched only after its first opening.
 * Once opened, keep its state while collapsed so a draft or review is not discarded. */
export function WorkspaceFold({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  return <section className="panel owner-fold">
    <h2 className="owner-fold-heading"><button type="button" className="owner-fold-button" aria-expanded={open} aria-controls={id} onClick={() => { if (!open) setVisited(true); setOpen(!open); }}>
      <span>{title}</span>{open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
    </button></h2>
    <div id={id} className="owner-fold-body" hidden={!open}>{visited ? children : null}</div>
  </section>;
}
