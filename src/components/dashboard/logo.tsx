export function Logo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="11" fill="#15181d" stroke="#2a3039" />
      <path d="M8 29c4-7 9-11 16-11s9 3 9 3" fill="none" stroke="#2f3a4a" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8 22c4-6 8-9 13-9.5s9 1.5 11 3" fill="none" stroke="#3c4f6b" strokeWidth="1.6" strokeLinecap="round" />
      <path
        d="M9 30l6-6 4 3 6-8 5 3 2-5"
        fill="none"
        stroke="#6ea8fe"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="17" r="2.6" fill="#3ecf8e" />
    </svg>
  );
}
