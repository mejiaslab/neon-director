export interface AttackIconProps {
  className?: string;
}

/**
 * Vector SVG icons matching the procedural 3D entities in src/vr/entities.ts.
 */
export function NormalSphereIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="help-icon-normal-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#00f0ff" stopOpacity="0.45" />
          <stop offset="65%" stopColor="#ff2bd6" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#05030e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="help-icon-normal-split" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00f0ff" />
          <stop offset="48%" stopColor="#00f0ff" />
          <stop offset="52%" stopColor="#ff2bd6" />
          <stop offset="100%" stopColor="#ff2bd6" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="29" fill="url(#help-icon-normal-halo)" />
      {/* Wireframe icosahedron cage */}
      <polygon
        points="32,9 51,20 51,44 32,55 13,44 13,20"
        stroke="url(#help-icon-normal-split)"
        strokeWidth="2.2"
        strokeLinejoin="round"
        fill="#0b1026"
        fillOpacity="0.55"
      />
      <polygon
        points="32,9 44,27 32,48 20,27"
        stroke="url(#help-icon-normal-split)"
        strokeWidth="1.4"
        strokeLinejoin="round"
        opacity="0.85"
      />
      <path
        d="M13 20L32 23L51 20M13 44L32 39L51 44M20 27L13 44M44 27L51 44"
        stroke="url(#help-icon-normal-split)"
        strokeWidth="1.2"
        opacity="0.75"
      />
      {/* Bright white core */}
      <circle cx="32" cy="32" r="9.5" fill="#ffffff" />
      <circle cx="29" cy="29" r="3" fill="#e0f2fe" opacity="0.9" />
    </svg>
  );
}

export function CrossSphereIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="help-icon-cross-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ff2bd6" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#05030e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="29" fill="url(#help-icon-cross-halo)" />
      <polygon
        points="32,9 51,20 51,44 32,55 13,44 13,20"
        stroke="#ff2bd6"
        strokeWidth="2.2"
        strokeLinejoin="round"
        fill="#1e0b2e"
        fillOpacity="0.55"
      />
      <polygon
        points="32,9 44,27 32,48 20,27"
        stroke="#00f0ff"
        strokeWidth="1.35"
        strokeLinejoin="round"
        opacity="0.85"
      />
      <circle cx="32" cy="32" r="9" fill="#ffffff" opacity="0.9" />
      {/* Bold front diagonal X bars matching crossBarGeo */}
      <line x1="20" y1="20" x2="44" y2="44" stroke="#05030e" strokeWidth="6.5" strokeLinecap="round" />
      <line x1="44" y1="20" x2="20" y2="44" stroke="#05030e" strokeWidth="6.5" strokeLinecap="round" />
      <line x1="20" y1="20" x2="44" y2="44" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" />
      <line x1="44" y1="20" x2="20" y2="44" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

export function BombSphereIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="help-icon-bomb-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ff1e42" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#05030e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="29" fill="url(#help-icon-bomb-halo)" />
      {/* Radiating crimson spikes */}
      <polygon points="32,5 35.5,16 28.5,16" fill="#ff1e3c" />
      <polygon points="32,59 35.5,48 28.5,48" fill="#ff1e3c" />
      <polygon points="5,32 16,28.5 16,35.5" fill="#ff1e3c" />
      <polygon points="59,32 48,28.5 48,35.5" fill="#ff1e3c" />
      <polygon points="12,12 22,17 17,22" fill="#ff3b5c" />
      <polygon points="52,12 42,17 47,22" fill="#ff3b5c" />
      <polygon points="12,52 22,47 17,42" fill="#ff3b5c" />
      <polygon points="52,52 42,47 47,42" fill="#ff3b5c" />
      {/* Dark matte icosahedron core */}
      <polygon
        points="32,16 45,24 45,40 32,48 19,40 19,24"
        fill="#161124"
        stroke="#ff4d6d"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M19 24L32 30L45 24M32 30V48" stroke="#33224a" strokeWidth="1.2" />
      {/* Tilted rotating warning ring */}
      <ellipse
        cx="32"
        cy="32"
        rx="22"
        ry="8.5"
        transform="rotate(-24 32 32)"
        stroke="#ff4d6d"
        strokeWidth="2.2"
        opacity="0.9"
      />
    </svg>
  );
}

export function FeintSphereIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="help-icon-feint-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#05030e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="help-icon-feint-cage" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00f0ff" />
          <stop offset="50%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#ff2bd6" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="29" fill="url(#help-icon-feint-halo)" />
      {/* Ghosted shifted silhouette */}
      <circle cx="44" cy="32" r="10" stroke="#ff2bd6" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.55" />
      <polygon
        points="28,11 45,21 45,43 28,53 11,43 11,21"
        stroke="url(#help-icon-feint-cage)"
        strokeWidth="2.1"
        strokeLinejoin="round"
        fill="#151030"
        fillOpacity="0.55"
      />
      <ellipse cx="28" cy="32" rx="20" ry="7" transform="rotate(20 28 32)" stroke="#ffffff" strokeWidth="1.7" opacity="0.8" />
      <circle cx="28" cy="32" r="8.5" fill="#ffffff" />
      {/* Electric shift arc */}
      <path
        d="M40 20L49 26L43 32L53 38L44 45"
        stroke="#e9d5ff"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GoldenEmpIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="help-icon-gold-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffd700" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#05030e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#help-icon-gold-halo)" />
      {/* Two orthogonal white gyroscope rings */}
      <ellipse
        cx="32"
        cy="32"
        rx="24"
        ry="9"
        transform="rotate(-28 32 32)"
        stroke="#ffffff"
        strokeWidth="2"
        opacity="0.9"
      />
      <ellipse
        cx="32"
        cy="32"
        rx="24"
        ry="9"
        transform="rotate(62 32 32)"
        stroke="#fef08a"
        strokeWidth="1.8"
        opacity="0.85"
      />
      <polygon
        points="32,12 48,22 48,42 32,52 16,42 16,22"
        stroke="#ffd700"
        strokeWidth="2.3"
        strokeLinejoin="round"
        fill="#422006"
        fillOpacity="0.45"
      />
      <circle cx="32" cy="32" r="9.5" fill="#ffffff" />
      <circle cx="32" cy="32" r="5" fill="#fde047" opacity="0.55" />
    </svg>
  );
}

export function SideWallIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <pattern id="help-icon-side-stripes" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="8" fill="#ffb347" fillOpacity="0.72" />
          <rect x="4" width="4" height="8" fill="#7c2d12" fillOpacity="0.45" />
        </pattern>
      </defs>
      {/* Tunnel frame */}
      <rect x="6" y="8" width="52" height="48" rx="4" stroke="#334155" strokeWidth="1.8" fill="#090d1f" />
      {/* Left vertical laser hazard wall */}
      <rect x="8" y="10" width="22" height="44" fill="url(#help-icon-side-stripes)" stroke="#fff3b0" strokeWidth="2" />
      {/* Dodge arrow toward safe opposite side */}
      <path
        d="M36 32H51M45 25L52 32L45 39"
        stroke="#22d3ee"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CeilingWallIcon({ className = 'h-14 w-14' }: AttackIconProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <pattern id="help-icon-ceil-stripes" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="8" fill="#ffb347" fillOpacity="0.72" />
          <rect x="4" width="4" height="8" fill="#7c2d12" fillOpacity="0.45" />
        </pattern>
      </defs>
      {/* Tunnel frame */}
      <rect x="6" y="8" width="52" height="48" rx="4" stroke="#334155" strokeWidth="1.8" fill="#090d1f" />
      {/* Wide upper horizontal laser hazard wall */}
      <rect x="8" y="10" width="48" height="22" fill="url(#help-icon-ceil-stripes)" stroke="#fff3b0" strokeWidth="2" />
      {/* Duck arrow pointing downward */}
      <path
        d="M32 37V51M25 45L32 52L39 45"
        stroke="#22d3ee"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
