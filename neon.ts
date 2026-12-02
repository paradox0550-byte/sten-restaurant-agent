import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    dumraufapi: {
      name: "DUMRAUF API",
      source: "./functions/dumrauf-api.mjs",
    },
  },
});
