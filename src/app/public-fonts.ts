import { Anybody, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

// Loaded only by the public pages so staff portals keep the system stack.
export const displayFont = Anybody({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-display",
  display: "swap",
});

export const bodyFont = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
  display: "swap",
});

export const codeFont = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-code",
  display: "swap",
});

export const publicFontVariables = `${displayFont.variable} ${bodyFont.variable} ${codeFont.variable}`;
