# KEYLM Platform — UI Design Guide

**Version:** 2026-09-17 · derived from the KEYLM platform frontend (React 18 + Vite + Tailwind 3 + shadcn/ui)

**Audience:** teams building a **separate, self-contained web UI** that must look and feel like it
belongs to the KEYLM platform — e.g. the audio→text transcription add-on for knowledge-base
documents, which runs on its own machine, has its own backend, and shares no code with the platform.

---

## How to use this document

**This document is self-contained.** You have no access to the KEYLM platform source tree, and you
do not need it. Every token value, class string, and config file required to reproduce the look is
reproduced here verbatim. Where a real implementation is short enough to be useful, it is inlined in
full.

The intended path is **not** "copy our components" — it is:

1. Scaffold a stock **shadcn/ui** project (Tailwind 3).
2. Drop in our `theme.css` (§3) and `tailwind.config.js` (§4) — these replace the shadcn defaults.
3. Replace the **class strings** in the generated primitives with ours (§8). shadcn's components are
   vendored into your repo by design, so editing them is the supported workflow.
4. Follow the layout, interaction and content conventions (§7, §11, §12).

Steps 1–3 get you ~90% of the way. Nothing here depends on our backend, our routing, or our data layer.

**Two things you must request from the platform team** (they are binary assets / cannot be inlined):

| Asset                                                              | Why                    | Fallback if unavailable                                              |
| ------------------------------------------------------------------ | ---------------------- | -------------------------------------------------------------------- |
| `logo.png` — the KEYLM wordmark raster used in the platform header | Exact header parity    | The SVG wordmark in §10 is reproduced in full and renders acceptably |
| Inter `.woff2` files, _if_ you cannot fetch them yourself          | Self-hosted typography | Install from npm — see §2, this is the recommended route anyway      |

**Ground rules if you need to deviate:** the token names in §5 are the contract. Add new tokens
rather than hardcoding colours, and keep the names in the same namespaces
(`--bg-*`, `--text-*`, `--border-*`, `--state-*`, `--accent-*`). A future merge or visual audit
compares token usage, not hex values.

---

## 0. TL;DR — the 10 things that make it look like KEYLM

1. **Inter** (variable) everywhere, `font-feature-settings: 'rlig' 1, 'calt' 1`.
2. **Body text is 14px** (`text-sm`), not 16px. Secondary text is `#75787A`.
3. **Light theme only.** Dark mode is switched off product-wide — ship light, keep dark tokens dormant, add no theme toggle.
4. **Hairline borders: `0.5px`** (`border-0.5`), colour `rgba(0,0,0,0.1)` — not 1px greys.
5. **Controls are short:** default button / input / select height is **32px** (`h-8`); large is 40px.
6. **Radius is small and remapped:** default **6px**, cards 7px, dialogs 8px, tables 10px, pills fully round. `rounded-2xl` is **10px here**, not Tailwind's 16px.
7. **Primary actions use the brand gradient** (`#4A6FC4 → #283B67`, top→bottom), never flat black or flat blue.
8. **Accent / focus colour is `#4A6FC4`.** Focus is a **1px ring**, on `focus-visible` only.
9. **Surfaces are alpha, not grey:** `--bg-card: rgba(0,0,0,0.05)` over white. Page background pure white; canvas/list areas `#F6F6F7`.
10. **Status = tinted pill:** 10% tint background + full-strength text + a 4px leading dot.

---

## 1. Stack

The platform runs React 18 + Vite 7 + Tailwind **3** + Radix primitives. You do not have to match the
framework — the tokens and class strings are framework-agnostic — but if you use React, matching the
stack means the inlined code below drops straight in.

```jsonc
{
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "clsx": "^2.1.1",
    "tailwind-merge": "^2.6.1",
    "class-variance-authority": "^0.7.1",
    "lucide-react": "^1.7.0", // the ONLY icon set used in UI chrome
    "sonner": "^1.7.4", // toasts
    "react-hook-form": "^7.56.4",
    "@hookform/resolvers": "^3.9.1",
    "zod": "^3.23.8",
    "@tanstack/react-query": "^5.40.0",
    "@radix-ui/react-slot": "^1.2.4", // + whichever other Radix primitives you use
  },
  "devDependencies": {
    "tailwindcss": "^3", // NOT v4 — the token setup below is v3-shaped
    "tailwindcss-animate": "^1.0.7",
    "tailwind-scrollbar": "^3.1.0",
    "@tailwindcss/line-clamp": "^0.4.4",
    "@tailwindcss/container-queries": "^0.1.1",
    "autoprefixer": "^10.4.21",
    "postcss": "^8.5.6",
  },
}
```

> **Tailwind 3, not 4.** The config in §4 uses the v3 `theme.extend` object and the
> `rgb(var(--x) / <alpha-value>)` convention. Porting to v4's `@theme` block is possible but you
> would be re-deriving the whole token layer; don't do it as part of this handover.

The `cn()` helper every class string below assumes:

```ts
// lib/utils.ts
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```

`twMerge` matters: it is what lets a caller override a variant's built-in classes via `className`.
Plain `clsx` will leave you with two conflicting Tailwind classes and last-one-in-the-stylesheet wins.

---

## 2. Typography setup

The platform self-hosts **Inter**, preferring the variable cut where supported:

```css
:root {
  --font-sans: "Inter";
}
@supports (font-variation-settings: normal) {
  :root {
    --font-sans: "InterVariable";
  }
}
```

**No Google Fonts CDN.** The platform is deployable air-gapped, and CDN Inter renders subtly
differently. Self-host.

### Recommended: install from npm

```bash
npm i @fontsource-variable/inter @fontsource/inter
```

```ts
// main.tsx / entry — import once
import "@fontsource-variable/inter"; // family name: 'Inter Variable'
import "@fontsource/inter/400.css"; // static fallback, family name: 'Inter'
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
```

Then adjust the variable name to match what `@fontsource-variable` registers:

```css
:root {
  --font-sans: "Inter";
}
@supports (font-variation-settings: normal) {
  :root {
    --font-sans: "Inter Variable";
  } /* NOT 'InterVariable' */
}
```

> The platform uses the family name `InterVariable` because it `@font-face`s
> `InterVariable.woff2` from rsms.me by hand. `@fontsource-variable/inter` registers it as
> `Inter Variable` (with a space). Either is fine — just make sure `--font-sans` matches whatever
> your `@font-face` actually declares, or you will silently fall back to system sans and everything
> will look 2% wrong in a way that's hard to spot.

### Alternative: hand-rolled `@font-face`

If you prefer to vendor the files, download the Inter release from <https://rsms.me/inter/> and
declare (this is the platform's own declaration, verbatim):

```css
@font-face {
  font-family: InterVariable;
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url("./assets/inter/InterVariable.woff2") format("woff2");
}
@font-face {
  font-family: InterVariable;
  font-style: italic;
  font-weight: 100 900;
  font-display: swap;
  src: url("./assets/inter/InterVariable-Italic.woff2") format("woff2");
}
/* plus static Inter 100–900 normal + italic faces for the @supports fallback */
```

### Global reset

```css
html,
body,
#root {
  width: 100vw;
  width: 100dvw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  margin: 0;
  padding: 0;
}
```

The app shell **never scrolls**; scrolling happens inside page containers (§7.4). If you skip this, the
header will drift and every `size-full` below stops working.

If you use **Sonner** for toasts, add this too — Sonner injects its stylesheet at runtime, after your
static bundle, so a Tailwind class on the toast loses the cascade:

```css
[data-sonner-toaster] [data-sonner-toast],
[data-sonner-toaster] [data-sonner-toast] [data-title],
[data-sonner-toaster] [data-sonner-toast] [data-description] {
  font-size: 14px;
}
```

---

## 3. `theme.css` — the token layer (verbatim, copy whole)

This is the platform's complete stylesheet entry point. Import it once, before anything else.
It defines every design token, the base element styles, the brand gradient and the scrollbar
utilities.

**Notes before you paste:**

- The `.dark` block is fully defined but **dormant** — see §5.3. Keep it so the two products stay in
  sync if dark mode is ever re-enabled.
- The `--colors-*`, `--background-*`, `--text-title`, `--text-sub-title` etc. tokens are an older
  legacy layer. Stock shadcn primitives still reference some of them, so keep the block; but write
  **new** code against the `--bg-* / --text-* / --border-* / --state-* / --accent-*` set only.
- `--*-inverse` tokens mean "this colour as it appears in the _opposite_ theme" — used for elements
  that sit on an inverted surface. They are not a second theme.

<details>
<summary><b>theme.css</b> — click to expand (~250 lines, paste as-is)</summary>

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer components {
  /* KEYLM brand gradient: periwinkle (top) -> navy (bottom), echoing the
     wordmark. Token-driven so it tracks --accent-primary / --primary. Used on
     the active-nav pill and the default assistant avatar. */
  .brand-gradient {
    background-image: linear-gradient(
      to bottom,
      rgb(var(--accent-primary)),
      hsl(var(--primary))
    );
  }
}

@layer base {
  :root {
    --background: 0 0% 100%;
    --foreground: 222.2 47.4% 11.2%;

    --muted: 210 40% 96.1%;
    --muted-foreground: 215.4 16.3% 46.9%;

    --popover: 0 0% 100%;
    --popover-foreground: 222.2 47.4% 11.2%;

    --border: 214.3 31.8% 91.4%;
    --input: 214.3 31.8% 91.4%;

    --card: 0 0% 100%;
    --card-foreground: 222.2 47.4% 11.2%;

    --primary: 222 44% 28%;
    --primary-foreground: 210 40% 98%;

    --secondary: 210 40% 96.1%;
    --secondary-foreground: 222.2 47.4% 11.2%;

    --accent: 210 40% 96.1%;
    --accent-foreground: 222.2 47.4% 11.2%;

    --destructive: 0 100% 50%;
    --destructive-foreground: 210 40% 98%;

    --ring: 215 20.2% 65.1%;

    --radius: 0.5rem;

    --background-inverse-standard: rgba(230, 227, 246, 0.15);
    --background-inverse-standard-foreground: rgb(92, 81, 81);
    --colors-background-inverse-standard: rgba(29, 26, 44, 0.1);
    --colors-background-inverse-strong: rgba(11, 10, 18, 0.8);
    --colors-background-inverse-weak: rgba(17, 16, 23, 0.1);
    --colors-background-neutral-standard: white;
    --colors-background-neutral-strong: rgba(226, 223, 246, 1);

    --button-blue-text: rgb(22, 119, 255);

    --colors-outline-sentiment-primary: rgba(127, 105, 255, 1);
    --colors-outline-neutral-strong: rgba(112, 107, 107, 0.15);
    --colors-outline-neutral-standard: rgba(53, 51, 65, 0.1);

    --colors-text-core-standard: rgba(127, 105, 255, 1);
    --colors-text-neutral-strong: rgba(17, 16, 23, 1);
    --colors-text-neutral-standard: rgba(152, 148, 176, 1);
    --colors-text-neutral-weak: rgba(170, 160, 197, 1);
    --colors-text-functional-danger: rgba(255, 81, 81, 1);
    --colors-text-inverse-strong: rgba(255, 255, 255, 1);
    --colors-text-persist-light: rgba(255, 255, 255, 1);
    --colors-text-inverse-weak: rgba(184, 181, 203, 1);

    --sidebar-background: 0 0% 98%;
    --sidebar-foreground: 240 5.3% 26.1%;
    --sidebar-primary: 240 5.9% 10%;
    --sidebar-primary-foreground: 0 0% 98%;
    --sidebar-accent: 240 4.8% 95.9%;
    --sidebar-accent-foreground: 240 5.9% 10%;
    --sidebar-border: 220 13% 91%;
    --sidebar-ring: 217.2 91.2% 59.8%;

    --background-inverse-strong: rgba(255, 255, 255, 0.15);

    --background-badge: rgba(22, 22, 24, 0.5);
    --text-badge: rgba(151, 154, 171, 1);

    --text-title: rgba(22, 22, 24, 1);
    --text-sub-title: rgba(151, 154, 171, 1);
    --text-sub-title-invert: rgba(91, 93, 106, 1);

    --background-header-bar: rgba(0, 0, 0, 0.05);
    --text-title-invert: rgba(255, 255, 255, 1);
    --background-card: rgba(22, 22, 24, 0.05);

    --background-note: rgba(22, 22, 24, 0.1);

    --background-highlight: rgba(74, 111, 196, 0.1);

    --input-border: rgba(22, 22, 24, 0.2);

    --metallic: #46464a;

    --bg-title: #f6f6f7;
    /* design colors */

    --bg-base: #ffffff;
    /* card color , dividing line */
    --bg-card: rgba(0, 0, 0, 0.05);
    --bg-component: #ffffff;
    --bg-input: rgba(255, 255, 255, 0);
    --bg-canvas: 246 246 247;
    --bg-list: 246 246 247;
    /* Button ,Body text, Input completed text */

    /* #161618 */
    --text-primary: 22 22 24;
    --text-secondary: 117 120 122;
    --text-disabled: #b2b5b7;
    /* input placeholder color */
    --text-input-tip: #b2b5b7;
    /* Input  default color */
    --border-default: rgba(0, 0, 0, 0.2);
    /* Input accent color */
    --border-accent: #000000;
    --border-button: rgba(0, 0, 0, 0.1);
    /* Regulators, parsing, switches, variables */
    --accent-primary: 74 111 196;
    /* Output Variables Box */
    --bg-accent: rgba(74, 111, 196, 0.06);

    /* --state-success: #3ba05c; */
    --state-success: 59 160 92;
    /* --state-warning: #767573; */
    --state-warning: 250 173 20;
    --state-error: 216 73 75;

    --team-group: #5ab77e;
    --team-member: #5c96c8;
    --team-department: #8866d3;
    --bg-group: rgba(90, 183, 126, 0.1);
    --bg-member: rgba(92, 150, 200, 0.1);
    --bg-department: rgba(136, 102, 211, 0.1);

    /* --*-inverse: colors in dark mode */
    --text-primary-inverse: 246 246 247;
    --text-secondary-inverse: 178 181 183;
  }

  .dark {
    --background: rgba(11, 10, 18, 1);
    --foreground: 213 31% 91%;

    --muted: 223 47% 11%;
    --muted-foreground: 215.4 16.3% 56.9%;

    --accent: 216 34% 17%;
    --accent-foreground: 210 40% 98%;

    --popover: 224 71% 4%;
    --popover-foreground: 215 20.2% 65.1%;

    --border: 216 34% 17%;
    --input: 216 34% 17%;

    --card: 224 71% 4%;
    --card-foreground: 213 31% 91%;

    --primary: 210 40% 98%;
    --primary-foreground: 222.2 47.4% 1.2%;

    --secondary: 222.2 47.4% 11.2%;
    --secondary-foreground: 210 40% 98%;

    --destructive: 0 63% 31%;
    --destructive-foreground: 210 40% 98%;

    --ring: 216 34% 17%;

    --radius: 0.5rem;

    --background-inverse-standard: rgba(230, 227, 246, 0.15);
    --background-inverse-standard-foreground: rgba(255, 255, 255, 1);

    --background-inverse-weak: rgba(184, 181, 203, 0.15);
    --background-inverse-weak-foreground: rgba(255, 255, 255, 1);

    --background-core-standard: rgba(137, 126, 255, 1);
    --background-core-standard-foreground: rgba(255, 255, 255, 1);

    --background-inverse-strong: rgba(255, 255, 255, 0.15);
    --background-inverse-strong-foreground: rgba(255, 255, 255, 1);

    --background-core-weak: rgb(101, 75, 248);
    --background-core-weak-foreground: rgba(255, 255, 255, 1);

    --background-badge: rgba(22, 22, 24, 0.5);
    --text-badge: rgba(151, 154, 171, 1);

    --colors-background-inverse-standard: rgba(230, 227, 246, 0.15);
    --colors-background-inverse-strong: rgba(255, 255, 255, 0.8);
    --colors-background-neutral-standard: rgba(11, 10, 18, 1);
    --colors-background-neutral-strong: rgba(29, 26, 44, 1);
    --colors-background-neutral-weak: rgba(17, 16, 23, 1);

    --colors-outline-sentiment-primary: rgba(146, 118, 255, 1);
    --colors-outline-neutral-strong: rgba(255, 255, 255, 0.15);
    --colors-outline-neutral-standard: rgba(230, 227, 246, 0.1);

    --colors-text-core-standard: rgba(137, 126, 255, 1);
    --colors-text-neutral-strong: rgba(255, 255, 255, 1);
    --colors-text-neutral-standard: rgba(230, 227, 246, 1);
    --colors-text-neutral-weak: rgba(170, 160, 197, 1);
    --colors-text-functional-danger: rgba(255, 81, 81, 1);
    --colors-text-inverse-strong: rgba(17, 16, 23, 1);
    --colors-text-persist-light: rgba(255, 255, 255, 1);
    --colors-text-inverse-weak: rgba(84, 80, 106, 1);

    --sidebar-background: 240 5.9% 10%;
    --sidebar-foreground: 240 4.8% 95.9%;
    --sidebar-primary: 224.3 76.3% 48%;
    --sidebar-primary-foreground: 0 0% 100%;
    --sidebar-accent: 240 3.7% 15.9%;
    --sidebar-accent-foreground: 240 4.8% 95.9%;
    --sidebar-border: 240 3.7% 15.9%;
    --sidebar-ring: 217.2 91.2% 59.8%;

    --text-title: rgba(255, 255, 255, 1);
    --text-sub-title: rgba(91, 93, 106, 1);
    --text-sub-title-invert: rgba(151, 154, 171, 1);
    --background-header-bar: rgba(11, 11, 12, 1);

    --text-title-invert: rgba(22, 22, 24, 1);

    --background-card: rgba(255, 255, 255, 0.05);
    --background-note: rgba(255, 255, 255, 0.05);

    --background-highlight: rgba(74, 111, 196, 0.1);

    --input-border: rgba(255, 255, 255, 0.2);

    --metallic: #fafafa;

    --bg-title: #38383a;
    /* design colors */

    --bg-base: #161618;
    --bg-card: rgba(255, 255, 255, 0.05);
    --bg-component: #202025;
    --bg-input: rgba(255, 255, 255, 0.05);
    --bg-canvas: 0 0 0;
    --bg-list: 56 56 58;

    /* #f6f6f7 */
    --text-primary: 246 246 247;
    --text-secondary: 178 181 183;
    --text-disabled: #75787a;
    --text-input-tip: #75787a;
    --border-default: rgba(255, 255, 255, 0.2);
    --border-accent: #ffffff;
    --border-button: rgba(255, 255, 255, 0.1);

    /* *-inverse: colors in light mode */
    --text-primary-inverse: 22 22 24;
    --text-secondary-inverse: 117 120 122;
  }
}

@layer base {
  * {
    @apply border-border;
  }
  body {
    @apply bg-bg-base text-text-primary;
    font-feature-settings:
      "rlig" 1,
      "calt" 1;
  }

  /* https://tailwindcss.com/docs/preflight */

  h1 {
    @apply text-2xl font-bold;
  }
  h2 {
    @apply text-xl font-semibold;
  }
  h3 {
    @apply text-lg font-medium;
  }

  h4 {
    @apply text-base font-normal;
  }

  img,
  video {
    max-width: none;
  }
}

@layer base {
  * {
    /* Make this default */
    scrollbar-width: thin;
    scrollbar-color: var(--border-default) var(--bg-card);
  }
}

@layer utilities {
  .scrollbar-auto {
    /* hide scrollbar */
    scrollbar-width: thin;
    scrollbar-color: var(--border-default) var(--bg-card);
  }

  .scrollbar-auto::-webkit-scrollbar {
    width: 6px;
    height: 6px;
  }

  .scrollbar-auto::-webkit-scrollbar-track {
    background: transparent;
  }

  .scrollbar-auto::-webkit-scrollbar-thumb {
    background-color: transparent;
    border-radius: 3px;
    transition: background-color 0.2s ease;
  }

  .scrollbar-auto:hover::-webkit-scrollbar-thumb,
  .scrollbar-auto:focus::-webkit-scrollbar-thumb,
  .scrollbar-auto:active::-webkit-scrollbar-thumb {
    background-color: rgba(0, 0, 0, 0.3);
  }

  .dark .scrollbar-auto:hover::-webkit-scrollbar-thumb,
  .dark .scrollbar-auto:focus::-webkit-scrollbar-thumb,
  .dark .scrollbar-auto:active::-webkit-scrollbar-thumb {
    background-color: rgba(255, 255, 255, 0.3);
  }
}
```

</details>

---

## 4. `tailwind.config.js` (verbatim, copy whole)

This maps the CSS variables above onto Tailwind class names, and carries three things you
cannot infer from the tokens alone: the **`0.5px` border width**, the **remapped radius scale**,
and the **extra `3xl`/`4xl` breakpoints** (the platform is used on very wide monitors).

Paste it whole. Every class string quoted later in this document resolves against it. You can
prune the dormant `colors-*` / `background-*` aliases later, once you know which shadcn
primitives you actually kept.

<details>
<summary><b>tailwind.config.js</b> — click to expand (~280 lines, paste as-is)</summary>

```js
const { fontFamily } = require("tailwindcss/defaultTheme");

/** @type {import('tailwindcss').Config} */

module.exports = {
  darkMode: ["selector"],
  content: [
    "./src/pages/**/*.tsx",
    "./src/components/**/*.tsx",
    "./src/layouts/**/*.tsx",
  ],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1536px",
      },
    },
    screens: {
      sm: "640px",
      md: "768px",
      lg: "1024px",
      xl: "1280px",
      "2xl": "1536px",
      "3xl": "1780px",
      "4xl": "1980px",
    },
    extend: {
      borderWidth: {
        0.5: "0.5px",
      },
      colors: {
        border: "var(--border-default)",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "var(--background)",
        foreground: "var(--colors-text-neutral-strong)",
        buttonBlueText: "var(--button-blue-text)",

        "colors-outline-sentiment-primary":
          "var(--colors-outline-sentiment-primary)",
        "colors-outline-neutral-strong": "var(--colors-outline-neutral-strong)",
        "colors-outline-neutral-standard":
          "var(--colors-outline-neutral-standard)",

        "colors-text-core-standard": "var(--colors-text-core-standard)",
        "colors-text-neutral-strong": "var(--colors-text-neutral-strong)",
        "colors-text-neutral-standard": "var(--colors-text-neutral-standard)",
        "colors-text-neutral-weak": "var(--colors-text-neutral-weak)",
        "colors-text-functional-danger": "var(--colors-text-functional-danger)",
        "colors-text-inverse-strong": "var(--colors-text-inverse-strong)",
        "colors-text-persist-light": "var(--colors-text-persist-light)",
        "colors-text-inverse-weak": "var(--colors-text-inverse-weak)",

        "background-badge": "var(--background-badge)",
        "text-badge": "var(--text-badge)",
        "text-title": "var(--text-title)",
        "text-sub-title": "var(--text-sub-title)",
        "text-sub-title-invert": "var(--text-sub-title-invert)",
        "text-title-invert": "var(--text-title-invert)",
        "background-header-bar": "var(--background-header-bar)",
        "background-card": "var(--background-card)",
        "background-note": "var(--background-note)",
        "background-highlight": "var(--background-highlight)",

        "input-border": "var(--input-border)",

        /* design colors */
        "bg-title": "var(--bg-title)",
        "bg-base": "var(--bg-base)",
        "bg-card": "var(--bg-card)",
        "bg-component": "var(--bg-component)",
        "bg-input": "var(--bg-input)",
        "bg-canvas": {
          DEFAULT: "rgb(var(--bg-canvas) / <alpha-value>)",
        },
        "bg-list": {
          DEFAULT: "rgb(var(--bg-list) / <alpha-value>)",
        },
        "text-primary": {
          DEFAULT: "rgb(var(--text-primary) / <alpha-value>)",
        },
        "text-primary-inverse": {
          DEFAULT: "rgb(var(--text-primary-inverse) / <alpha-value>)",
        },
        "text-secondary": {
          DEFAULT: "rgb(var(--text-secondary) / <alpha-value>)",
        },
        "text-secondary-inverse": {
          DEFAULT: "rgb(var(--text-secondary-inverse) / <alpha-value>)",
        },
        "text-disabled": "var(--text-disabled)",
        "text-input-tip": "var(--text-input-tip)",
        "border-default": "var(--border-default)",
        "border-accent": "var(--border-accent)",
        "border-button": "var(--border-button)",
        "accent-primary": {
          DEFAULT: "rgb(var(--accent-primary) / <alpha-value>)",
          5: "rgba(var(--accent-primary) / 0.05)", // 5%
        },
        "bg-accent": "var(--bg-accent)",
        "state-success": {
          DEFAULT: "rgb(var(--state-success) / <alpha-value>)",
          5: "rgba(var(--state-success) / 0.05)", // 5%
        },
        "state-warning": {
          DEFAULT: "rgb(var(--state-warning) / <alpha-value>)",
          5: "rgba(var(--state-warning) / 0.05)", // 5%
        },
        "state-error": {
          DEFAULT: "rgb(var(--state-error) / <alpha-value>)",
          5: "rgba(var(--state-error) / 0.05)", // 5%
        },
        "team-group": "var(--team-group)",
        "team-member": "var(--team-member)",
        "team-department": "var(--team-department)",
        "bg-group": "var(--bg-group)",
        "bg-member": "var(--bg-member)",
        "bg-department": "var(--bg-department)",

        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "var(--background-inverse-strong)",
          foreground: "var(--background-inverse-strong-foreground)",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "var(--background-inverse-standard)",
          foreground: "var(--background-inverse-standard-foreground)",
        },
        backgroundCoreWeak: {
          DEFAULT: "var(--background-core-weak)",
          foreground: "var(--background-core-weak-foreground)",
        },
        "colors-background-inverse-standard": {
          DEFAULT: "var(--colors-background-inverse-standard)",
          foreground: "var(--colors-background-inverse-standard-foreground)",
        },
        "colors-background-inverse-strong": {
          DEFAULT: "var(--colors-background-inverse-strong)",
          foreground: "var(--background-inverse-standard-foreground)",
        },
        "colors-background-neutral-standard": {
          DEFAULT: "var(--colors-background-neutral-standard)",
          foreground: "var(--background-inverse-standard-foreground)",
        },
        "colors-background-neutral-strong": {
          DEFAULT: "var(--colors-background-neutral-strong)",
          foreground: "var(--background-inverse-standard-foreground)",
        },
        "colors-background-neutral-weak": {
          DEFAULT: "var(--colors-background-neutral-weak)",
          foreground: "var(--background-inverse-standard-foreground)",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      backgroundImage: {
        "metallic-gradient":
          "linear-gradient(104deg, rgb(var(--text-primary)) 30%, var(--metallic) 50%, rgb(var(--text-primary)) 70%)",
      },
      borderRadius: {
        px: "1px",

        "4xl": "1rem" /* 16px */,
        "3xl": "0.75rem" /* 12px */,
        "2xl": "0.625rem" /* 10px */,
        xl: "0.5rem" /* 8px */,
        lg: "0.4375rem" /* 7px */,
        DEFAULT: "0.375rem" /* 6px */,
        sm: "0.3125rem" /* 5px */,
        xs: "0.25rem" /* 4px */,
        "2xs": "0.1875rem" /* 3px */,
        "3xs": "0.125" /* 2px */,
      },
      fontFamily: {
        sans: ["var(--font-sans)", ...fontFamily.sans],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "caret-blink": {
          "0%,70%,100%": { opacity: "1" },
          "20%,50%": { opacity: "0" },
        },
        "spin-reverse": {
          from: { transform: "rotate(0deg)" },
          to: { transform: "rotate(-360deg)" },
        },
        "bell-shake": {
          "0%,25%": { transform: "rotate(0)", transformOrigin: "center 25% " },
          "3.125%": { transform: "rotate(-12.5deg)" },
          "9.375%": { transform: "rotate(11deg)" },
          "15.625%": { transform: "rotate(-9.5deg)" },
          "21.875%": { transform: "rotate(7.5deg)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "caret-blink": "caret-blink 1.25s ease-out infinite",
        "spin-reverse": "spin-reverse 1s linear infinite",
        "bell-shake":
          "bell-shake 2s 1s cubic-bezier(0.33, 1, 0.68, 1) infinite",
      },
    },
  },
  plugins: [
    require("tailwindcss-animate"),
    require("@tailwindcss/line-clamp"),
    require("tailwind-scrollbar"),
    require("@tailwindcss/container-queries"),
  ],
};
```

</details>

> **Adjust `content` before you build.** The pasted config scans
> `./src/pages/**/*.tsx`, `./src/components/**/*.tsx` and `./src/layouts/**/*.tsx` — that is the
> platform's folder layout, not yours. If your files live elsewhere, Tailwind purges every class and
> you get an unstyled app with no error. Point `content` at your own source globs (and include any
> file where you write class strings, e.g. a `lib/` or `features/` folder).

And the PostCSS config:

```js
// postcss.config.cjs
// postcss.config.js
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
```

---

## 5. Token reference

You have the raw block in §3. This is the part you actually reason about day to day.

### 5.1 Three encodings — and why it matters

| Encoding                     | Example                         | Consume as                      | Alpha modifier?           |
| ---------------------------- | ------------------------------- | ------------------------------- | ------------------------- |
| Space-separated RGB channels | `--accent-primary: 74 111 196;` | `rgb(var(--x) / <alpha-value>)` | ✅ `bg-accent-primary/90` |
| Full colour literal          | `--bg-card: rgba(0,0,0,0.05);`  | `var(--x)`                      | ❌                        |
| HSL channels (shadcn legacy) | `--primary: 222 44% 28%;`       | `hsl(var(--x))`                 | ❌ as written             |

Do not "tidy" these into one form — the Tailwind config in §4 depends on each one's shape, and
changing an encoding silently breaks every alpha modifier built on it.

### 5.2 The canonical light palette

| Token                                 | Value                   | Hex         | Meaning                                                                     |
| ------------------------------------- | ----------------------- | ----------- | --------------------------------------------------------------------------- |
| `--bg-base`                           | `#ffffff`               | `#FFFFFF`   | Page / dialog background                                                    |
| `--bg-canvas`, `--bg-list`            | `246 246 247`           | `#F6F6F7`   | Canvas + long-list backdrop                                                 |
| `--bg-card`                           | `rgba(0,0,0,0.05)`      | —           | Card fill, table container, skeleton, hover surface                         |
| `--bg-component`                      | `#ffffff`               | `#FFFFFF`   | Raised component (login card, popovers)                                     |
| `--bg-input`                          | `rgba(255,255,255,0)`   | transparent | Input fill (light); 5% white in dark                                        |
| `--bg-title`                          | `#f6f6f7`               | `#F6F6F7`   | Sticky table header                                                         |
| `--bg-accent`                         | `rgba(74,111,196,0.06)` | —           | Accent-tinted panel                                                         |
| `--text-primary`                      | `22 22 24`              | `#161618`   | Body, headings, table cells                                                 |
| `--text-secondary`                    | `117 120 122`           | `#75787A`   | Labels, captions, muted rows, ghost buttons                                 |
| `--text-disabled`, `--text-input-tip` | `#b2b5b7`               | `#B2B5B7`   | Disabled text, placeholder                                                  |
| `--border-default`                    | `rgba(0,0,0,0.2)`       | —           | Emphasised border, scrollbar thumb                                          |
| `--border-button`                     | `rgba(0,0,0,0.1)`       | —           | **Default hairline** on buttons/inputs/cards/dividers; also the hover fill  |
| `--border-accent`                     | `#000000`               | `#000000`   | Focus-accented input border                                                 |
| `--accent-primary`                    | `74 111 196`            | `#4A6FC4`   | Brand accent: focus ring, active state, "running" status, sliders, switches |
| `--primary`                           | `222 44% 28%`           | `#283B67`   | Brand navy — bottom stop of the gradient                                    |
| `--state-success`                     | `59 160 92`             | `#3BA05C`   | Done / success                                                              |
| `--state-warning`                     | `250 173 20`            | `#FAAD14`   | Pending / not started                                                       |
| `--state-error`                       | `216 73 75`             | `#D8494B`   | Failure, destructive, required asterisk, form errors                        |
| `--team-group`                        | `#5ab77e`               | `#5AB77E`   | Org-chart: group                                                            |
| `--team-member`                       | `#5c96c8`               | `#5C96C8`   | Org-chart: member                                                           |
| `--team-department`                   | `#8866d3`               | `#8866D3`   | Org-chart: department                                                       |

`--border-button` doing double duty as _both_ the default border colour _and_ the hover fill is
deliberate and is a large part of why the UI feels quiet. Don't introduce a separate hover grey.

### 5.3 Dark mode is off

The `.dark` block in §3 is complete (`--bg-base: #161618`, `--text-primary: #F6F6F7`, borders flip to
`rgba(255,255,255,0.1/0.2)`, …) — but dark mode is **disabled product-wide**. In the platform, the
theme provider hard-pins light and ignores any previously persisted preference, and the theme-toggle
component deliberately renders nothing.

**For your add-on:** ship light only. Keep the `.dark` block in the stylesheet. **Add no theme
toggle** — it would be the only one in the product, and a user who found it would end up with a dark
add-on next to a light platform.

---

## 6. Typography scale

| Element                  | Class                                     | Size / weight     |
| ------------------------ | ----------------------------------------- | ----------------- |
| `h1`                     | `text-2xl font-bold`                      | 24px / 700        |
| `h2`                     | `text-xl font-semibold`                   | 20px / 600        |
| `h3`                     | `text-lg font-medium`                     | 18px / 500        |
| `h4`                     | `text-base font-normal`                   | 16px / 400        |
| **Body / default**       | `text-sm`                                 | **14px / 400**    |
| Card title               | `text-2xl leading-normal font-medium`     | 24px / 500        |
| Dialog title             | `text-lg font-semibold tracking-tight`    | 18px / 600        |
| Form label               | `text-sm font-normal text-text-secondary` | 14px / 400, muted |
| Caption / badge / helper | `text-xs`                                 | 12px              |
| Nav item                 | `text-base`                               | 16px              |

**Rules**

- Body copy is `text-sm`. Reserve `text-base` for nav and `h4`.
- Secondary / label text is `text-text-secondary`, never a hand-picked grey.
- `h1`–`h4` are styled by the base layer in §3 — a plain `<h1>` already looks right. Don't restate the classes.
- Hierarchy comes from **colour and size**, rarely from weight. Table headers, for instance, are `font-normal`.

---

## 7. Layout & app shell

### 7.1 Root frame

```tsx
<div className="size-full grid grid-rows-[auto_1fr] grid-cols-1 grid-flow-col">
  <Header className="px-5 py-4" />
  <main className="size-full overflow-hidden">{children}</main>
</div>
```

Header is `auto`, content takes the rest, and `overflow-hidden` on `<main>` forces each page to own
its scroll region.

### 7.2 Header

`grid grid-cols-[1fr_auto_1fr] items-center gap-8` — three tracks, so the centre group is centred on
the **viewport**, not on the leftover space.

- **Left:** `inline-flex items-center gap-2` — logo `<img className="h-10 w-auto" />` linking to root, then a version tag in `text-xs text-text-secondary`.
- **Centre:** the nav pill group (§7.3).
- **Right:** `flex items-center justify-end gap-4` — language dropdown (ghost button: `Languages` icon at `size-[1.15em] opacity-70`, label, `ChevronDown` at `size-[1em]`), then context switchers, then a notification bell (conditional), then the user avatar (`size-8`, `ms-3`).

**Guidance for the add-on:** reuse this exact geometry so the two products read as one. Replace the
centre nav with the add-on's own sections, or — if the add-on is a single screen reached _from_ the
platform — put a "← Back to KEYLM" link there instead. Keep logo-left / utilities-right.

### 7.3 Nav pill group

```tsx
<nav>
  <ul className="relative flex items-center p-1 bg-bg-card rounded-full border border-border-button">
    {items.map(({ path, name, icon: Icon }) => (
      <li
        key={path}
        className="relative shrink-0"
        style={{ anchorName: `--nav${slug(path)}` }}
      >
        <a
          href={path}
          aria-current={isActive ? "page" : undefined}
          className={cn(
            "h-10 px-6 text-base inline-flex items-center justify-center whitespace-nowrap",
            "hover:text-current focus-visible:text-current rounded-full transition-all",
            isActive && "!text-bg-base",
          )}
        >
          {Icon && <Icon className="size-6 stroke-[1.5]" />}
          <span className={cn(Icon && "sr-only")}>{name}</span>
        </a>
      </li>
    ))}

    {/* sliding active indicator */}
    <li
      role="presentation"
      className={cn(
        "absolute -z-[1] brand-gradient border-b-2 border-b-accent-primary rounded-full",
        "opacity-0 transition-all",
        hasAnyActive && "opacity-100",
      )}
      style={{
        top: "anchor(top)",
        left: "anchor(left)",
        width: "anchor-size(width)",
        height: "anchor-size(height)",
        positionAnchor: `--nav${slug(activePath)}`,
      }}
    />
  </ul>
</nav>
```

The indicator slides via **CSS anchor positioning**, which Firefox and older Safari do not support.
The platform feature-tests and renders a simpler branch that just paints the gradient onto the active
link (`isActive && '!text-bg-base brand-gradient border-b-2 border-b-accent-primary'`). The test:

```ts
export const supportsCssAnchor =
  CSS.supports("position-anchor", "--anchor-name") &&
  CSS.supports("anchor-name", "--anchor-name") &&
  CSS.supports("top", "anchor(--anchor-name bottom)") &&
  CSS.supports("width", "anchor-size(--anchor-name width)");
```

Branch on this **at module scope**, not inside the component — it is a static capability, and
re-evaluating it per render costs you a remount.

If the add-on has fewer than three sections, skip the sliding indicator entirely and use the static
branch. It is visually identical at rest.

### 7.4 Page container

```tsx
// size-full, 20px horizontal, 12px vertical, owns its scrollbar
<div className="size-full px-5 py-3 overflow-auto" />
```

### 7.5 The standard list page

Every list screen in the platform follows one shape. Mirror it for any add-on list — a
transcription-jobs list, for instance:

```tsx
<article className="size-full flex flex-col" data-testid="jobs-list">
  <header className="px-5 pt-8 mb-4">
    {/* title + search + sort + filters on one row; primary action right-aligned */}
    <ListFilterBar title="Transcription jobs" …>
      <Button><Plus /> New job</Button>
    </ListFilterBar>
  </header>

  <CardContainer className="flex-1 overflow-auto px-5">…</CardContainer>
  {/* or <Table /> for row-shaped data — jobs are usually row-shaped */}

  <footer className="px-5 py-4"><Pagination … /></footer>
</article>
```

- Header padding is `px-5 pt-8 mb-4` — more top space than the page container's default.
- Card grid: `grid gap-6 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 auto-rows-auto content-start`.
- **First load renders a skeleton, not an empty state or a spinner.** The platform gates on
  `if (loading && !data?.length && !searchString) return <ListPageSkeleton />`, so an empty-state
  illustration never flashes before data arrives. Genuine emptiness renders `<Empty />` (§8.11).

---

## 8. Components

Each subsection gives the **class contract** — the exact strings to paste into the corresponding
shadcn/ui primitive after you scaffold it. Where a component is not stock shadcn, or where the
behaviour matters as much as the classes, the implementation is inlined in full.

> **A convention worth adopting:** in the platform, the generated `components/ui/` folder is a
> **locked shared library** — you compose and wrap its components via `className`/props, you don't
> edit them ad hoc once they're set up. It keeps both codebases portable to each other. Set your
> class strings once, then wrap.

### 8.1 Button — full source

The highest-value component to match exactly: 14 variants × 10 sizes, and its `loading`/`block`/`dot`
props are used everywhere. Reproduced in full.

**Two edits you may need:** it imports `Link` from `react-router` for the `asLink` prop (drop it if
you route differently), and `Slot` from `@radix-ui/react-slot` for `asChild`.

```tsx
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";
import { LucideLoader2, Plus } from "lucide-react";
import { Link, LinkProps } from "react-router";

const buttonVariants = cva(
  cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm transition-colors outline-0",
    "disabled:pointer-events-none disabled:opacity-50 rounded border-0.5 border-transparent",
    '[&_svg]:pointer-events-none [&_svg:not([class*="size-"])]:size-4 shrink-0 [&_svg]:shrink-0',
  ),
  {
    variants: {
      variant: {
        // Solid variant series:
        // Button has its own background color, may have borders
        // Default / primary action buttons use the KEYLM brand gradient
        // (navy→periwinkle wordmark, same class the active nav pill uses, so it
        // is theme-safe in light & dark) instead of near-black — brand-consistent
        // across the whole app. `primary` is kept as an explicit alias.
        default:
          "brand-gradient !text-bg-base shadow-xs transition-opacity hover:opacity-90 focus-visible:opacity-90",

        primary:
          "brand-gradient !text-bg-base shadow-xs transition-opacity hover:opacity-90 focus-visible:opacity-90",

        secondary: `
          bg-bg-card
          hover:text-text-primary hover:bg-border-button
          focus-visible:text-text-primary focus-visible:bg-border-button
        `,

        highlighted: `
          brand-gradient !text-bg-base border-b-4 border-b-accent-primary
          transition-opacity hover:opacity-90 focus-visible:opacity-90
        `,

        accent: `
          bg-accent-primary text-white
          hover:bg-accent-primary/90 focus-visible:bg-accent-primary/90
        `,

        destructive: `
          bg-state-error text-white shadow-xs
          hover:bg-state-error/90 focus-visible:ring-state-error/20 dark:focus-visible:ring-state-error/40
        `,

        // Outline variant series
        // Button has transparent or greyish background, may have borders
        outline: `
          text-text-secondary bg-bg-input border-0.5 border-border-button
          hover:text-text-primary hover:bg-border-button hover:border-border-default
          focus-visible:text-text-primary focus-visible:bg-border-button focus-visible:border-border-button
        `, // light: bg=transparent, dark: bg-input

        dashed: `
          text-text-secondary border-border-button border-dashed
          hover:text-text-primary hover:bg-border-button hover:border-border-default
          focus-visible:text-text-primary focus-visible:bg-border-button focus-visible:border-border-button
        `,

        icon: "bg-transparent text-foreground hover:bg-transparent/80",

        transparent: `
          text-text-secondary bg-transparent border-0.5 border-border-button
          hover:text-text-primary hover:bg-border-button
          focus-visible:text-text-primary focus-visible:bg-border-button focus-visible:border-border-button
        `,

        danger: `
          bg-transparent border border-state-error text-state-error
          hover:bg-state-error/10 focus-visible:bg-state-error/10
        `,

        "danger-hover": `
          bg-bg-input border-border-button
          hover:bg-state-error/10 focus-visible:bg-state-error/10
          hover:text-state-error focus-visible:text-state-error
          hover:border-state-error focus-visible:border-state-error
        `,

        // Ghost variant series
        // Button has transparent background, without borders
        ghost: `
          text-text-secondary
          hover:bg-border-button focus-visible:bg-border-button
          hover:text-text-primary focus-visible:text-text-primary
        `,

        delete: `
          text-text-secondary
          hover:bg-state-error-5 hover:text-state-error
          focus-visible:text-state-error focus-visible:bg-state-error-5
        `,

        link: "text-primary underline-offset-4 hover:underline",

        // Static
        // Button has no interaction transitions
        static:
          "text-text-secondary hover:text-text-primary focus-visible:text-text-primary",
      },
      size: {
        auto: "",

        xl: "h-12 rounded-xl px-5 gap-3",
        lg: "h-10 rounded-lg px-4",
        default: "h-8 rounded px-3",
        sm: "h-7 rounded-sm px-2 gap-1",
        xs: "h-6 rounded-xs px-1 gap-0.5",

        "icon-xl": "size-12 rounded-xl",
        "icon-lg": "size-10 rounded-lg",
        icon: "size-8 rounded",
        "icon-sm": "size-7 rounded-sm",
        "icon-xs": "size-6 rounded-xs",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;

export type ButtonProps<IsAnchor extends boolean = false> = {
  asChild?: boolean;
  asLink?: boolean;
  loading?: boolean;
  block?: boolean;
  disabled?: boolean;
  dot?: boolean;
} & ButtonVariants &
  (IsAnchor extends true
    ? LinkProps
    : React.ButtonHTMLAttributes<HTMLButtonElement>);

const Button = React.forwardRef(
  <IsAnchor extends boolean = false>(
    {
      children,
      className,
      variant,
      size,
      dot = false,
      asChild = false,
      asLink = false,
      loading = false,
      disabled = false,
      block = false,
      ...props
    }: ButtonProps<IsAnchor>,
    ref: React.ForwardedRef<
      IsAnchor extends true ? HTMLAnchorElement : HTMLButtonElement
    >,
  ) => {
    const Comp = asChild ? Slot : asLink ? Link : "button";

    return (
      <Comp
        className={cn(
          buttonVariants({ variant, size, className }),
          { "w-full": block },
          { relative: dot },
        )}
        // @ts-ignore
        ref={ref as React.RefObject<HTMLButtonElement | HTMLAnchorElement>}
        disabled={loading || disabled}
        {...props}
      >
        <>
          {dot && (
            <span className="absolute size-[6px] rounded-full -right-[3px] -top-[3px] bg-state-error animate" />
          )}
          {loading && <LucideLoader2 className="animate-spin" />}
          {children}
        </>
      </Comp>
    );
  },
);

Button.displayName = "Button";

export const ButtonLoading = Button;

ButtonLoading.displayName = "ButtonLoading";

export { Button, buttonVariants };

export const BlockButton = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function BlockButton({ children, className, ...props }, ref) {
    return (
      <Button
        variant={"outline"}
        ref={ref}
        className={cn("w-full border-dashed border-input-border", className)}
        {...props}
      >
        <Plus /> {children}
      </Button>
    );
  },
);
```

**Variant vocabulary** — pick by intent, not by colour:

| Variant               | Use                                                        |
| --------------------- | ---------------------------------------------------------- |
| `default` / `primary` | The one main action on a screen (brand gradient)           |
| `highlighted`         | Primary + extra emphasis (gradient + 4px accent underline) |
| `accent`              | Secondary emphasis in flat accent colour                   |
| `secondary`           | Neutral filled                                             |
| `outline`             | The default non-primary action                             |
| `dashed`              | "Add another" affordance                                   |
| `transparent`         | Toolbar action on a busy surface                           |
| `ghost`               | Icon / inline action, no chrome                            |
| `static`              | Looks like text, colour-change only                        |
| `link`                | Inline navigation                                          |
| `destructive`         | Confirmed destructive primary (solid red)                  |
| `danger`              | Destructive outline                                        |
| `danger-hover`        | Neutral until hovered, then red                            |
| `delete`              | Ghost that turns red                                       |
| `icon`                | Bare icon, no surface                                      |

**Size scale** (height / radius / padding):

| Size      | Class                         |     | Icon-only | Class                |
| --------- | ----------------------------- | --- | --------- | -------------------- |
| `xl`      | `h-12 rounded-xl px-5 gap-3`  |     | `icon-xl` | `size-12 rounded-xl` |
| `lg`      | `h-10 rounded-lg px-4`        |     | `icon-lg` | `size-10 rounded-lg` |
| `default` | `h-8 rounded px-3`            |     | `icon`    | `size-8 rounded`     |
| `sm`      | `h-7 rounded-sm px-2 gap-1`   |     | `icon-sm` | `size-7 rounded-sm`  |
| `xs`      | `h-6 rounded-xs px-1 gap-0.5` |     | `icon-xs` | `size-6 rounded-xs`  |

**Rules**

- Exactly **one** `default`/`primary` button per view. Everything else is `outline` or `ghost`.
- `loading` both shows the spinner **and** disables — never leave a submit clickable during a request.
- `BlockButton` (bottom of the source) is the canonical "add an item" row: full-width dashed outline with a leading `Plus`.
- The base string auto-sizes any unclassed child SVG to `size-4`. Don't set icon sizes on button children unless you want to override it.

### 8.2 Input

```
flex h-8 w-full rounded-md border-0.5 border-border-button bg-bg-input px-3 py-2
outline-none text-sm text-text-primary placeholder:text-text-disabled
file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground
focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary
disabled:cursor-not-allowed disabled:opacity-50 transition-colors
```

For `type="number"`, also append — the platform suppresses native spinners everywhere:

```
[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none
```

The platform's Input adds, in one component: measured `prefix`/`suffix` slots (the wrapper measures
each slot with a ref and sets `paddingInlineStart/End` so text never runs under them), a built-in
password reveal eye (`Eye`/`EyeOff` at `size-[1em]`, absolutely positioned `end-1`), and number
coercion on change. Derivatives worth having: `SearchInput` (leading `Search` icon at
`ms-2 me-1 size-[1em]` + "Search" placeholder), `BlurInput` (commits on blur, for canvas-style
editors), `NumberInput`.

### 8.3 Textarea

```
flex min-h-[80px] w-full bg-bg-input rounded-md border border-border-button px-3 py-2
text-base ring-offset-background placeholder:text-text-disabled
focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary focus-visible:ring-offset-2
disabled:cursor-not-allowed disabled:opacity-50 md:text-sm
```

Note it is `text-base` on mobile, `md:text-sm` on desktop — that's an iOS zoom-prevention trick
(inputs under 16px trigger auto-zoom on focus). Keep it.

The platform version supports `autoSize: { minRows, maxRows }` via `scrollHeight` measurement inside
a `requestAnimationFrame`, with a `ResizeObserver` that records a user's manual drag-resize so
auto-sizing never fights it.

### 8.4 Select

Trigger matches Input's geometry exactly, but reads **quieter** until touched:

```
flex h-8 w-full items-center bg-bg-input justify-between rounded-md border-0.5 border-border-button
px-3 py-2 text-sm outline-none transition-colors text-text-secondary placeholder:text-muted-foreground
hover:text-text-primary hover:bg-border-button
focus-visible:text-text-primary focus-visible:bg-border-button
disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1
```

Chevron is `h-4 w-4 opacity-50`; when a clearable select has a value, swap it for an `X` with
`cursor-pointer` and stop pointer-down propagation so the click clears instead of opening the menu.

> **Two bugs we paid for — don't repeat them.**
>
> 1. If the trigger's wrapper component is constructed **inside** the render body (e.g. an arrow
>    function used as a fallback `FormControlComponent`), it is a new component type every render and
>    React unmounts/remounts the whole trigger. Symptoms: the dropdown doesn't respond to clicks,
>    focus is lost, and E2E fails with "element is not attached to the DOM". Hoist any such wrapper
>    to module scope.
> 2. If the wrapper destructures props without a **rest spread**, the `id` / `aria-describedby` /
>    `aria-invalid` that the form control clones in are silently dropped — clicking the label no
>    longer focuses the select, the error message isn't associated, and `aria-invalid` never appears.
>    Always forward rest props to the real trigger button.

### 8.5 Card

```tsx
Card; // rounded-lg border-0.5 border-border-button shadow-sm bg-bg-input transition-shadow
CardHeader; // flex flex-col space-y-1.5 p-6
CardTitle; // text-2xl leading-normal font-medium
CardDescription; // text-sm text-text-secondary
CardContent; // p-6 pt-0 transition-shadow
CardFooter; // flex items-center p-6 pt-0
```

Every part takes an `as` prop to change the element — list cards render as `<article>`. Worth
replicating; it's two lines and it keeps list markup semantic.

### 8.6 Dialog

```
Overlay : fixed inset-0 z-50 bg-black/50 backdrop-blur-md
          data-[state=open]:animate-in data-[state=closed]:animate-out
          data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0

Content : fixed left-[50%] top-[50%] translate-x-[-50%] translate-y-[-50%] z-50
          grid w-full max-w-xl rounded-lg outline-none
          max-h-[90vh] overflow-y-auto scrollbar-auto gap-4
          border-0.5 border-border-button bg-bg-base p-6 shadow-lg duration-200
          data-[state=open]:animate-in data-[state=closed]:animate-out
          data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
          data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95
          data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]
          data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]

Header  : -mx-6 -mt-6 p-6 border-b-0.5 border-border-button
          flex flex-col space-y-1.5 text-center sm:text-left
Footer  : -mx-6 -mb-6 p-6 flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-4
Title   : text-lg font-semibold leading-none tracking-tight
Desc    : text-sm text-text-primary
Close   : absolute right-4 top-4 p-2 rounded-sm opacity-70 outline-none text-text-secondary
          transition-colors hover:bg-border-button hover:text-text-primary
          focus-visible:bg-border-button focus-visible:text-text-primary
```

Three things that look like decoration but aren't:

- **The negative-margin header/footer** (`-mx-6 -mt-6 p-6`) runs the divider edge-to-edge inside the
  24px-padded box. Without it the rule stops short and looks broken.
- **`max-h-[90vh] overflow-y-auto`** is a bug fix: tall edit dialogs used to overflow the viewport
  top and bottom with no scrollbar and no way to reach the submit button.
- **`flex-col-reverse sm:flex-row sm:justify-end`** puts the primary action **last (rightmost)** on
  desktop and **first (topmost)** on mobile. That inversion is intentional.

### 8.7 Table

```
container : relative w-full overflow-auto rounded-2xl bg-bg-card scrollbar-auto
thead     : sticky top-0 z-10 bg-bg-title, [&_tr]:border-b-0.5
th        : h-14 px-4 text-left align-middle font-normal text-text-secondary
            first-of-type:pl-6 last-of-type:pr-6 [&:has([role=checkbox])]:pr-0
tr        : border-b-0.5 border-border-button transition-colors
            hover:bg-bg-card data-[state=selected]:bg-bg-card
td        : px-4 py-3 align-middle text-text-primary font-normal
            first-of-type:pl-6 last-of-type:pr-6 [&:has([role=checkbox])]:pr-0
tbody     : [&_tr:last-child]:border-0
caption   : mt-4 text-sm text-muted-foreground
```

Header row 56px, body rows ~44px. First and last columns get 24px outer padding so content doesn't
touch the rounded container edge. **Headers are not bold** — hierarchy is colour, not weight.

### 8.8 Badge & status pill

`Badge` base: `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors outline-none focus:outline-none`

| Variant       | Classes                                                                  |
| ------------- | ------------------------------------------------------------------------ |
| `default`     | `border-transparent bg-bg-primary text-text-primary hover:bg-primary/80` |
| `secondary`   | `border-transparent bg-bg-card text-text-secondary rounded-md`           |
| `success`     | `border-transparent bg-state-success/5 text-state-success rounded-md`    |
| `destructive` | `border-transparent bg-state-error/5 text-state-error rounded-md`        |
| `outline`     | `text-foreground`                                                        |

The **status pill** is a separate, more prominent pattern — this is the one you want for
transcription job state:

```tsx
const STATUS = {
  done: {
    tint: "bg-[rgba(59,160,92,0.1)]  text-state-success",
    dot: "bg-[rgba(59,160,92,1)]",
  },
  running: {
    tint: "bg-[rgba(74,111,196,0.1)] text-accent-primary",
    dot: "bg-[rgba(74,111,196,1)]",
  },
  pending: {
    tint: "bg-[rgba(250,173,20,0.1)] text-state-warning",
    dot: "bg-[rgba(250,173,20,1)]",
  },
  failed: {
    tint: "bg-[rgba(216,73,75,0.1)]  text-state-error",
    dot: "bg-[rgba(216,73,75,1)]",
  },
  unknown: {
    tint: "bg-gray-500/10 text-text-secondary",
    dot: "bg-[rgba(117,120,122,1)]",
  },
};

export function StatusPill({
  status,
  label,
}: {
  status: keyof typeof STATUS;
  label: string;
}) {
  const s = STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-1 rounded-full text-xs font-medium",
        s.tint,
      )}
    >
      <div className={cn("w-1 h-1 mr-1 rounded-full", s.dot)} />
      {label}
    </span>
  );
}
```

The literal `bg-[rgba(...)]` values are the one sanctioned exception to "no colour outside tokens" —
Tailwind can't express "this token at 10%" for the non-channel tokens, and the platform does exactly
this. A fixed width (`w-[75px]`) is applied where pills sit in a table column, to stop the column
jittering as statuses change.

### 8.9 Tabs

```
List    : inline-flex h-10 items-center justify-center rounded-md p-1 bg-bg-card
Trigger : inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5
          text-sm font-medium ring-offset-background transition-all
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2
          disabled:pointer-events-none disabled:opacity-50
          data-[state=active]:bg-bg-base data-[state=active]:text-text-primary data-[state=active]:shadow-sm
Content : mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2
```

This is a **lifted-chip** segmented control (active tab rises to white on the grey track), not the
usual underline tab. The platform also has an underline variant for places where a segmented control
would be too heavy — use the chip by default.

### 8.10 Forms

react-hook-form + zod (`zodResolver`) throughout.

```tsx
<FormItem>                              // space-y-2
  <FormLabel required>Email</FormLabel> // required → before:content-["*"] before:text-state-error
  <FormControl><Input … /></FormControl>// injects id / aria-describedby / aria-invalid
  <FormDescription />                   // text-sm text-muted-foreground
  <FormMessage />                       // text-sm font-medium text-state-error
</FormItem>
```

- `Label` base: `text-sm font-normal leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-text-secondary`. Labels are **muted and light**; the value is what's dark.
- The required marker is a **leading red asterisk pseudo-element**, not a trailing one.
- `FormLabel` also accepts a `tooltip` node for inline help.
- Vertical rhythm: `gap-8` between fields in a dialog or panel, `space-y-2` within one field.

### 8.11 Loading, empty, feedback

| Need                  | Pattern                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| First paint of a list | Skeleton shaped like the real layout — header row + card grid                                                               |
| Placeholder block     | `animate-pulse rounded-md bg-bg-card`                                                                                       |
| Blocking a region     | Overlay `absolute inset-0 z-10 flex items-center justify-center bg-text-primary/30` + a ring spinner                        |
| In-button work        | `<Button loading>`                                                                                                          |
| Nothing here yet      | Centred icon + `text-text-secondary text-sm` message                                                                        |
| Nothing here + CTA    | Dashed card: `flex flex-col gap-3 items-start justify-start border border-dashed border-border-button rounded-md p-5 w-fit` |
| Transient feedback    | Toast, 2500ms                                                                                                               |

Reference implementations:

```tsx
// Skeleton
<div className="animate-pulse rounded-md bg-bg-card" />

// Spinner (ring, not a lucide icon — matches the platform's Spin)
<div className="rounded-full border-muted-foreground border-2 border-t-transparent animate-spin w-6 h-6" />
// sizes: small w-4 h-4 · default w-6 h-6 · large w-8 h-8

// List-page skeleton — mirrors §7.5 exactly
<article className="size-full flex flex-col">
  <header className="px-5 pt-8 mb-4">
    <div className="flex items-center justify-between">
      <Skeleton className="h-8 w-40" />
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-9 w-32" />
      </div>
    </div>
  </header>
  <CardContainer className="flex-1 overflow-hidden px-5">
    {/* each card: avatar + 3 text lines, mirroring the real card */}
    <Card as="article" className="px-2.5 py-4 flex gap-2 items-start h-full w-full">
      <Skeleton className="w-[32px] h-[32px] rounded-full shrink-0" />
      <div className="flex-1 w-0 space-y-3">
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-3 w-4/5" />
        <Skeleton className="h-3 w-2/5" />
      </div>
    </Card>
  </CardContainer>
</article>
```

Toasts: mount one `<Toaster position="top-right" expand richColors closeButton />` at the root, and
wrap it in a tiny `message.success/error/warning/info` helper with `{ duration: 2500 }` so call sites
never pass options. Pick **one** position and keep it — the platform currently has a root-level
`top-right` and a helper-level `top-center`, which is an inconsistency, not a pattern to copy.

### 8.12 Scrollbars

Global (in §3's base layer): `scrollbar-width: thin; scrollbar-color: var(--border-default) var(--bg-card);`

Inside panes, use the `.scrollbar-auto` utility (defined in §3): a 6px track whose thumb is
**invisible until hover** (`transparent` → `rgba(0,0,0,0.3)` on hover/focus/active). Apply it to
every internal scroll region — dialogs, tables, lists. The naked 10px document scrollbar is only for
the page itself.

---

## 9. Iconography

- **`lucide-react` only** for UI chrome. Nothing else — no Ant Design icons, no Font Awesome, no mixed sets.
- Buttons auto-size any unclassed child SVG to `size-4` (16px). That's the default.
- Nav icons: `size-6 stroke-[1.5]`.
- Icons sitting inline with text: `size-[1em]` so they track font size instead of fighting it.
- Established vocabulary — reuse it rather than picking synonyms:

| Meaning              | Icon                             |
| -------------------- | -------------------------------- |
| Create / add         | `Plus`                           |
| Filter               | `Funnel`                         |
| Search               | `Search`                         |
| Close / clear        | `X`                              |
| Disclosure           | `ChevronDown`                    |
| Reveal / hide secret | `Eye` / `EyeOff`                 |
| In-flight            | `LucideLoader2` (`animate-spin`) |
| Language             | `Languages`                      |

Decorative or brand illustrations in the platform come from an SVG sprite; your add-on should just
use Lucide plus its own SVGs.

---

## 10. Brand

### The UI gradient

This is the one you use _in the interface_. It is deliberately token-driven so it tracks the accent
and primary tokens and stays theme-safe:

```css
@layer components {
  .brand-gradient {
    background-image: linear-gradient(
      to bottom,
      rgb(var(--accent-primary)),
      /* #4A6FC4 top */ hsl(var(--primary)) /* #283B67 bottom */
    );
  }
}
```

It appears in **exactly three places**: primary buttons, the active nav pill, and the default
assistant avatar. Keep that list short in the add-on too — the gradient stops meaning "this is the
main thing" if it's everywhere.

Text on the gradient is `!text-bg-base` (white in light theme), and gradient surfaces hover by
**opacity** (`hover:opacity-90`), never by changing colour.

### The wordmark

A **different** gradient — diagonal teal→indigo, used only in the logo. The platform header uses a
raster `logo.png`; request it from the platform team for exact parity. The vector source is
reproduced here in full and is a fine substitute:

```svg
<svg width="140" height="40" viewBox="0 0 140 40" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="KEYLM">
  <defs>
    <linearGradient id="keylmGrad" x1="0" y1="0" x2="140" y2="40" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#40EBE3"/>
      <stop offset="100%" stop-color="#4A51FF"/>
    </linearGradient>
  </defs>
  <text
    x="0"
    y="31"
    font-family="'Inter', 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif"
    font-weight="800"
    font-size="30"
    letter-spacing="-0.5"
    fill="url(#keylmGrad)"
  >KEYLM</text>
</svg>
```

Rendered at `h-10 w-auto` in the header. Note it uses live text, so **Inter must be loaded** (§2) or
the wordmark falls back to a system face and the letterforms change.

If the add-on needs its own mark, set it beside the KEYLM wordmark rather than replacing it, and do
not re-colour the KEYLM gradient.

---

## 11. Interaction conventions

- **`focus-visible`, never `focus`.** Mouse users see no ring; keyboard users always do. Inputs use
  `focus-visible:ring-1 focus-visible:ring-accent-primary`; buttons express focus by applying their
  hover treatment to `focus-visible:` as well.
- **`transition-colors` is the default transition.** Gradient surfaces use `transition-opacity`;
  things that move (nav indicator, segmented control) use `transition-all`.
- **Disabled = `opacity-50` + `pointer-events-none`** (buttons) or `cursor-not-allowed` (inputs).
- **Hover surface is always `bg-border-button`** (10% black). One hover grey, product-wide.
- Prefer `requestAnimationFrame` / `useLayoutEffect` over `setTimeout(…, 0)` for focus and DOM measurement.
- Available animations (from the config in §4): `accordion-up` / `accordion-down` (200ms ease-out),
  `caret-blink`, `spin-reverse`, `bell-shake`. Motion is short and functional — there are **no**
  decorative entrance animations in this product. Don't add any.

---

## 12. Content & i18n

Even a standalone add-on should follow these so strings read the same:

- Shipped languages: **English**, **Traditional Chinese**, **Japanese**. `fallbackLng` is English.
- **Traditional Chinese is what users actually see** on this deployment. English is the fallback —
  which means a missing key renders an English sentence inside a Chinese screen, and no build step
  catches it. If you use i18n, add keys to every locale in the same change.
- **If the add-on ships only one language, ship Traditional Chinese**, with English as fallback — not
  the other way round.
- **English copy is Sentence case**: `Reference answer`, not `Reference Answer`. Proper nouns keep their case.
- The language picker is a ghost-button dropdown in the header showing the current language's own
  display name (`English`, `中文`, `日本語`).
- Changing language also switches the date-library locale and sets `document.documentElement.lang`.

---

## 13. Instrumentation

Not visual, but it makes the add-on verifiable the same way the platform is:

- `data-testid` on every meaningful container and control. Kebab-case, feature-prefixed:
  `jobs-list`, `auth-form`, `auth-email`, `settings-entrypoint`, `version-indicator`.
- `aria-current="page"` on the active nav item.
- `aria-label` on icon-only controls; `sr-only` text inside icon-only nav links.
- The platform uses Playwright for E2E and Jest + Testing Library for units.

---

## 14. Bring-up checklist

Create these, in order:

1. **`postcss.config.cjs`** — §4.
2. **`tailwind.config.js`** — §4, paste whole.
3. **`theme.css`** — §3, paste whole. Import it first in your entry file.
4. **Fonts** — §2. `npm i @fontsource-variable/inter @fontsource/inter`, import, and make
   `--font-sans` match the registered family name.
5. **Global reset + Sonner font override** — §2.
6. **`lib/utils.ts`** — the `cn()` helper, §1.
7. **Scaffold shadcn/ui primitives** you need, then replace their class strings with §8's:
   `button`, `input`, `textarea`, `select`, `card`, `dialog`, `table`, `badge`, `tabs`, `form`,
   `label`, `skeleton`, `tooltip`, `dropdown-menu`, `checkbox`, `switch`, `progress`.
   Paste the Button source from §8.1 wholesale.
8. **Shell** — root frame, header, page container (§7).

Then self-check:

- [ ] Body text is 14px; secondary text is `#75787A`.
- [ ] Every border is `border-0.5` in `border-border-button` — no 1px `border-gray-200` anywhere.
- [ ] Buttons, inputs and select triggers are all 32px tall and share a radius.
- [ ] Exactly one gradient primary button per screen.
- [ ] Focus rings appear on Tab, not on click.
- [ ] Status is a tinted pill with a leading dot, in the four state colours.
- [ ] First load shows a skeleton shaped like the result — not a spinner, not a blank, not an empty state.
- [ ] Internal scroll regions carry `.scrollbar-auto`.
- [ ] No theme toggle; light only.
- [ ] No colour literal outside the token table, except the documented status tints.
- [ ] Inter is actually loading (check the computed `font-family`, not just the CSS).

---

## 15. Anti-patterns

| Don't                                             | Do                                                               |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `bg-gray-100`, `text-gray-500`, `border-gray-200` | `bg-bg-card`, `text-text-secondary`, `border-border-button`      |
| 1px borders                                       | `border-0.5`                                                     |
| 40px-tall inputs / buttons by default             | `h-8` (32px); `h-10` only for prominent controls                 |
| Flat black or flat blue primary buttons           | `variant="default"` (brand gradient)                             |
| Tailwind's stock radius scale                     | the remapped scale in §4 (`rounded-2xl` = 10px here)             |
| Google Fonts `<link>` for Inter                   | self-hosted / npm-installed woff2                                |
| A dark-mode toggle                                | light only — dark tokens stay dormant                            |
| Bold table headers                                | `font-normal text-text-secondary`                                |
| `focus:` rings                                    | `focus-visible:` rings                                           |
| A spinner on first list load                      | a skeleton shaped like the result                                |
| Decorative entrance animations                    | functional motion only                                           |
| Gradient on many surfaces                         | primary button + active nav + assistant avatar, and nothing else |
| Tailwind v4 `@theme` port                         | stay on v3 for this handover                                     |

---

## Appendix A — what to ask the platform team for

| Ask                                                                      | Needed for                                                                            | Blocking?                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `logo.png` (header wordmark raster)                                      | Pixel-exact header                                                                    | No — SVG in §10 is a valid substitute          |
| Confirmation of which add-on sections appear in the platform nav         | Cross-linking the two UIs                                                             | No                                             |
| The `zh-traditional` string conventions file, if the add-on is localised | Consistent terminology (e.g. how "knowledge base", "parse", "dataset" are translated) | No, but worth having before translation starts |

## Appendix B — provenance

Every value in this document was read out of the running platform frontend on **2026-09-17**:
theme tokens and base layer from its `tailwind.css`; class mapping, radii, breakpoints and animations
from its `tailwind.config.js`; font setup from its global stylesheet; component class contracts from
its `components/ui/` library; shell geometry from its layout components.

If this document and a future version of the platform ever disagree, the platform wins — ask for a
refreshed copy rather than reverse-engineering from screenshots.
