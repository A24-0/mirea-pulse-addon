export function Artwork() {
  return (
    <svg aria-hidden="true" className="ev-art" viewBox="0 0 360 200" fill="none">
      <defs>
        <linearGradient id="top" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#d1fbff" />
          <stop offset="1" stopColor="#538bff" />
        </linearGradient>
        <linearGradient id="face">
          <stop stopColor="#5c9fff" />
          <stop offset="1" stopColor="#2145c2" />
        </linearGradient>
        <pattern id="grid" width="72" height="36" patternUnits="userSpaceOnUse">
          <path d="M0 0L72 36M0 36L72 0" stroke="#90cfff" opacity=".21" />
        </pattern>
      </defs>
      <rect width="360" height="200" fill="url(#grid)" />
      <g stroke="#86edff" strokeWidth="1.5">
        <path d="M28 142l55-28 55 27m89-23 51 25 61-30M72 44l47 24 48-24" />
        {[
          [28, 142],
          [339, 113],
          [72, 44],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="3" fill="#bcffff" />
        ))}
      </g>
      {[76, 44, 12].map((y) => (
        <g key={y} transform={'translate(100 ' + y + ')'}>
          <path d="M0 41l82 41v23L0 64Z" fill="url(#face)" />
          <path d="M82 82l82-41v23l-82 41Z" fill="#112d99" />
          <path d="M0 41L82 0l82 41-82 41Z" fill="url(#top)" stroke="#bceaff" />
          <path d="M11 57l34 17" stroke="#143caa" strokeWidth="6" strokeLinecap="round" />
          <path d="M59 81l1 .5m9 4.5 1 .5" stroke="#72ffde" strokeWidth="5" strokeLinecap="round" />
          <path d="M96 87l54-27" stroke="#488aff" strokeWidth="4" strokeLinecap="round" />
        </g>
      ))}
      <g
        transform="translate(182 54) scale(1 .5) rotate(45)"
        fill="none"
        stroke="#1b49c9"
        strokeWidth="8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M-19-15l-16 15 16 15M19-15L35 0 19 15M6-23L-6 23" />
      </g>
      {[
        [65, 84],
        [285, 48],
        [305, 148],
      ].map(([x, y]) => (
        <path
          key={x}
          transform={'translate(' + x + ' ' + y + ')'}
          d="M0-10Q1 0 10 0Q0 1 0 10Q-1 0-10 0Q0-1 0-10"
          fill="white"
        />
      ))}
    </svg>
  );
}

export function Illustration({ kind }: { kind: string }) {
  if (kind === 'infra') return <Artwork />;
  return (
    <svg className="ev-art" aria-hidden="true" viewBox="0 0 360 200" fill="none">
      <defs>
        <linearGradient id="glass" x2="1" y2="1">
          <stop stopColor="#f4fbff" />
          <stop offset="1" stopColor="#96bbff" />
        </linearGradient>
        <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="9" cy="9" r="1" fill="#ffffff50" />
        </pattern>
      </defs>
      <rect width="360" height="200" fill="url(#dots)" />
      <ellipse
        cx="187"
        cy="102"
        rx="157"
        ry="60"
        transform="rotate(-16 187 102)"
        stroke="#ffffff55"
      />
      <g transform="translate(185 100) rotate(-8)">
        <rect x="-86" y="-55" width="180" height="130" rx="16" fill="#141274" opacity=".53" />
        <rect
          x="-90"
          y="-65"
          width="180"
          height="130"
          rx="16"
          fill="url(#glass)"
          stroke="white"
          strokeWidth="2"
        />
        <path d="M-89-37H89" stroke="#6984cd" />
        {[-72, -59, -46].map((x) => (
          <circle key={x} cx={x} cy="-51" r="4" fill="#526bc4" />
        ))}
        {kind === 'data' ? (
          <g>
            {[24, 47, 37, 69].map((h, i) => (
              <rect
                key={h}
                x={i * 34 - 62}
                y={49 - h}
                width="21"
                height={h}
                rx="4"
                fill={i === 3 ? '#1656d8' : '#6d9cff'}
              />
            ))}
            <path
              d="M-55 9L-18-15 13-7 54-32"
              stroke="#112e91"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        ) : kind === 'design' ? (
          <g>
            {['#ff699f', '#ffc445', '#524dc9', '#1bc5c2'].map((c, i) => (
              <rect
                key={c}
                x={i * 32 - 65}
                y="-20"
                width="36"
                height="68"
                rx="9"
                fill={c}
                stroke="white"
                strokeWidth="2"
                transform={'rotate(' + (i * 10 - 15) + ' 0 12)'}
              />
            ))}
          </g>
        ) : kind === 'drone' ? (
          <g stroke="#174998" strokeWidth="5" strokeLinecap="round">
            <path d="M-45-14L45 40M-45 40L45-14" />
            {[-45,45].flatMap(x => [-14,40].map(y => <g key={x+','+y} transform={'translate('+x+' '+y+')'}>
              <circle r="19" fill="#b9efff" strokeWidth="3" />
              <path d="M-12 5L12-5" />
            </g>))}
            <rect x="-14" y="-6" width="28" height="38" rx="10" fill="#37c7da"/>
            <circle cy="20" r="5" fill="#fff" strokeWidth="2"/>
          </g>
        ) : kind === 'code' ? (
          <g>
            <rect x="-25" y="-28" width="50" height="84" rx="9" fill="#1644a2" />
            <rect x="-19" y="-22" width="38" height="65" rx="5" fill="#62d9fb" />
            <circle cy="49" r="3" fill="white" />
          </g>
        ) : (
          <path
            d="M-31-8L-57 14-31 36M31-8L57 14 31 36M11-17L-11 45"
            stroke="#4a39ac"
            strokeWidth="10"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>
      {[
        [64, 85],
        [271, 25],
        [287, 151],
      ].map(([x, y]) => (
        <path
          key={x}
          transform={'translate(' + x + ' ' + y + ')'}
          d="M0-12Q1 0 12 0Q0 1 0 12Q-1 0-12 0Q0-1 0-12"
          fill="white"
        />
      ))}
    </svg>
  );
}
