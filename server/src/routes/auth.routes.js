'use strict';

const express = require('express');
const controller = require('../controllers/auth.controller');
const { authenticate, optionalAuthenticate } = require('../middleware/auth');
const { validate, rules } = require('../middleware/validate');
const { authLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const registerSchema = {
  name: rules.string({ required: true, min: 2, max: 80 }),
  email: rules.email({ required: true }),
  password: rules.password({ required: true }),
  studentId: rules.string({ max: 30, pattern: /^[A-Za-z0-9-]*$/, patternMessage: 'may contain letters, digits and hyphens only' }),
  locale: rules.string({ enum: ['fa', 'en'] }),
  inviteToken: rules.string({ max: 200, trim: true }),
};

const loginSchema = {
  email: rules.email({ required: true }),
  password: rules.string({ required: true, min: 1, max: 128, trim: false }),
};

const profileSchema = {
  name: rules.string({ min: 2, max: 80 }),
  locale: rules.string({ enum: ['fa', 'en'] }),
  studentId: rules.string({ max: 30, pattern: /^[A-Za-z0-9-]*$/, patternMessage: 'may contain letters, digits and hyphens only' }),
  avatarSeed: rules.number({ min: 0, max: 359, integer: true }),
};

const changePasswordSchema = {
  currentPassword: rules.string({ required: true, min: 1, max: 128, trim: false }),
  newPassword: rules.password({ required: true }),
};

router.post('/register', authLimiter, validate(registerSchema), controller.register);
router.post('/login', authLimiter, validate(loginSchema), controller.login);
router.post('/refresh', authLimiter, controller.refresh);
router.post('/logout', optionalAuthenticate, controller.logout);

router.get('/me', authenticate, controller.me);
router.patch('/me', authenticate, validate(profileSchema), controller.updateProfile);
router.post('/change-password', authenticate, authLimiter, validate(changePasswordSchema), controller.changePassword);
router.get('/sessions', authenticate, controller.listSessions);

module.exports = router;
