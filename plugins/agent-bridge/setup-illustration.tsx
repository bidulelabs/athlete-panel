export function SetupIllustration({ step }: { step: 'Copy' | 'Paste' | 'Approve' }) {
  return (
    <svg
      className="agent-setup-step-art"
      aria-hidden="true"
      viewBox="0 0 176 96"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="88" cy="49" rx="59" ry="43" fill="var(--accent-soft)" stroke="none" />
      {step === 'Copy' && (
        <>
          <g transform="translate(43 15) rotate(-8 25 30)">
            <rect x="1" y="6" width="50" height="62" rx="8" fill="var(--surface)" />
            <rect x="15" y="1" width="22" height="11" rx="4" fill="var(--surface-raised)" />
            <path d="M13 25h26M13 34h26M13 43h14" />
          </g>
          <g transform="translate(87 35) rotate(7 22 17)">
            <path
              d="M0 10Q0 0 10 0H43Q53 0 53 10V27Q53 37 43 37H21L9 47V37Q0 37 0 27Z"
              fill="var(--accent)"
            />
            <path d="M15 19h.1M26 19h.1M37 19h.1" stroke="#141515" strokeWidth="5" />
          </g>
          <path d="M107 25l5-9m4 14 11-5" stroke="var(--accent)" strokeWidth="2.5" />
        </>
      )}
      {step === 'Paste' && (
        <g transform="rotate(-5 85 48)">
          <rect x="30" y="16" width="110" height="62" rx="9" fill="var(--surface)" />
          <path d="M31 31h108M41 23h2m5 0h2m5 0h2M44 44h59M44 54h40" />
          <path d="M94 61l53-20-17 42-11-17-25-5Z" fill="var(--accent)" />
          <path d="m119 66 28-25" />
        </g>
      )}
      {step === 'Approve' && (
        <g transform="translate(50 11)">
          <path
            d="M38 0q16 10 32 12v18q0 26-32 40Q6 56 6 30V12Q23 10 38 0Z"
            fill="var(--surface)"
          />
          <circle cx="38" cy="32" r="17" fill="var(--accent)" />
          <path d="m30 32 6 6 11-12" stroke="#141515" strokeWidth="3" />
          <path d="m79 18 7-5m-6 14 10 1M-4 34l-8 3" stroke="var(--accent)" strokeWidth="2.5" />
        </g>
      )}
    </svg>
  );
}
