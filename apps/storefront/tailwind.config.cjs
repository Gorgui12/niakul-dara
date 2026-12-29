/** Identité du storefront (tokens). Les couleurs ont une fonction : action, information, succès, alerte, erreur. */
module.exports = {
  presets: [require("../../packages/ui/tailwind-preset.cjs")],
  content: ["./src/**/*.{ts,tsx}", "../../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: "#0d1b3e", soft: "#3b4a6b", mute: "#5b6985" }, // texte
        ocean: { 50: "#eef4ff", 100: "#dbe7ff", 200: "#bcd2ff", 300: "#8db3ff", 400: "#5a8cf5", 500: "#2f68e6", 600: "#1d52c9", 700: "#16419f", 800: "#133577", 900: "#0d1b3e" }, // identité + action principale
        mist: { DEFAULT: "#f5f8fd", deep: "#e8eef8" }, // fonds
        line: { DEFAULT: "#d8e0ee", strong: "#b6c3dc" }, // bordures
        millet: { DEFAULT: "#f2b01e", deep: "#9a6a00" }, // accent rare : repères de mesure, mise en avant ponctuelle
        ok: { DEFAULT: "#0f7a4d", bg: "#e6f5ee" },
        warn: { DEFAULT: "#9a5b00", bg: "#fdf1dc" },
        bad: { DEFAULT: "#b3232b", bg: "#fdeaea" },
        // Palette « Teranga / Dakar » : couleurs chaudes et vibrantes, avec variantes solid/pastel prévues pour le contraste AA.
        teranga: { light: "#fef3c7", DEFAULT: "#f2b01e", deep: "#78350f", solid: "#f2b01e" },
        bougain: { light: "#fce7f3", DEFAULT: "#be185d", deep: "#831843", soft2: "#f472b6" },
        baobab: { light: "#dcfce7", DEFAULT: "#166534", deep: "#14532d" },
        lagoon: { light: "#cffafe", DEFAULT: "#155e75", deep: "#164e63", bright: "#0891b2" },
        corail: { light: "#ffedd5", DEFAULT: "#c2410c", deep: "#7c2d12", bright: "#ea580c" },
        bazin: { DEFAULT: "#fdf6e7", deep: "#f3e5c3" },
      },
      fontFamily: {
        display: ["var(--font-display)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["var(--font-body)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      fontSize: { // échelle fluide, lisible sur mobile
        "step-0": ["clamp(0.95rem, 0.92rem + 0.15vw, 1.05rem)", { lineHeight: "1.55" }],
        "step-1": ["clamp(1.15rem, 1.08rem + 0.3vw, 1.35rem)", { lineHeight: "1.35" }],
        "step-2": ["clamp(1.4rem, 1.25rem + 0.7vw, 1.9rem)", { lineHeight: "1.2" }],
        "step-3": ["clamp(1.9rem, 1.5rem + 2vw, 3.2rem)", { lineHeight: "1.05" }],
      },
      borderRadius: { ctl: "8px", panel: "14px" },
      boxShadow: { pop: "0 12px 32px -12px rgba(13,27,62,.35)" }, // élévation réservée aux éléments flottants
      transitionDuration: { fast: "120ms", base: "200ms" },
      screens: { xs: "420px" },
    },
  },
};
