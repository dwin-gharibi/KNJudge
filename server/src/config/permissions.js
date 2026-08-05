'use strict';

const L = (fa, en) => ({ fa, en });

const PERMISSION_GROUPS = Object.freeze([
  {
    key: 'exercises',
    label: L('تمرین‌ها', 'Exercises'),
    permissions: [
      { key: 'exercise:read', label: L('مشاهدهٔ تمرین‌ها', 'View exercises') },
      { key: 'exercise:read.draft', label: L('مشاهدهٔ پیش‌نویس‌ها', 'View drafts') },
      { key: 'exercise:create', label: L('ایجاد تمرین', 'Create exercises') },
      { key: 'exercise:update', label: L('ویرایش تمرین', 'Edit exercises') },
      { key: 'exercise:publish', label: L('انتشار تمرین', 'Publish exercises') },
      { key: 'exercise:validate', label: L('اعتبارسنجی با پاسخ مرجع', 'Validate against the reference solution') },
      { key: 'exercise:delete', label: L('حذف تمرین', 'Delete exercises'), dangerous: true },
    ],
  },
  {
    key: 'tests',
    label: L('تست‌ها', 'Tests'),
    permissions: [
      { key: 'test:read', label: L('مشاهدهٔ تست‌ها', 'View tests') },
      { key: 'test:read.hidden', label: L('مشاهدهٔ تست‌های مخفی', 'View hidden test configuration') },
      { key: 'test:create', label: L('افزودن تست', 'Add tests') },
      { key: 'test:update', label: L('ویرایش تست', 'Edit tests') },
      { key: 'test:delete', label: L('حذف تست', 'Delete tests') },
      { key: 'test:preview', label: L('اجرای آزمایشی تست', 'Preview a test against arbitrary code') },
    ],
  },
  {
    key: 'submissions',
    label: L('ارسال‌ها', 'Submissions'),
    permissions: [
      { key: 'submission:create', label: L('ارسال پاسخ', 'Submit solutions') },
      { key: 'submission:read.own', label: L('مشاهدهٔ ارسال‌های خود', 'View own submissions') },
      { key: 'submission:read.any', label: L('مشاهدهٔ ارسال‌های دیگران', "View anyone's submissions") },
      { key: 'submission:review', label: L('ثبت بازخورد', 'Leave feedback') },
      { key: 'submission:override', label: L('تغییر دستی نمره', 'Override a score'), dangerous: true },
      { key: 'submission:regrade', label: L('ارزیابی مجدد', 'Re-grade submissions') },
      { key: 'submission:delete', label: L('حذف ارسال', 'Delete submissions'), dangerous: true },
    ],
  },
  {
    key: 'reports',
    label: L('گزارش‌ها', 'Reports'),
    permissions: [
      { key: 'report:read.own', label: L('گزارش پیشرفت خود', 'Own progress report') },
      { key: 'report:read.cohort', label: L('گزارش گروه', 'Cohort reports') },
      { key: 'report:read.all', label: L('گزارش کل سامانه', 'Instance-wide reports') },
      { key: 'gradebook:read', label: L('مشاهدهٔ کارنامه', 'View the gradebook') },
      { key: 'gradebook:export', label: L('خروجی کارنامه', 'Export the gradebook') },
    ],
  },
  {
    key: 'people',
    label: L('کاربران', 'People'),
    permissions: [
      { key: 'user:read', label: L('مشاهدهٔ کاربران', 'View users') },
      { key: 'user:create', label: L('ایجاد کاربر', 'Create users') },
      { key: 'user:update', label: L('ویرایش کاربر', 'Edit users') },
      { key: 'user:role', label: L('تغییر نقش کاربر', "Change a user's role"), dangerous: true },
      { key: 'user:status', label: L('تعلیق/فعال‌سازی کاربر', 'Suspend or reactivate users') },
      { key: 'user:invite', label: L('دعوت کاربر', 'Invite users') },
      { key: 'user:import', label: L('ورود گروهی کاربران', 'Bulk-import users') },
      { key: 'user:delete', label: L('حذف کاربر', 'Delete users'), dangerous: true },
      { key: 'group:read', label: L('مشاهدهٔ گروه‌ها', 'View groups') },
      { key: 'group:manage', label: L('مدیریت گروه‌ها', 'Manage groups') },
    ],
  },
  {
    key: 'platform',
    label: L('سامانه', 'Platform'),
    permissions: [
      { key: 'role:read', label: L('مشاهدهٔ نقش‌ها', 'View roles') },
      { key: 'role:manage', label: L('مدیریت نقش‌ها و دسترسی‌ها', 'Manage roles and permissions'), dangerous: true },
      { key: 'settings:read', label: L('مشاهدهٔ تنظیمات', 'View settings') },
      { key: 'settings:manage', label: L('تغییر تنظیمات', 'Change settings'), dangerous: true },
      { key: 'audit:read', label: L('مشاهدهٔ گزارش رویدادها', 'Read the audit log') },
      { key: 'judge:manage', label: L('مدیریت داوران و کارگرها', 'Manage judges and workers'), dangerous: true },
      { key: 'judge:read', label: L('مشاهدهٔ وضعیت کارگرها', 'View worker status') },
    ],
  },
]);

const ALL_PERMISSIONS = Object.freeze(
  PERMISSION_GROUPS.flatMap((group) => group.permissions.map((permission) => permission.key)),
);

const PERMISSION_META = Object.freeze(Object.fromEntries(
  PERMISSION_GROUPS.flatMap((group) => group.permissions.map((permission) => [
    permission.key,
    { ...permission, group: group.key },
  ])),
));

const DANGEROUS_PERMISSIONS = Object.freeze(
  ALL_PERMISSIONS.filter((key) => PERMISSION_META[key].dangerous),
);

const STUDENT_PERMISSIONS = Object.freeze([
  'exercise:read',
  'test:read',
  'submission:create',
  'submission:read.own',
  'report:read.own',
]);

const TA_PERMISSIONS = Object.freeze([
  ...STUDENT_PERMISSIONS,
  'exercise:read.draft',
  'test:read.hidden',
  'test:preview',
  'submission:read.any',
  'submission:review',
  'report:read.cohort',
  'gradebook:read',
  'user:read',
  'group:read',
  'judge:read',
]);

const INSTRUCTOR_PERMISSIONS = Object.freeze([
  ...TA_PERMISSIONS,
  'exercise:create',
  'exercise:update',
  'exercise:publish',
  'exercise:validate',
  'exercise:delete',
  'test:create',
  'test:update',
  'test:delete',
  'submission:override',
  'submission:regrade',
  'report:read.all',
  'gradebook:export',
  'user:invite',
  'group:manage',
  'settings:read',
]);

const ADMIN_PERMISSIONS = ALL_PERMISSIONS;

const DEFAULT_ROLES = Object.freeze([
  {
    key: 'student',
    name: L('دانشجو', 'Student'),
    description: L('حل تمرین و مشاهدهٔ پیشرفت خود.', 'Solves exercises and tracks their own progress.'),
    rank: 0,
    system: true,
    assignable: true,
    permissions: STUDENT_PERMISSIONS,
  },
  {
    key: 'ta',
    name: L('دستیار آموزشی', 'Teaching assistant'),
    description: L('بررسی ارسال‌ها و پاسخ به دانشجویان.', 'Reviews submissions and supports students.'),
    rank: 1,
    system: true,
    assignable: true,
    permissions: TA_PERMISSIONS,
  },
  {
    key: 'instructor',
    name: L('استاد', 'Instructor'),
    description: L('طراحی تمرین، تعریف تست و مدیریت درس.', 'Authors exercises, defines tests, runs the course.'),
    rank: 2,
    system: true,
    assignable: true,
    permissions: INSTRUCTOR_PERMISSIONS,
  },
  {
    key: 'admin',
    name: L('مدیر سامانه', 'Administrator'),
    description: L('دسترسی کامل به همهٔ بخش‌های سامانه.', 'Full access to every part of the platform.'),
    rank: 3,
    system: true,
    assignable: true,
    permissions: ADMIN_PERMISSIONS,
  },
]);

const FALLBACK_PERMISSIONS = STUDENT_PERMISSIONS;

function isPermission(key) {
  return Object.prototype.hasOwnProperty.call(PERMISSION_META, key);
}

function normalisePermissions(input) {
  const wanted = new Set(
    (Array.isArray(input) ? input : [])
      .map((key) => String(key || '').trim())
      .filter(isPermission),
  );
  return ALL_PERMISSIONS.filter((key) => wanted.has(key));
}

module.exports = {
  PERMISSION_GROUPS,
  PERMISSION_META,
  ALL_PERMISSIONS,
  DANGEROUS_PERMISSIONS,
  DEFAULT_ROLES,
  FALLBACK_PERMISSIONS,
  STUDENT_PERMISSIONS,
  TA_PERMISSIONS,
  INSTRUCTOR_PERMISSIONS,
  ADMIN_PERMISSIONS,
  isPermission,
  normalisePermissions,
};
