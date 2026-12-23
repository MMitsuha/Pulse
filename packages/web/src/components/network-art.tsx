/** An isometric illustration of the checks feeding one Pulse instance. */
export function NetworkArt() {
  return (
    <svg viewBox="0 0 580 480" className="brand-art w-full max-w-[640px]" fill="none" aria-hidden="true">
      <defs>
        <path
          id="tile"
          d="M-111 -5Q-119 0 -111 5L-10 59Q0 65 10 59L111 5Q119 0 111-5L10-59Q0-65-10-59Z"
        />
        <g id="layer" stroke="var(--edge)" strokeWidth="1.4" strokeLinejoin="round">
          <path
            d="M-115 0V19Q-115 23 -108 27L-10 80Q0 86 10 80L108 27Q115 23 115 19V0Z"
            fill="var(--face)"
          />
          <path d="M0 62V83" />
          <use href="#tile" fill="var(--box)" />
          <path
            d="M-94 25l4 2m6 3 4 2m6 3 4 2"
            stroke="var(--glow)"
            strokeLinecap="round"
            strokeWidth="3"
          />
          <path d="m36 54 58-31" strokeWidth="4" strokeLinecap="round" />
        </g>
        <g id="probe">
          <use href="#tile" transform="translate(0 10) scale(.37)" fill="var(--shadow)" opacity=".6" />
          <use
            href="#tile"
            transform="translate(0 5) scale(.37)"
            fill="var(--face)"
            stroke="var(--edge)"
            strokeWidth="3"
          />
          <use
            href="#tile"
            transform="scale(.37)"
            fill="var(--box)"
            stroke="var(--edge)"
            strokeWidth="3"
          />
        </g>
        <g id="point">
          <circle r="7" fill="var(--box)" stroke="var(--edge)" />
          <circle r="3.6" fill="var(--glow)" />
        </g>
      </defs>
      <g stroke="var(--edge)" strokeWidth="1.2" opacity=".8">
        <path
          d="M32 220 290 82l258 138-258 140zM32 265l258-138 258 138-258 138z"
          strokeDasharray="4 6"
        />
        <path d="m70 180 440 234M70 414l440-234M80 97l440 234M60 331 500 97" opacity=".65" />
      </g>
      <g stroke="var(--glow)" strokeOpacity=".65" strokeWidth="1.6" strokeLinejoin="round">
        <path d="M102 143v38l150 80M480 143v38l-150 80M102 324l120-64m256 64-120-64M290 394l-76-41v-54" />
        <path d="M290 108v74" strokeDasharray="4 4" />
      </g>
      <use href="#point" x="153" y="208" />
      <use href="#point" x="429" y="208" />
      <use href="#point" x="147" y="300" />
      <use href="#point" x="433" y="300" />
      <use href="#probe" x="102" y="137" />
      <use href="#probe" x="480" y="137" />
      <use href="#probe" x="102" y="324" />
      <use href="#probe" x="478" y="324" />
      <use href="#point" x="290" y="394" />
      <use href="#point" x="290" y="108" />
      <g stroke="var(--glow)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="m99 129-13 7 13 6m6-13 13 7-13 6M464 137l10 5 19-10" />
        <ellipse cx="102" cy="324" rx="15" ry="8" />
        <path d="M87 324h30m-15-8q-11 8 0 16 11-8 0-16M462 324l9-5 12 9 9-5" />
      </g>
      <use href="#tile" transform="translate(290 295)" fill="var(--shadow)" opacity=".55" />
      <use href="#layer" x="290" y="264" />
      <use href="#layer" x="290" y="229" />
      <use href="#layer" x="290" y="194" />
      <use
        href="#tile"
        transform="translate(290 194) scale(.84)"
        stroke="var(--edge)"
        strokeDasharray="4 4"
        opacity=".9"
      />
      <g transform="matrix(.86 .46 -.86 .46 290 194)">
        <rect x="-53" y="-53" width="106" height="106" rx="27" fill="#5546e7" />
        <path
          d="M-38 2h18l10-30L8 26l12-32 6 8h12"
          stroke="white"
          strokeWidth="8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}
