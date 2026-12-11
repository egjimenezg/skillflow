import type { ReactNode } from "react";

export function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return <svg aria-hidden="true" className="icon" fill="none" height={size} viewBox="0 0 24 24" width={size}>{children}</svg>;
}

export const PullIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <circle cx="6" cy="5" r="2.5" stroke="currentColor" strokeWidth="2" />
    <circle cx="18" cy="18" r="2.5" stroke="currentColor" strokeWidth="2" />
    <path d="M6 8v11M18 15V9a4 4 0 0 0-4-4h-2m0 0 3-3m-3 3 3 3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon size={17}>
    <circle cx="11" cy="11" r="6" stroke="currentColor" strokeWidth="2" />
    <path d="m16 16 4 4" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
  </Icon>
);

export const SkillIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M12 3 4 7v6c0 4 3.4 7.2 8 8 4.6-.8 8-4 8-8V7l-8-4Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="2" />
    <path d="m9 12 2 2 4-4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </Icon>
);

export const LockIcon = () => (
  <Icon size={17}>
    <rect height="8" rx="2" stroke="currentColor" strokeWidth="2" width="14" x="5" y="11" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2" />
  </Icon>
);

export const ChevronRightIcon = ({ size = 17 }: { size?: number }) => (
  <Icon size={size}><path d="m9 18 6-6-6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></Icon>
);

export const ArrowLeftIcon = () => (
  <Icon size={15}><path d="M19 12H5m0 0 6-6m-6 6 6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></Icon>
);

export const ExternalLinkIcon = () => (
  <Icon size={14}>
    <path d="M14 4h6v6m0-6-9 9" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
  </Icon>
);

export const PlayIcon = () => (
  <Icon size={14}><path d="M7 5v14l12-7L7 5Z" fill="currentColor" stroke="currentColor" strokeLinejoin="round" strokeWidth="2" /></Icon>
);

export const WatchIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="2" />
    <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
  </Icon>
);

export const WorkflowIcon = ({ size }: { size?: number }) => (
  <Icon size={size}>
    <rect height="6" rx="1.5" stroke="currentColor" strokeWidth="2" width="7" x="3" y="3" />
    <rect height="6" rx="1.5" stroke="currentColor" strokeWidth="2" width="7" x="14" y="15" />
    <path d="M6.5 9v3a3 3 0 0 0 3 3h4.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </Icon>
);
