import { ChevDown } from '../ui/icons.jsx';

export default function SectionHead({ id, label, folded, onToggle, headRef, children }) {
  const toggle = (e) => {
    if (!e.target.closest('.sec-head-actions')) onToggle(id);
  };
  return (
    <div className="section-label recents-label has-head" ref={headRef} onClick={toggle}>
      <button className="sec-head" aria-expanded={!folded}>
        <span className="sec-head-label">{label}</span>
        <ChevDown className="sec-head-chev" aria-hidden="true" />
      </button>
      <span className="sec-head-actions">{children}</span>
    </div>
  );
}