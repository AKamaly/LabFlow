/** The mark on the TestFlow Agent button in the top bar, drawn with theme tokens. */
export function TestFlowMark({ size = 22 }: { size?: number }): JSX.Element {
  return (
    <svg className="lf-testflow-mark" width={size} height={size * (456 / 708)} viewBox="170 284 708 456" aria-hidden="true">
      <g transform="translate(-26 0)" fill="var(--accent)" stroke="var(--accent)">
        <g fill="none" strokeWidth="40" strokeLinejoin="round" strokeLinecap="round">
          <path d="M330 352 H420 V452 H520" />
          <path d="M330 672 H420 V572 H520" />
          <path d="M720 512 H800" />
        </g>
        <g stroke="none">
          <rect x="204" y="292" width="126" height="120" rx="26" />
          <rect x="204" y="612" width="126" height="120" rx="26" />
          <rect x="520" y="392" width="200" height="240" rx="48" />
        </g>
        <path d="M790 452 L870 512 L790 572 Z" strokeWidth="16" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
