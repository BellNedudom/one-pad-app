// Small line icons in the spirit of SF Symbols.
import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 18, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const PlusIcon = (p: P) => (
  <Svg {...p} strokeWidth={2.4}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)
export const SearchIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </Svg>
)
export const GearIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.54V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.54-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.54V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.54 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.54 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
  </Svg>
)
export const ChevronLeftIcon = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
)
export const TrashIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
  </Svg>
)
export const UndoIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
)
export const RedoIcon = (p: P) => (
  <Svg {...p}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Svg>
)
export const TextFormatIcon = (p: P) => (
  <Svg {...p}>
    <path d="M3 19 8.5 5h1L15 19M5 14.5h8" />
    <path d="M17.5 19v-6.5M15 15.5c0-1.7 1.1-3 2.8-3s2.7 1.2 2.7 2.9V19M20.5 16.6c-.7-.4-1.6-.6-2.6-.5-1.6.2-2.6 1-2.4 2.1.2 1 1.4 1.4 2.8 1 .9-.3 1.7-.9 2.2-1.6" />
  </Svg>
)
export const CheckIcon = (p: P) => (
  <Svg {...p} strokeWidth={2.4}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
)
export const SortIcon = (p: P) => (
  <Svg {...p}>
    <path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5" />
  </Svg>
)
export const GridIcon = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.8" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" />
  </Svg>
)
export const StackIcon = (p: P) => (
  <Svg {...p}>
    <rect x="7" y="3.5" width="13.5" height="11" rx="2.5" />
    <path d="M17 17.5v.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 18v-6.5A2.5 2.5 0 0 1 5.5 9H6" />
  </Svg>
)
export const NoteIcon = (p: P) => (
  <Svg {...p}>
    <rect x="4.5" y="3" width="15" height="18" rx="3.5" />
    <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
  </Svg>
)
export const XIcon = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
)
export const FolderIcon = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v7.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" />
  </Svg>
)
export const PinIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 4h6l-.8 6.2 3.3 3.3v1.5h-11v-1.5l3.3-3.3zM12 15v5.5" />
  </Svg>
)
export const ListIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01M9 6.5h11M9 12h11M9 17.5h11" />
  </Svg>
)
export const CompactIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 5.5h6M4.5 10h6M4.5 14.5h6M4.5 19h6M13.5 5.5h6M13.5 10h6M13.5 14.5h6M13.5 19h6" />
  </Svg>
)
export const ClockIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4.5v4h4M12 8v4.3l2.8 1.7" />
  </Svg>
)
export const RestoreIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 8 4.5 12.5 9 17M5 12.5h9.5a5 5 0 0 0 0-10H12" />
  </Svg>
)
export const LockIcon = (p: P) => (
  <Svg {...p}>
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M7.8 10.5h8.4a2.3 2.3 0 0 1 2.3 2.3v4.9a2.3 2.3 0 0 1-2.3 2.3H7.8a2.3 2.3 0 0 1-2.3-2.3v-4.9a2.3 2.3 0 0 1 2.3-2.3z" />
  </Svg>
)
export const UnlockIcon = (p: P) => (
  <Svg {...p}>
    <path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7M7.8 10.5h8.4a2.3 2.3 0 0 1 2.3 2.3v4.9a2.3 2.3 0 0 1-2.3 2.3H7.8a2.3 2.3 0 0 1-2.3-2.3v-4.9a2.3 2.3 0 0 1 2.3-2.3z" />
  </Svg>
)
export const TagIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 5.8v5.4c0 .6.2 1.1.6 1.5l6.8 6.7a2 2 0 0 0 2.9 0l5.1-5.1a2 2 0 0 0 0-2.9l-6.7-6.8A2 2 0 0 0 11.200 4H5.800A1.800 1.800 0 0 0 4 5.800zM8.400 8.400h.01" />
  </Svg>
)
export const KeyIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12.2 11.8 20 4M17 7l2.4 2.4M14.6 9.4l1.6 1.6M12.6 15a4.3 4.3 0 1 1-8.6 0 4.3 4.3 0 0 1 8.6 0z" />
  </Svg>
)
export const ShieldIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.4 7 9 4.1-1.6 7-4.7 7-9V6zM9 12l2.2 2.2L15.2 10" />
  </Svg>
)
export const EyeIcon = (p: P) => (
  <Svg {...p}>
    <path d="M2.8 12S6 5.8 12 5.8 21.2 12 21.2 12 18 18.2 12 18.2 2.8 12 2.8 12zM14.6 12a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0z" />
  </Svg>
)
export const ExportIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 14.5v-11M8 7l4-4 4 4M7.5 10.5H7A2.5 2.5 0 0 0 4.5 13v5A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-5a2.5 2.5 0 0 0-2.5-2.5h-.5" />
  </Svg>
)
export const SelectIcon = (p: P) => (
  <Svg {...p}>
    <path d="M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM8.6 12.2l2.4 2.4 4.6-5" />
  </Svg>
)
export const DownloadIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 4v10.5M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </Svg>
)
export const MinusIcon = (p: P) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="M5 12h14" />
  </Svg>
)
