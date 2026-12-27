import type { Config } from 'tailwindcss'
import defaultTheme from 'tailwindcss/defaultTheme'

/* Paper and graphite neutrals shared by neutral, slate and gray. */
const neutralScale = {
  50: '#fafafa',
  100: '#f6f6f6',
  200: '#e5e5e7',
  300: '#d7d8db',
  400: '#a8aab0',
  500: '#686b73',
  600: '#555860',
  700: '#3a3d43',
  800: '#212123',
  900: '#171719',
  950: '#101012',
}

/* Campus Gem violet, stepped from a light lilac to deep ink. */
const brandScale = {
  50: '#f5f1fc',
  100: '#ece4fa',
  200: '#e0cef5',
  300: '#ccb4ed',
  400: '#aa89dd',
  500: '#7056bd',
  600: '#6047ac',
  700: '#503a94',
  800: '#423078',
  900: '#33265b',
  950: '#231b3d',
}

const config: Config = {
  darkMode: ["class"],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        display: ['var(--font-sans)', ...defaultTheme.fontFamily.sans],
        sans: ['var(--font-sans)', ...defaultTheme.fontFamily.sans],
        mono: ['var(--font-mono)', ...defaultTheme.fontFamily.mono],
      },
      colors: {
        /* One grey everywhere: slate and gray resolve to the neutral scale, so old
           screens match new ones in both themes. */
        neutral: neutralScale,
        slate: neutralScale,
        gray: neutralScale,
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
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
        brand: {
          ...brandScale,
          accent: "hsl(var(--brand-accent))",
          surface: "hsl(var(--brand-surface))",
          muted: "hsl(var(--brand-muted))",
        },
        plate: {
          lilac: '#d6adf2',
          green: '#61c985',
          amber: '#e3b866',
          blue: '#74b9ff',
          peach: '#ee9a7d',
          mint: '#8fd4a4',
          ink: '#141414',
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
          edge: "hsl(var(--card-edge))",
          "edge-hover": "hsl(var(--card-edge-hover))",
        },
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(16 16 18 / 0.04), 0 1px 3px 0 rgb(16 16 18 / 0.04)',
        'card-hover': '0 4px 12px -2px rgb(16 16 18 / 0.08), 0 2px 4px -2px rgb(16 16 18 / 0.05)',
        pop: '0 16px 40px -12px rgb(16 16 18 / 0.25), 0 4px 12px -4px rgb(16 16 18 / 0.1)',
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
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
        shake: {
          "0%, 100%": { transform: "translateX(0)" },
          "20%, 60%": { transform: "translateX(-6px)" },
          "40%, 80%": { transform: "translateX(6px)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        shake: "shake 0.45s ease-in-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
export default config
