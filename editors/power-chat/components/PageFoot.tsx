/** Under a web page in a message: what there is to say about it, and to do. */
export function PageFoot({
  about = "",
  choices,
}: {
  about?: string;
  choices: Array<{ label: string; onSelect: () => void }>;
}) {
  if (!about && choices.length === 0) return null;
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-x-3.5 px-0.5 text-[12.5px] text-[var(--pc-text-3)]">
      {about && <span role="status">{about}</span>}
      {choices.map(({ label, onSelect }) => (
        <button
          key={label}
          type="button"
          onClick={onSelect}
          className="py-1 text-[#8fb8ff] hover:underline max-md:py-3!"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
