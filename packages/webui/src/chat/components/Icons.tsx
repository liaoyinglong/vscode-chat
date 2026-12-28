import type { JSX } from '@solidjs/web';

interface IconProps {
  size?: number;
}

function Svg(props: IconProps & { children: JSX.Element }) {
  const s = () => props.size ?? 14;
  return (
    <svg
      width={s()}
      height={s()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={{ display: 'block', 'flex-shrink': 0 }}
    >
      {props.children}
    </svg>
  );
}

export function SparkleIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
    </Svg>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </Svg>
  );
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </Svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 11}>
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </Svg>
  );
}

export function StopSquareIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </Svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Svg>
  );
}

export function GitBranchIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </Svg>
  );
}

export function HistoryIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function OpenTabIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </Svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}

export function QuoteIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z" />
      <path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" />
    </Svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 11}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 12}>
      <path d="M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </Svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 13}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  );
}

export function AgyIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 14}>
      <path d="M5 19L10.6 5.8a1.5 1.5 0 0 1 2.8 0L19 19" />
      <path d="M7.8 14.5c2.2-1.6 6.2-1.6 8.4 0" />
    </Svg>
  );
}

export function PiIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 14}>
      <path d="M5 7h14" />
      <path d="M9 7v11" />
      <path d="M15 7v8a3 3 0 0 0 3 3" />
    </Svg>
  );
}

export function OmpIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 14}>
      <path d="M4 18h4.5a6.5 6.5 0 1 1 7 0H20" />
    </Svg>
  );
}

export function ZapIcon(props: IconProps) {
  return (
    <Svg size={props.size ?? 14}>
      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
    </Svg>
  );
}
