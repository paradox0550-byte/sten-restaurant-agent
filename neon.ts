import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: true,
  functions: {
    dumraufapi: {
      name: "DUMRAUF API",
      source: "./functions/dumrauf-api.mjs",
      env: {
        DUMICH_MCP_CLIENT_ID: { value: process.env.DUMICH_MCP_CLIENT_ID, required: false },
        DUMICH_MCP_CLIENT_CALLBACK: { value: process.env.DUMICH_MCP_CLIENT_CALLBACK, required: false },
        DUMICH_MCP_RESOURCE_URL: {
          value: process.env.DUMICH_MCP_RESOURCE_URL,
          required: false,
        },
        DUMICH_MCP_AUTHORIZATION_SERVER: {
          value: process.env.DUMICH_MCP_AUTHORIZATION_SERVER,
          required: false,
        },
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
        OPENAI_API_KEY: {
          value: process.env.OPENAI_API_KEY,
          required: true,
        },
      },
    },
  },
});
