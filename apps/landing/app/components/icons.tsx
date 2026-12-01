// Icons from Devigner Icons (https://icons.devigner.cc), derived from Solar Icon Set by 480 Design
// (https://creativecommons.org/licenses/by/4.0/) and Iconsax by Vuesax. Modified.
// Only the icons this page uses are copied here, so there is no runtime dependency.
function Icon({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return (
    <svg className={`icon ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export function AddIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M6 12h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 18V6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  );
}

export function ArrowRightUpIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M6 18 18 6m0 0H9m9 0v9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  );
}

export function ArrowUpIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M12 20V4m0 0 6 6m-6-6-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  );
}

export function CheckIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" d="m5 13.26 2.59 2.7c.66.7 1 1.04 1.41 1.04s.75-.35 1.41-1.04L19 7" />
    </Icon>
  );
}

export function CloseIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="m7.76 7.76 8.48 8.48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m7.76 16.24 8.48-8.48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  );
}

export function CopyIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M6 11c0-2.83 0-4.24.88-5.12S9.18 5 12 5h3c2.83 0 4.24 0 5.12.88S21 8.18 21 11v5c0 2.83 0 4.24-.88 5.12S17.82 22 15 22h-3c-2.83 0-4.24 0-5.12-.88S6 18.82 6 16z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 19a3 3 0 0 1-3-3v-6c0-3.77 0-5.66 1.17-6.83S7.23 2 11 2h4a3 3 0 0 1 3 3" stroke="currentColor" strokeWidth="1.5" />
    </Icon>
  );
}

export function DocumentIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M3 10c0-3.77 0-5.66 1.17-6.83S7.23 2 11 2h2c3.77 0 5.66 0 6.83 1.17S21 6.23 21 10v4c0 3.77 0 5.66-1.17 6.83S16.77 22 13 22h-2c-3.77 0-5.66 0-6.83-1.17S3 17.77 3 14z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 10h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8 14h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </Icon>
  );
}

export function HamburgerMenuIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M20 7H4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M20 12H4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M20 17H4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </Icon>
  );
}

export function MoonIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="m21.07 11.86-.64-.4zm-8.93-8.93-.38-.64zM21.25 12c0 5.1-4.14 9.25-9.25 9.25v1.5c5.94 0 10.75-4.81 10.75-10.75zM12 21.25A9.25 9.25 0 0 1 2.75 12h-1.5c0 5.94 4.81 10.75 10.75 10.75zM2.75 12c0-5.1 4.14-9.25 9.25-9.25v-1.5A10.75 10.75 0 0 0 1.25 12zm12.75 2.25A5.75 5.75 0 0 1 9.75 8.5h-1.5c0 4 3.25 7.25 7.25 7.25zm4.93-2.78a5.8 5.8 0 0 1-4.93 2.78v1.5c2.63 0 4.94-1.4 6.2-3.5zM9.75 8.5a5.8 5.8 0 0 1 2.78-4.93l-.77-1.28A7.3 7.3 0 0 0 8.25 8.5zM12 2.75a.4.4 0 0 1-.27-.12.3.3 0 0 1-.08-.15c0-.03 0-.12.1-.19l.78 1.28c.5-.3.67-.86.6-1.3A1.13 1.13 0 0 0 12 1.25zm9.7 9.5c-.06.1-.15.1-.18.1a.3.3 0 0 1-.15-.08.4.4 0 0 1-.12-.27h1.5c0-.72-.57-1.08-1.03-1.14-.43-.06-1 .1-1.3.6z" fill="currentColor" />
    </Icon>
  );
}

export function PauseIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M2 6c0-1.89 0-2.83.59-3.41C3.17 2 4.1 2 6 2s2.83 0 3.41.59C10 3.17 10 4.1 10 6v12c0 1.89 0 2.83-.59 3.41C8.83 22 7.9 22 6 22s-2.83 0-3.41-.59C2 20.83 2 19.9 2 18z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M14 6c0-1.89 0-2.83.59-3.41C15.17 2 16.1 2 18 2s2.83 0 3.41.59C22 3.17 22 4.1 22 6v12c0 1.89 0 2.83-.59 3.41-.58.59-1.52.59-3.41.59s-2.83 0-3.41-.59C14 20.83 14 19.9 14 18z" stroke="currentColor" strokeWidth="1.5" />
    </Icon>
  );
}

export function PlayIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M16.16 6.84C19.4 9.03 21 10.13 21 12s-1.61 2.97-4.84 5.16a42 42 0 0 1-4.93 2.92C8 21.71 6.4 22.53 4.96 21.63c-1.45-.9-1.58-2.8-1.84-6.57A45 45 0 0 1 3 12c0-.94.05-1.99.12-3.06.26-3.77.4-5.66 1.84-6.57C6.4 1.47 8 2.3 11.23 3.92q1.27.63 2.35 1.27c.81.47 1.7 1.04 2.58 1.65" stroke="currentColor" strokeWidth="1.5" />
    </Icon>
  );
}

export function ShieldCheckIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M3 10.42c0-3.2 0-4.8.38-5.34.38-.53 1.88-1.05 4.88-2.08l.58-.2C10.4 2.28 11.19 2 12 2s1.6.27 3.16.8l.58.2c3 1.03 4.5 1.55 4.88 2.08.38.54.38 2.14.38 5.34v1.57c0 5.64-4.24 8.38-6.9 9.54-.72.31-1.08.47-2.1.47s-1.38-.16-2.1-.47C7.24 20.37 3 17.63 3 11.99z" stroke="currentColor" strokeWidth="1.5" />
      <path d="m9.5 12.4 1.43 1.6 3.57-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  );
}

export function SunIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 2v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M12 20v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M22 12h-2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4 12H2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="m19.07 4.93-1.41 1.41" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="m6.34 17.66-1.41 1.41" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="m19.07 19.07-1.41-1.41" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M6.34 6.34 4.93 4.93" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </Icon>
  );
}
