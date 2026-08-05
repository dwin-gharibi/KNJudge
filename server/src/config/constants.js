'use strict';

const ROLES = Object.freeze({
  STUDENT: 'student',
  TA: 'ta',
  INSTRUCTOR: 'instructor',
  ADMIN: 'admin',
});

const ROLE_VALUES = Object.freeze(Object.values(ROLES));

const ROLE_RANK = Object.freeze({
  [ROLES.STUDENT]: 0,
  [ROLES.TA]: 1,
  [ROLES.INSTRUCTOR]: 2,
  [ROLES.ADMIN]: 3,
});

const STAFF_ROLES = Object.freeze([ROLES.TA, ROLES.INSTRUCTOR, ROLES.ADMIN]);

const USER_STATUS = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
});

const DIFFICULTY = Object.freeze({
  EASY: 'easy',
  MEDIUM: 'medium',
  HARD: 'hard',
});

const SUBMISSION_STATUS = Object.freeze({
  PENDING_RUNTIME: 'pending-runtime',
  GRADED: 'graded',
  FAILED: 'failed',
});

const AUDIT_ACTIONS = Object.freeze({
  USER_REGISTER: 'user.register',
  USER_LOGIN: 'user.login',
  USER_LOGIN_FAILED: 'user.login_failed',
  USER_LOGOUT: 'user.logout',
  USER_ROLE_CHANGED: 'user.role_changed',
  USER_STATUS_CHANGED: 'user.status_changed',
  USER_PASSWORD_CHANGED: 'user.password_changed',
  EXERCISE_CREATED: 'exercise.created',
  EXERCISE_UPDATED: 'exercise.updated',
  EXERCISE_PUBLISHED: 'exercise.published',
  EXERCISE_UNPUBLISHED: 'exercise.unpublished',
  EXERCISE_DELETED: 'exercise.deleted',
  EXERCISE_REGRADED: 'exercise.regraded',
  TEST_CREATED: 'test.created',
  TEST_UPDATED: 'test.updated',
  TEST_DELETED: 'test.deleted',
  SUBMISSION_CREATED: 'submission.created',
  SUBMISSION_REGRADED: 'submission.regraded',
  SUBMISSION_FEEDBACK: 'submission.feedback',
  ASSET_UPLOADED: 'asset.uploaded',
  ASSET_DELETED: 'asset.deleted',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  USER_DELETED: 'user.deleted',
  USER_INVITED: 'user.invited',
  USER_PASSWORD_RESET: 'user.password_reset',
  USERS_IMPORTED: 'user.imported',
  INVITATION_REVOKED: 'invitation.revoked',
  ROLE_CREATED: 'role.created',
  ROLE_UPDATED: 'role.updated',
  ROLE_DELETED: 'role.deleted',
  GROUP_CREATED: 'group.created',
  GROUP_UPDATED: 'group.updated',
  GROUP_DELETED: 'group.deleted',
  GROUP_MEMBERS_CHANGED: 'group.members_changed',
  SETTINGS_UPDATED: 'settings.updated',
  GRADEBOOK_EXPORTED: 'gradebook.exported',
});

const ROLE_LABELS = Object.freeze({
  [ROLES.STUDENT]: { fa: 'دانشجو', en: 'Student' },
  [ROLES.TA]: { fa: 'دستیار آموزشی', en: 'Teaching assistant' },
  [ROLES.INSTRUCTOR]: { fa: 'استاد', en: 'Instructor' },
  [ROLES.ADMIN]: { fa: 'مدیر سامانه', en: 'Administrator' },
});

function rankOf(role) {
  return ROLE_RANK[role] ?? -1;
}

function isAtLeast(role, minimum) {
  return rankOf(role) >= rankOf(minimum);
}

function isStaff(role) {
  return STAFF_ROLES.includes(role);
}

module.exports = {
  ROLES,
  ROLE_VALUES,
  ROLE_RANK,
  ROLE_LABELS,
  STAFF_ROLES,
  USER_STATUS,
  DIFFICULTY,
  SUBMISSION_STATUS,
  AUDIT_ACTIONS,
  rankOf,
  isAtLeast,
  isStaff,
};
