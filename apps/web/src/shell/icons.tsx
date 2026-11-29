/** The shell's stroke icons (the boards' set). Decorative: the button around each one carries the words. */
import type { ReactElement, ReactNode } from 'react';
import type { PresetId } from '@exitus/model';

const I = ({ d, children }: { d?: string; children?: ReactNode }) => (
  <svg className="ex-i" viewBox="0 0 24 24" aria-hidden="true">
    {d && <path d={d} />}
    {children}
  </svg>
);

export const X = {
  Chevron: () => <I d="M6 9l6 6 6-6" />,
  Check: () => <I d="M5 12.5l4.5 4.5L19 7.5" />,
  Warn: () => <I d="M12 8v5M12 16.5v.5"><circle cx="12" cy="12" r="9" /></I>,
  Close: () => <I d="M6 6l12 12M18 6L6 18" />,
  People: () => (
    <I d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.6 14.4c2.4-.4 4.3 1.1 4.9 4.1">
      <circle cx="9" cy="8" r="3.2" />
      <circle cx="17" cy="9" r="2.4" />
    </I>
  ),
  Camera: () => <I d="M3.5 7.5h11v9h-11zM14.5 10.5l6-3v9l-6-3" />,
  Whole: () => <I d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  Heat: () => (
    <I>
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="7" opacity=".6" />
      <circle cx="12" cy="12" r="10" opacity=".3" />
    </I>
  ),
  Dice: () => (
    <I>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <circle cx="9" cy="9" r="1" fill="currentColor" />
      <circle cx="15" cy="15" r="1" fill="currentColor" />
      <circle cx="15" cy="9" r="1" fill="currentColor" />
      <circle cx="9" cy="15" r="1" fill="currentColor" />
    </I>
  ),
  Play: () => (
    <svg className="ex-i i-play" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5.5v13l10.5-6.5z" />
    </svg>
  ),
  Pause: () => <I d="M8 5v14M16 5v14" />,
  Back: () => <I d="M15 5l-7 7 7 7" />,
  Upload: () => <I d="M12 15.5V4.5M7.5 9L12 4.5 16.5 9M4.5 15.5v4h15v-4" />,
  Door: () => <I d="M6 20.5V4h12v16.5M3.5 20.5h17M14.5 12.5h.5" />,
  Sign: () => <I d="M3 6.5h18v11H3zM7.5 12h8M12.5 9l3 3-3 3" />,
  Ext: () => <I d="M9 9.5a3 3 0 0 1 6 0V21H9zM12 6.5V3.5M12 3.5h4.5l2 2M10.5 3.5h1.5M9 13.5h6" />,
  Move: () => <I d="M12 3.5v17M3.5 12h17M9 6.5l3-3 3 3M9 17.5l3 3 3-3M6.5 9l-3 3 3 3M17.5 9l3 3-3 3" />,
  Trash: () => <I d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" />,
  Replay: () => <I d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" />,
  Link: () => <I d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />,
  Fire: () => <I d="M12 3c.8 3.4 4.8 5 4.8 9.6a4.8 4.8 0 0 1-9.6 0c0-2.4 1.4-3.6 1.9-5.4.9 1 1.6 1.9 2.6 2.2C11.9 7.4 11.3 5.4 12 3z" />,
  Crowds: () => (
    <I d="M2.5 17c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4M8.5 16c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4M14.5 17c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4">
      <circle cx="6" cy="8" r="2.2" />
      <circle cx="12" cy="7" r="2.2" />
      <circle cx="18" cy="8" r="2.2" />
    </I>
  ),
};

/** Your plan's tools (the board's set), and the few marks its screen needs. */
export const T = {
  Pan: () => <I d="M8.5 12.5V5.8a1.4 1.4 0 0 1 2.8 0v5.7M11.3 11V4.6a1.4 1.4 0 0 1 2.8 0V11M14.1 11.2V6.4a1.4 1.4 0 0 1 2.8 0v7.4c0 3.9-2.4 6.7-6.2 6.7-2.5 0-4-1.2-5.3-3.1l-2.3-3.6a1.5 1.5 0 0 1 2.5-1.7l1.1 1.6" />,
  Wall: () => <I d="M4 6h16M4 12h16M4 18h16M8 6v6M16 6v6M12 12v6" />,
  Erase: () => <I d="M7 20h10M5 15l8-9 6 6-6 7H8z" />,
  Door: () => <I d="M3.5 20.5h4M16.5 20.5h4M7.5 20.5V8.5M7.5 8.5a12 12 0 0 1 12 12" />,
  Exit: () => <I d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" />,
  Main: () => <I d="M12 3l2.6 5.6 6 .7-4.5 4 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.5-4 6-.7z" />,
  Room: () => (
    <I d="M4 5h16v14H4zM4 12h6M14 5v5">
      <circle cx="15.5" cy="15" r="1.3" />
    </I>
  ),
  Scale: () => <I d="M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2" />,
  Undo: () => <I d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  Redo: () => <I d="M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" />,
  Person: () => (
    <I d="M5 20a7 7 0 0 1 14 0">
      <circle cx="12" cy="7.5" r="3.5" />
    </I>
  ),
  Plus: () => <I d="M12 5v14M5 12h14" />,
  Minus: () => <I d="M5 12h14" />,
  Bang: () => <I d="M12 6.5v7M12 17.6v.01" />,
  Ask: () => <I d="M9.3 9.2a2.7 2.7 0 1 1 3.9 2.4c-.8.4-1.2 1-1.2 1.9v.4M12 17.6v.01" />,
  Edit: () => <I d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
};

/** Each fix's picture. */
export const FIX_ICON = { fireDoor: X.Door, exitSign: X.Sign, extinguisher: X.Ext } as const;

/** Who's inside: one picture each. */
export const WHO_ICON: Record<PresetId, () => ReactElement> = {
  office: () => <I d="M4 20.5V6.5h10v14M14 10.5h6v10M2.5 20.5h19M7 9.5h1M10 9.5h1M7 13h1M10 13h1M7 16.5h1M10 16.5h1M17 14h.5M17 17h.5" />,
  'residential-night': () => <I d="M18.5 14.5A7 7 0 0 1 9.5 5.5a7 7 0 1 0 9 9z" />,
  attraction: () => (
    <I d="M2.5 17c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4M8.5 16c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4M14.5 17c.4-2.6 1.8-4 3.5-4s3.1 1.4 3.5 4">
      <circle cx="6" cy="8" r="2.2" />
      <circle cx="12" cy="7" r="2.2" />
      <circle cx="18" cy="8" r="2.2" />
    </I>
  ),
};

/** The door the light spills out of: the same mark as the landing page. */
export function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="ex-mk-spill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#B6F36A" stopOpacity="0.75" />
          <stop offset="1" stopColor="#B6F36A" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="spill" d="M18.4 25.5h3.6l6.5 5.5H14.5z" fill="url(#ex-mk-spill)" />
      <path d="M10 25.5V12a6 6 0 0 1 12 0v13.5z" fill="#B6F36A" />
      <path className="door" d="M10 25.5V12a6 6 0 0 1 8.4-5.5v19z" fill="#221A2E" />
      <circle cx="16.7" cy="17.6" r="0.95" fill="#B6F36A" />
      <path d="M8 25.5V12a8 8 0 0 1 16 0v13.5M5 25.5h22" fill="none" stroke="#F2EAF8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
