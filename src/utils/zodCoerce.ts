/**
 * Zod coercion helpers for MCP parameter conversion
 * MCP sends all parameters as strings, so we need to coerce them to proper types
 */

import { z } from 'zod';

/**
 * Coerce string "true"/"false" to boolean
 */
export const coerceBool = z.preprocess((val) => {
  if (typeof val === 'string') {
    return val.toLowerCase() === 'true';
  }
  return val;
}, z.boolean());

/**
 * Coerce string numbers and parse JSON arrays
 */
export const coerceNumberArray = z.preprocess((val) => {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}, z.array(z.number()));

/**
 * Coerce string to JSON array of strings
 */
export const coerceStringArray = z.preprocess((val) => {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      // If not JSON, split by comma
      return val.split(',').map(s => s.trim());
    }
  }
  return val;
}, z.array(z.string()));

/**
 * Coerce string to JSON object
 */
export const coerceObject = z.preprocess((val) => {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}, z.record(z.any()));

/**
 * Coerce string to number (z.coerce.number() equivalent with better handling)
 */
export const coerceNumber = z.coerce.number();
