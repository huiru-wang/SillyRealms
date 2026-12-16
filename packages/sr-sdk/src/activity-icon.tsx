/** Shared by the story and the host's activation panel. The adjacent text carries the meaning. */
export function ActivityIcon({ kind }: { kind: 'atom' | 'spark' }) {
  return (
    <svg data-activity-icon={kind} aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      {kind === 'atom' ? <>
        {[-45, 45].map(angle => (
          <g key={angle} transform={`rotate(${angle} 12 12)`}>
            <ellipse cx="12" cy="12" rx="11.25" ry="4.28" />
          </g>
        ))}
        <circle cx="12" cy="12" r="1.55" fill="currentColor" stroke="none" />
      </> : <>
        <path d="M12.7 2.86a9.16 9.16 0 1 0 8.44 8.44" />
        <path d="M18.1 1.9c.53 2.86 1.14 3.48 4 4-2.86.53-3.47 1.14-4 4-.52-2.86-1.14-3.47-4-4 2.86-.52 3.48-1.14 4-4Z" />
        <circle cx="11.8" cy="12.25" r="1.65" fill="currentColor" stroke="none" />
      </>}
    </svg>
  );
}
