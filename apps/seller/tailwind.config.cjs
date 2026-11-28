module.exports = {
  presets: [require("../../packages/ui/tailwind-preset.cjs")],
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Même identité que la boutique : bleu « océan » comme couleur d'action, encre bleu nuit pour le texte.
      colors: {
        brand: { 50: "#eef4ff", 100: "#dbe7ff", 200: "#bcd2ff", 300: "#8db3ff", 400: "#5a8cf5", 500: "#2f68e6", 600: "#1d52c9", 700: "#16419f", 800: "#133577", 900: "#0d1b3e" },
        ink: { DEFAULT: "#0d1b3e", soft: "#3b4a6b", mute: "#5b6985" },
        mist: { DEFAULT: "#f5f8fd", deep: "#e8eef8" },
        millet: { DEFAULT: "#f2b01e", deep: "#9a6a00" },
      },
    },
  },
};
