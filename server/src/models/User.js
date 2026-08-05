'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../config/env');
const { ROLES, USER_STATUS } = require('../config/constants');

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name must be at most 80 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [160, 'Email must be at most 160 characters'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Email address is not valid'],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      default: ROLES.STUDENT,
      trim: true,
      lowercase: true,
      maxlength: 32,
      match: [/^[a-z][a-z0-9-]*$/, '"{VALUE}" is not a valid role key'],
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(USER_STATUS),
      default: USER_STATUS.ACTIVE,
      index: true,
    },
    studentId: {
      type: String,
      trim: true,
      maxlength: [30, 'Student ID must be at most 30 characters'],
      default: null,
    },
    avatarSeed: {
      type: Number,
      default: () => Math.floor(Math.random() * 360),
      min: 0,
      max: 359,
    },
    locale: {
      type: String,
      enum: ['fa', 'en'],
      default: 'en',
    },
    lastLoginAt: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0, min: 0 },
    failedLoginAttempts: { type: Number, default: 0, select: false },
    lockedUntil: { type: Date, default: null, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        delete ret.tokenVersion;
        return ret;
      },
    },
    toObject: { virtuals: true },
  },
);

userSchema.index(
  { studentId: 1 },
  { unique: true, partialFilterExpression: { studentId: { $type: 'string' } } },
);
userSchema.index({ name: 'text', email: 'text' });
userSchema.index({ createdAt: -1 });

userSchema.virtual('isStaff').get(function isStaffVirtual() {
  return [ROLES.TA, ROLES.INSTRUCTOR, ROLES.ADMIN].includes(this.role);
});

userSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: String(this._id),
    name: this.name,
    email: this.email,
    role: this.role,
    status: this.status,
    studentId: this.studentId || null,
    avatarSeed: this.avatarSeed,
    locale: this.locale,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

userSchema.methods.toBriefJSON = function toBriefJSON() {
  return {
    id: String(this._id),
    name: this.name,
    role: this.role,
    avatarSeed: this.avatarSeed,
    studentId: this.studentId || null,
  };
};

userSchema.methods.verifyPassword = function verifyPassword(plain) {
  if (!this.passwordHash) return Promise.resolve(false);
  return bcrypt.compare(String(plain), this.passwordHash);
};

userSchema.methods.setPassword = async function setPassword(plain) {
  this.passwordHash = await bcrypt.hash(String(plain), config.auth.bcryptRounds);
  this.tokenVersion = (this.tokenVersion || 0) + 1;
};

userSchema.statics.hashPassword = function hashPassword(plain) {
  return bcrypt.hash(String(plain), config.auth.bcryptRounds);
};

userSchema.statics.findForLogin = function findForLogin(email) {
  return this.findOne({ email: String(email || '').toLowerCase().trim() })
    .select('+passwordHash +failedLoginAttempts +lockedUntil');
};

module.exports = mongoose.model('User', userSchema);
