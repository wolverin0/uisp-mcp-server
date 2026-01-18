#!/usr/bin/env node
const path = require('path');

// Change to the correct directory
process.chdir(path.dirname(__filename));

// Set environment variables
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.env.UISP_CRM_URL = 'https://192.168.2.197/crm/api/v1.0';
process.env.UISP_CRM_API_KEY = '3A5cyFLfPGPOBYuTBLdRBKnc5YEvSUR1Efhq+QUJNhbUZrac7fLzIlVgoEQG1o56';
process.env.UISP_NMS_URL = 'https://192.168.2.197/nms/api/v2.1';
process.env.UISP_NMS_API_KEY = 'c1054c0a-772b-4d75-8d8b-6660e79b315a';
process.env.CACHE_TTL_SECONDS = '300';
process.env.RATE_LIMIT_PER_MINUTE = '60';
process.env.LOG_LEVEL = 'error'; // Set to error to reduce noise in stdio

// Import the compiled server directly
require('esbuild-register/dist/node').register({
  target: 'node16',
  format: 'cjs'
});

// Now require the TypeScript file
require('./src/server.ts');