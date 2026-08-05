'use strict';

const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');

const rules = {
  string({ required = false, min = 0, max = 5000, trim = true, lowercase = false, pattern, patternMessage, enum: allowed, default: fallback } = {}) {
    return (value, field) => {
      if (value === undefined || value === null || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return fallback;
      }
      if (typeof value !== 'string') throw new FieldError(field, 'must be a string');
      let output = trim ? value.trim() : value;
      if (lowercase) output = output.toLowerCase();
      if (required && output === '') throw new FieldError(field, 'is required');
      if (output.length < min) throw new FieldError(field, `must be at least ${min} characters`);
      if (output.length > max) throw new FieldError(field, `must be at most ${max} characters`);
      if (pattern && !pattern.test(output)) {
        throw new FieldError(field, patternMessage || 'has an invalid format');
      }
      if (allowed && !allowed.includes(output)) {
        throw new FieldError(field, `must be one of: ${allowed.join(', ')}`);
      }
      return output;
    };
  },

  email({ required = true } = {}) {
    return (value, field) => {
      const text = rules.string({
        required,
        max: 160,
        lowercase: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
        patternMessage: 'must be a valid email address',
      })(value, field);
      return text;
    };
  },

  password({ required = true, min = 8, max = 128 } = {}) {
    return (value, field) => {
      if (value === undefined || value === null || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return undefined;
      }
      if (typeof value !== 'string') throw new FieldError(field, 'must be a string');
      if (value.length < min) throw new FieldError(field, `must be at least ${min} characters`);
      if (value.length > max) throw new FieldError(field, `must be at most ${max} characters`);
      if (!/[a-zA-Z]/.test(value) || !/\d/.test(value)) {
        throw new FieldError(field, 'must contain at least one letter and one digit');
      }
      return value;
    };
  },

  number({ required = false, min = -Infinity, max = Infinity, integer = false, default: fallback } = {}) {
    return (value, field) => {
      if (value === undefined || value === null || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return fallback;
      }
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) throw new FieldError(field, 'must be a number');
      if (integer && !Number.isInteger(parsed)) throw new FieldError(field, 'must be a whole number');
      if (parsed < min) throw new FieldError(field, `must be at least ${min}`);
      if (parsed > max) throw new FieldError(field, `must be at most ${max}`);
      return parsed;
    };
  },

  boolean({ default: fallback = undefined } = {}) {
    return (value) => {
      if (value === undefined || value === null || value === '') return fallback;
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 1 || value === '1') return true;
      if (value === 'false' || value === 0 || value === '0') return false;
      return fallback;
    };
  },

  objectId({ required = false, allowNull = false } = {}) {
    return (value, field) => {
      if (value === null && allowNull) return null;
      if (value === undefined || value === null || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return undefined;
      }
      if (!mongoose.Types.ObjectId.isValid(String(value))) {
        throw new FieldError(field, 'is not a valid identifier');
      }
      return String(value);
    };
  },

  date({ required = false, allowNull = true } = {}) {
    return (value, field) => {
      if (value === null && allowNull) return null;
      if (value === undefined || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return undefined;
      }
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) throw new FieldError(field, 'is not a valid date');
      return parsed;
    };
  },

  array({ required = false, of, maxItems = 100, minItems = 0, default: fallback } = {}) {
    return (value, field) => {
      if (value === undefined || value === null || value === '') {
        if (required) throw new FieldError(field, 'is required');
        return fallback;
      }
      const list = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value.split(',').map((entry) => entry.trim()).filter(Boolean)
          : null;
      if (!list) throw new FieldError(field, 'must be an array');
      if (list.length < minItems) throw new FieldError(field, `must contain at least ${minItems} item(s)`);
      if (list.length > maxItems) throw new FieldError(field, `must contain at most ${maxItems} item(s)`);
      if (!of) return list;
      return list.map((item, index) => of(item, `${field}[${index}]`));
    };
  },

  object({ required = false, shape, default: fallback } = {}) {
    return (value, field) => {
      if (value === undefined || value === null) {
        if (required) throw new FieldError(field, 'is required');
        return fallback;
      }
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new FieldError(field, 'must be an object');
      }
      if (!shape) return value;
      const output = {};
      for (const [key, rule] of Object.entries(shape)) {
        const result = rule(value[key], `${field}.${key}`);
        if (result !== undefined) output[key] = result;
      }
      return output;
    };
  },

  any({ required = false, default: fallback } = {}) {
    return (value, field) => {
      if (value === undefined) {
        if (required) throw new FieldError(field, 'is required');
        return fallback;
      }
      return value;
    };
  },
};

class FieldError extends Error {
  constructor(field, message) {
    super(`${field} ${message}`);
    this.name = 'FieldError';
    this.field = field;
    this.reason = message;
  }
}

function validate(schema, source = 'body') {
  return function validateMiddleware(req, res, next) {
    const input = req[source] || {};
    const output = {};
    const errors = [];

    for (const [field, rule] of Object.entries(schema)) {
      try {
        const value = rule(input[field], field);
        if (value !== undefined) output[field] = value;
      } catch (error) {
        if (error instanceof FieldError) {
          errors.push({ field: error.field, message: error.reason });
        } else {
          errors.push({ field, message: error.message });
        }
      }
    }

    if (errors.length > 0) {
      return next(ApiError.validation(errors));
    }

    if (source === 'body') req.body = output;
    req.validated = { ...(req.validated || {}), [source]: output };
    return next();
  };
}

module.exports = { validate, rules, FieldError };
