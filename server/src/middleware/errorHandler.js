'use strict';

const config = require('../config/env');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { AssertionConfigError } = require('../services/grader/assertions');
const { SelectorSyntaxError } = require('../lib/selector/parse');

function notFound(req, res, next) {
  next(ApiError.notFound(`No route matches ${req.method} ${req.originalUrl}`, { code: 'ROUTE_NOT_FOUND' }));
}

function errorHandler(error, req, res, next) {
  const apiError = toApiError(error);

  if (apiError.status >= 500) {
    logger.error('Unhandled request failure', {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      userId: req.user ? String(req.user._id) : null,
      message: error?.message,
      stack: error?.stack,
    });
  } else {
    logger.debug('Request rejected', {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      status: apiError.status,
      code: apiError.code,
      message: apiError.message,
    });
  }

  if (res.headersSent) return next(error);

  const body = {
    ok: false,
    error: {
      code: apiError.code,
      message: apiError.message,
      ...(apiError.details ? { details: apiError.details } : {}),
    },
    requestId: req.id,
  };

  if (!config.isProduction && apiError.status >= 500 && error?.stack) {
    body.error.stack = String(error.stack).split('\n').slice(0, 8);
  }

  return res.status(apiError.status).json(body);
}

function toApiError(error) {
  if (error instanceof ApiError) return error;

  if (error instanceof AssertionConfigError || error?.name === 'AssertionConfigError') {
    return ApiError.validation(
      [{ field: error.field || 'config', message: error.message }],
      'The test configuration is not valid.',
    );
  }
  if (error?.name === 'MultipartError') {
    return new ApiError(error.status || 400, error.message, {
      code: error.code || 'UPLOAD_INVALID',
    });
  }
  if (error?.name === 'ZipError') {
    return ApiError.validation([{ field: 'file', message: error.message }], 'This archive was rejected.');
  }

  if (error instanceof SelectorSyntaxError || error?.name === 'SelectorSyntaxError') {
    return ApiError.validation(
      [{ field: 'selector', message: error.message }],
      'The CSS selector is not valid.',
    );
  }

  if (error?.name === 'ValidationError' && error.errors) {
    const details = Object.entries(error.errors).map(([field, detail]) => ({
      field,
      message: detail.message,
    }));
    return ApiError.validation(details);
  }
  if (error?.name === 'CastError') {
    return ApiError.badRequest(`"${error.value}" is not a valid ${error.path}.`, {
      code: 'INVALID_IDENTIFIER',
      details: { field: error.path },
    });
  }
  if (error?.code === 11000) {
    const field = Object.keys(error.keyPattern || error.keyValue || {})[0] || 'field';
    const friendly = {
      email: 'An account with this email address already exists.',
      slug: 'An exercise with this slug already exists.',
      studentId: 'This student ID is already registered.',
    }[field];
    return ApiError.conflict(friendly || `That ${field} is already taken.`, {
      code: 'DUPLICATE_KEY',
      details: { field },
    });
  }
  if (error?.name === 'MongoServerSelectionError' || error?.name === 'MongoNetworkError') {
    return new ApiError(503, 'The database is unavailable. Please try again shortly.', {
      code: 'DATABASE_UNAVAILABLE',
      cause: error,
    });
  }

  if (error?.type === 'entity.too.large') {
    return new ApiError(413, 'The request payload is too large.', { code: 'PAYLOAD_TOO_LARGE' });
  }
  if (error?.type === 'entity.parse.failed' || error instanceof SyntaxError && 'body' in (error || {})) {
    return ApiError.badRequest('The request body is not valid JSON.', { code: 'INVALID_JSON' });
  }

  return ApiError.internal('Something went wrong on our side.', { cause: error });
}

module.exports = { errorHandler, notFound, toApiError };
