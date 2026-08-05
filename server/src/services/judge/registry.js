'use strict';

const L = (fa, en) => ({ fa, en });

const JUDGES = [
  {
    key: 'static',
    where: 'api',
    executesStudentCode: false,
    verified: true,
    label: L('تحلیل ایستا', 'Static analysis'),
    description: L(
      'کد را می‌خواند و ساختار آن را بررسی می‌کند؛ هرگز آن را اجرا نمی‌کند. سریع‌ترین و مطمئن‌ترین حالت.',
      'Reads the code and checks its structure; never runs it. The fastest and most trustworthy mode.',
    ),
    fields: [],
  },

  {
    key: 'runtime',
    where: 'browser',
    executesStudentCode: true,
    verified: false,
    label: L('اجرا در مرورگر (sandbox)', 'Browser sandbox'),
    description: L(
      'کد در iframe ایزوله در مرورگر دانشجو اجرا می‌شود و مرورگر فقط «مشاهدات» را گزارش می‌کند. نتیجه تأییدنشده ثبت می‌شود.',
      'Runs in an isolated iframe in the student\'s browser, which reports observations only. Results are recorded unverified.',
    ),
    fields: [],
  },

  {
    key: 'jest',
    where: 'worker',
    executesStudentCode: true,
    verified: true,
    label: L('Jest', 'Jest'),
    description: L(
      'مجموعه تست Jest شما را روی پروژهٔ دانشجو در یک کارگر ایزوله اجرا می‌کند و از خروجی JSON نمره می‌سازد.',
      "Runs your Jest suite against the student's project in an isolated worker and scores from its JSON output.",
    ),
    fields: [
      {
        name: 'bundleAsset',
        type: 'asset',
        required: true,
        purpose: 'judge-bundle',
        label: L('بستهٔ تست (zip)', 'Test bundle (zip)'),
        help: L(
          'آرشیوی شامل فایل‌های تست و در صورت نیاز package.json و jest.config.',
          'An archive of your spec files, plus package.json and jest.config if you need them.',
        ),
      },
      {
        name: 'testMatch',
        type: 'string',
        required: false,
        default: '**/*.test.js',
        label: L('الگوی فایل تست', 'Test file pattern'),
      },
      {
        name: 'setupCommand',
        type: 'string',
        required: false,
        default: '',
        label: L('دستور آماده‌سازی', 'Setup command'),
        help: L('مثلاً npm ci — در صورت خالی بودن اجرا نمی‌شود.', 'e.g. npm ci — skipped when empty.'),
      },
      {
        name: 'timeoutMs',
        type: 'number',
        required: false,
        default: 60_000,
        min: 5_000,
        max: 600_000,
        label: L('مهلت اجرا (ms)', 'Timeout (ms)'),
      },
    ],
  },

  {
    key: 'cypress',
    where: 'worker',
    executesStudentCode: true,
    verified: true,
    label: L('Cypress', 'Cypress'),
    description: L(
      'پروژهٔ دانشجو را سرو می‌کند و سناریوهای Cypress شما را روی آن اجرا می‌کند.',
      "Serves the student's project and runs your Cypress specs against it.",
    ),
    fields: [
      {
        name: 'bundleAsset',
        type: 'asset',
        required: true,
        purpose: 'judge-bundle',
        label: L('بستهٔ تست (zip)', 'Test bundle (zip)'),
        help: L('آرشیوی شامل cypress/e2e/*.cy.js', 'An archive containing cypress/e2e/*.cy.js'),
      },
      {
        name: 'serveRoot',
        type: 'string',
        required: false,
        default: '.',
        label: L('ریشهٔ سرو', 'Serve root'),
        help: L('پوشه‌ای که به‌عنوان سایت سرو می‌شود.', 'The folder served as the site.'),
      },
      {
        name: 'baseUrl',
        type: 'string',
        required: false,
        default: 'http://127.0.0.1:8080',
        label: L('آدرس پایه', 'Base URL'),
      },
      {
        name: 'specPattern',
        type: 'string',
        required: false,
        default: 'cypress/e2e/**/*.cy.{js,jsx,ts,tsx}',
        label: L('الگوی سناریو', 'Spec pattern'),
      },
      {
        name: 'timeoutMs',
        type: 'number',
        required: false,
        default: 180_000,
        min: 10_000,
        max: 900_000,
        label: L('مهلت اجرا (ms)', 'Timeout (ms)'),
      },
    ],
  },

  {
    key: 'react',
    where: 'worker',
    executesStudentCode: true,
    verified: true,
    label: L('React', 'React'),
    description: L(
      'پروژهٔ React دانشجو را نصب، بیلد و با مجموعه تست شما اجرا می‌کند. هر مرحله جدا گزارش می‌شود.',
      "Installs, optionally builds and tests a student's React project. Each stage reports separately.",
    ),
    fields: [
      {
        name: 'bundleAsset',
        type: 'asset',
        required: true,
        purpose: 'judge-bundle',
        label: L('بستهٔ تست (zip)', 'Test bundle (zip)'),
        help: L(
          'آرشیوی شامل فایل‌های تست، پیکربندی و در صورت نیاز node_modules.',
          'An archive of your spec files, the runner config, and vendored node_modules if you need them.',
        ),
      },
      {
        name: 'installCommand',
        type: 'string',
        required: false,
        default: 'npm ci --offline --no-audit --no-fund',
        label: L('دستور نصب', 'Install command'),
        help: L(
          'کارگر خروجی شبکه ندارد، پس نصب باید آفلاین باشد یا node_modules از پیش موجود باشد.',
          'The worker has no network egress, so this must resolve offline or node_modules must already be there.',
        ),
      },
      {
        name: 'buildCommand',
        type: 'string',
        required: false,
        default: 'npm run build',
        label: L('دستور بیلد', 'Build command'),
        help: L('در صورت خالی بودن اجرا نمی‌شود.', 'Skipped when empty.'),
      },
      {
        name: 'buildRequired',
        type: 'boolean',
        required: false,
        default: false,
        label: L('شکست بیلد، شکست کل است', 'A failed build fails the job'),
        help: L(
          'اگر خاموش باشد، تست‌ها حتی با بیلد ناموفق هم اجرا می‌شوند.',
          'When off, the tests still run even if the build failed.',
        ),
      },
      {
        name: 'testCommand',
        type: 'string',
        required: false,
        default: 'npx --no-install vitest run --reporter=junit --outputFile=report.xml',
        label: L('دستور تست', 'Test command'),
      },
      {
        name: 'reportFormat',
        type: 'select',
        required: true,
        default: 'junit',
        options: [
          { value: 'junit', label: L('JUnit XML', 'JUnit XML') },
          { value: 'tap', label: L('TAP', 'TAP') },
        ],
        label: L('قالب گزارش', 'Report format'),
      },
      {
        name: 'reportPath',
        type: 'string',
        required: false,
        default: 'report.xml',
        label: L('مسیر فایل گزارش', 'Report file path'),
      },
      {
        name: 'timeoutMs',
        type: 'number',
        required: false,
        default: 300_000,
        min: 30_000,
        max: 900_000,
        label: L('مهلت اجرا (ms)', 'Timeout (ms)'),
      },
    ],
  },

  {
    key: 'express',
    where: 'worker',
    executesStudentCode: true,
    verified: true,
    label: L('Express / Node API', 'Express / Node API'),
    description: L(
      'مجموعه تست شما را روی API دانشجو اجرا می‌کند. برنامه باید درون فرایند تست بالا بیاید (مثلاً با supertest) — کارگر پورتی باز نمی‌کند.',
      "Runs your suite against the student's API. The app must boot in-process (supertest and friends) — the worker opens no ports.",
    ),
    fields: [
      {
        name: 'bundleAsset',
        type: 'asset',
        required: true,
        purpose: 'judge-bundle',
        label: L('بستهٔ تست (zip)', 'Test bundle (zip)'),
      },
      {
        name: 'installCommand',
        type: 'string',
        required: false,
        default: 'npm ci --offline --no-audit --no-fund',
        label: L('دستور نصب', 'Install command'),
      },
      {
        name: 'setupCommand',
        type: 'string',
        required: false,
        default: '',
        label: L('دستور آماده‌سازی', 'Setup command'),
        help: L('مثلاً مهاجرت پایگاه داده. در صورت خالی بودن اجرا نمی‌شود.', 'A migration, for instance. Skipped when empty.'),
      },
      {
        name: 'testCommand',
        type: 'string',
        required: false,
        default: 'npx --no-install jest --ci --reporters=jest-junit --outputFile=report.xml',
        label: L('دستور تست', 'Test command'),
      },
      {
        name: 'reportFormat',
        type: 'select',
        required: true,
        default: 'junit',
        options: [
          { value: 'junit', label: L('JUnit XML', 'JUnit XML') },
          { value: 'tap', label: L('TAP', 'TAP') },
        ],
        label: L('قالب گزارش', 'Report format'),
      },
      {
        name: 'reportPath',
        type: 'string',
        required: false,
        default: 'report.xml',
        label: L('مسیر فایل گزارش', 'Report file path'),
      },
      {
        name: 'timeoutMs',
        type: 'number',
        required: false,
        default: 240_000,
        min: 20_000,
        max: 900_000,
        label: L('مهلت اجرا (ms)', 'Timeout (ms)'),
      },
    ],
  },

  {
    key: 'command',
    where: 'worker',
    executesStudentCode: true,
    verified: true,
    label: L('دستور دلخواه', 'Custom command'),
    description: L(
      'هر دستوری را اجرا می‌کند و خروجی آن را به‌صورت JUnit XML یا TAP می‌خواند. برای زبان‌ها و ابزارهایی که داور اختصاصی ندارند.',
      'Runs any command and reads its JUnit XML or TAP output. For toolchains without a dedicated judge.',
    ),
    fields: [
      {
        name: 'bundleAsset',
        type: 'asset',
        required: false,
        purpose: 'judge-bundle',
        label: L('بستهٔ تست (zip)', 'Test bundle (zip)'),
      },
      {
        name: 'command',
        type: 'string',
        required: true,
        default: 'npm test',
        label: L('دستور', 'Command'),
        help: L(
          'در پوشهٔ پروژهٔ دانشجو اجرا می‌شود، بدون دسترسی به شبکه.',
          "Run in the student's project directory, with no network access.",
        ),
      },
      {
        name: 'reportFormat',
        type: 'select',
        required: true,
        default: 'junit',
        options: [
          { value: 'junit', label: L('JUnit XML', 'JUnit XML') },
          { value: 'tap', label: L('TAP', 'TAP') },
          { value: 'exit-code', label: L('فقط کد خروج', 'Exit code only') },
        ],
        label: L('قالب گزارش', 'Report format'),
      },
      {
        name: 'reportPath',
        type: 'string',
        required: false,
        default: 'report.xml',
        label: L('مسیر فایل گزارش', 'Report file path'),
      },
      {
        name: 'timeoutMs',
        type: 'number',
        required: false,
        default: 120_000,
        min: 5_000,
        max: 900_000,
        label: L('مهلت اجرا (ms)', 'Timeout (ms)'),
      },
    ],
  },
];

const BY_KEY = new Map(JUDGES.map((judge) => [judge.key, Object.freeze(judge)]));

function getJudge(key) {
  return BY_KEY.get(String(key || '')) || null;
}

function listJudges() {
  return JUDGES.map((judge) => judge.key);
}

function workerJudges() {
  return JUDGES.filter((judge) => judge.where === 'worker').map((judge) => judge.key);
}

function needsWorker(key) {
  return getJudge(key)?.where === 'worker';
}

function catalogue() {
  return JUDGES.map((judge) => ({
    key: judge.key,
    where: judge.where,
    executesStudentCode: judge.executesStudentCode,
    verified: judge.verified,
    label: judge.label,
    description: judge.description,
    fields: judge.fields,
  }));
}

function validateJudgeConfig(judgeKey, rawConfig = {}) {
  const judge = getJudge(judgeKey);
  if (!judge) {
    return { config: {}, errors: [{ field: 'judge', message: `"${judgeKey}" is not a judge.` }] };
  }

  const config = {};
  const errors = [];

  for (const field of judge.fields) {
    const value = rawConfig[field.name];

    if (value === undefined || value === '' || value === null) {
      if (field.required) {
        errors.push({ field: field.name, message: `"${field.name}" is required for the ${judge.key} judge.` });
      } else if (field.default !== undefined) {
        config[field.name] = field.default;
      }
      continue;
    }

    switch (field.type) {
      case 'number': {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) {
          errors.push({ field: field.name, message: `"${field.name}" must be a number.` });
        } else if (field.min !== undefined && parsed < field.min) {
          errors.push({ field: field.name, message: `"${field.name}" must be at least ${field.min}.` });
        } else if (field.max !== undefined && parsed > field.max) {
          errors.push({ field: field.name, message: `"${field.name}" must be at most ${field.max}.` });
        } else {
          config[field.name] = parsed;
        }
        break;
      }
      case 'select': {
        const allowed = (field.options || []).map((option) => option.value);
        if (!allowed.includes(value)) {
          errors.push({ field: field.name, message: `"${field.name}" must be one of: ${allowed.join(', ')}.` });
        } else {
          config[field.name] = value;
        }
        break;
      }
      case 'boolean':
        config[field.name] = value === true || value === 'true' || value === 1 || value === '1';
        break;
      case 'asset':
        config[field.name] = String(value);
        break;
      default:
        config[field.name] = String(value).slice(0, 2000);
    }
  }

  return { config, errors };
}

module.exports = {
  JUDGES,
  getJudge,
  listJudges,
  workerJudges,
  needsWorker,
  catalogue,
  validateJudgeConfig,
};
