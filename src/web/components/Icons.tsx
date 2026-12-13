export interface IconProps {
  readonly size?: number;
  readonly className?: string;
}

/**
 * Brand 3×3 Sudoku tile mark ("17" on warm paper with amber & sage cells),
 * matching public-ext/icons/icon-*.png and public/favicon.svg without SVG ID collisions.
 */
export function BrandLogoIcon({ size = 26, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#f5eedc" />
      <path d="M42 2h6a14 14 0 0 1 14 14v6H42V2Z" fill="#f2ca78" opacity="0.82" />
      <path d="M2 42h20v20h-6A14 14 0 0 1 2 48v-6Z" fill="#cbe2d7" opacity="0.92" />
      <rect x="22" y="22" width="20" height="20" fill="#ffffff" opacity="0.38" />
      <path
        d="M22 2.5v59M42 2.5v59M2.5 22h59M2.5 42h59"
        stroke="#c5baa0"
        strokeWidth="1.2"
      />
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill="none"
        stroke="#9b9078"
        strokeOpacity="0.45"
        strokeWidth="1.4"
      />
      <circle cx="10.5" cy="10.5" r="1.15" fill="#8b816a" opacity="0.6" />
      <circle cx="14.2" cy="10.5" r="1.15" fill="#8b816a" opacity="0.6" />
      <circle cx="10.5" cy="14.2" r="1.15" fill="#8b816a" opacity="0.6" />
      <text
        x="31"
        y="44.5"
        textAnchor="middle"
        fontFamily="'Avenir Next', 'Helvetica Neue', -apple-system, sans-serif"
        fontSize="34.5"
        fontWeight="700"
        letterSpacing="-1.4"
        fill="#185440"
      >
        17
      </text>
    </svg>
  );
}

/**
 * Symmetric 3-column bar chart icon for "通关统计".
 */
export function StatsIcon({ size = 17, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.5" y="12.5" width="4" height="7.5" rx="1" />
      <rect x="10" y="4.5" width="4" height="15.5" rx="1" />
      <rect x="16.5" y="8.5" width="4" height="11.5" rx="1" />
    </svg>
  );
}

/**
 * Classic 6-tooth mechanical gear cog icon for "偏好设置".
 */
export function SettingsIcon({ size = 17, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/**
 * Optically centered close (×) stroke icon for dialogs and banners.
 */
export function CloseIcon({ size = 16, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/**
 * Rounded checkmark stroke icon for completed daily challenges and completed digits.
 */
export function CheckIcon({ size = 12, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * Symmetric pause bars icon for the paused board overlay.
 */
export function PauseIcon({ size = 18, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect x="6.5" y="5" width="3.8" height="14" rx="1.4" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1.4" />
    </svg>
  );
}

/**
 * Rounded star icon for new personal best badge.
 */
export function StarIcon({ size = 13, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="m12 3 2.78 5.63 6.22.9-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.92 1.06-6.2L3 9.53l6.22-.9L12 3Z" />
    </svg>
  );
}

/**
 * Minimal trophy emblem icon for the victory ceremony honor card.
 */
export function TrophyIcon({ size = 22, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </svg>
  );
}
