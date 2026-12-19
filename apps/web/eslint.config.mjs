import next from "eslint-config-next";

export default [
  ...next,
  {
    rules: {
      // Pages load their data in an effect on mount (and on filter change), then set state.
      // That is the intended fetch pattern here, so this React Compiler hint is a warning.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  { ignores: [".next/**", "public/sw.js"] },
];
