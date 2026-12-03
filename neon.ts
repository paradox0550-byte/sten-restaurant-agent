import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    dumraufapi: {
      name: "DUMRAUF API",
      source: "./functions/dumrauf-api.mjs",
      env: {
        DUMRAUF_API_TOKEN: {
          value: process.env.DUMRAUF_API_TOKEN,
          required: true,
        },
        DUMRAUF_TENANT_ID: {
          value: process.env.DUMRAUF_TENANT_ID,
          required: true,
        },
        YOUGILE_API_KEY: {
          value: process.env.YOUGILE_API_KEY,
          required: false,
        },
        DUMRAUF_YOUGILE_APPROVAL_TOKEN: {
          value: process.env.DUMRAUF_YOUGILE_APPROVAL_TOKEN,
          required: false,
        },
      },
    },
  },
});
