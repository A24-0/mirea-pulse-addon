import './SectionTabs.css';

export function SectionTabs({ label, names, selected, onSelect }: {
  label: string;
  names: [string, string];
  selected: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="section-tabs" role="tablist" aria-label={label}>
      {names.map((name, index) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={selected === index}
          tabIndex={selected === index ? 0 : -1}
          onClick={() => onSelect(index)}
          onKeyDown={(event) => {
            if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            onSelect(next);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
