import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    // Public site only; the admin console has its own theme in tailwind.admin.config.ts.
    "./app/*.{ts,tsx}",
    "./app/\\(public\\)/**/*.{ts,tsx}",
    "./components/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#f8f8f7",
        foreground: "#20201e",
        muted: "#efefed",
        "muted-foreground": "#666660",
        border: "#deded9",
        primary: "#252522",
        "primary-foreground": "#ffffff",
      },
    },
  },
  plugins: [],
};

export default config;
