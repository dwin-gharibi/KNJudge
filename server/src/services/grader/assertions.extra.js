'use strict';

const {
  field, L, COMPARISON_OPTIONS,
  requireString, optionalString, optionalNumber, optionalBoolean,
  requireEnum, requireStringArray, validateSelector,
  compilePattern, safeTest, compareText, describeComparison, clip,
  AssertionConfigError,
} = require('./assertion-helpers');

const { queryAll, queryFirst } = require('../../lib/selector/query');

const NUMERIC_COMPARISONS = [
  { value: 'equals', label: L('برابر', 'equals') },
  { value: 'at-least', label: L('حداقل', 'at least') },
  { value: 'at-most', label: L('حداکثر', 'at most') },
  { value: 'less-than', label: L('کمتر از', 'less than') },
  { value: 'greater-than', label: L('بیشتر از', 'greater than') },
];

function compareNumbers(actual, mode, expected) {
  switch (mode) {
    case 'at-least': return actual >= expected;
    case 'at-most': return actual <= expected;
    case 'less-than': return actual < expected;
    case 'greater-than': return actual > expected;
    default: return actual === expected;
  }
}

const describeNumeric = (mode, value) => {
  const words = {
    equals: 'exactly', 'at-least': 'at least', 'at-most': 'at most',
    'less-than': 'fewer than', 'greater-than': 'more than',
  };
  return `${words[mode] || 'exactly'} ${value}`;
};

function countAssertion({
  kind, group, mode = 'static', label, description, fields = [],
  validate: extraValidate, count, subject,
}) {
  return {
    kind,
    mode,
    group,
    label,
    description,
    fields: [
      ...fields,
      field.select('comparison', NUMERIC_COMPARISONS, {
        label: L('نوع مقایسه', 'Comparison'), default: 'at-least',
      }),
      field.number('count', {
        required: true, label: L('مقدار', 'Value'), default: 1, min: 0, max: 100_000,
      }),
    ],
    validate(config) {
      const base = {
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 100_000 }),
      };
      return extraValidate ? { ...extraValidate(config), ...base } : base;
    },
    describe(config) {
      return `${subject(config)} is ${describeNumeric(config.comparison, config.count)}`;
    },
    evaluate(config, ctx) {
      const { value, evidence = [] } = count(config, ctx);
      return {
        passed: compareNumbers(value, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${value}`,
        evidence: evidence.slice(0, 8),
      };
    },
  };
}

function booleanAssertion({
  kind, group, mode = 'static', label, description, fields = [],
  validate: extraValidate, check,
}) {
  return {
    kind,
    mode,
    group,
    label,
    description,
    fields,
    validate(config) {
      return extraValidate ? extraValidate(config) : {};
    },
    describe(config) {
      return check.describe(config);
    },
    evaluate(config, ctx) {
      const outcome = check.run(config, ctx);
      return {
        passed: outcome.passed,
        expected: check.describe(config),
        actual: outcome.actual,
        evidence: (outcome.evidence || []).slice(0, 8),
      };
    },
  };
}

const allElements = (ctx) => [...ctx.document.descendants()].filter((node) => node.type === 'element');
const show = (element) => clip(element.describe ? element.describe() : String(element), 160);

const HTML_ASSERTIONS = [
  countAssertion({
    kind: 'html.element-total',
    group: 'html',
    label: L('تعداد کل عناصر', 'Total element count'),
    description: L(
      'تعداد کل عناصر سند را می‌شمارد — برای محدود کردن پیچیدگی نشانه‌گذاری.',
      'Counts every element in the document — useful for bounding markup complexity.',
    ),
    subject: () => 'the number of elements in the document',
    count: (config, ctx) => ({ value: allElements(ctx).length }),
  }),

  countAssertion({
    kind: 'html.nesting-depth',
    group: 'html',
    label: L('عمق تودرتویی', 'Nesting depth'),
    description: L(
      'بیشترین عمق تودرتویی عناصر. نشانه‌گذاری بیش از حد تودرتو معمولاً نشانهٔ ساختار نادرست است.',
      'The deepest element nesting. Excessively nested markup usually means the structure is wrong.',
    ),
    subject: () => 'the deepest element nesting',
    count: (config, ctx) => {
      let deepest = 0;
      let deepestElement = null;
      for (const element of allElements(ctx)) {
        const depth = [...element.ancestors()].length;
        if (depth > deepest) { deepest = depth; deepestElement = element; }
      }
      return { value: deepest, evidence: deepestElement ? [show(deepestElement)] : [] };
    },
  }),

  booleanAssertion({
    kind: 'html.unique-ids',
    group: 'html',
    label: L('یکتا بودن شناسه‌ها', 'IDs are unique'),
    description: L(
      'بررسی می‌کند هیچ شناسه‌ای دوبار در سند تکرار نشده باشد.',
      'Checks that no id appears twice in the document.',
    ),
    check: {
      describe: () => 'every id in the document is unique',
      run(config, ctx) {
        const seen = new Map();
        const duplicates = [];
        for (const element of allElements(ctx)) {
          const id = element.getAttribute?.('id');
          if (!id) continue;
          if (seen.has(id)) duplicates.push(id);
          else seen.set(id, element);
        }
        const unique = [...new Set(duplicates)];
        return {
          passed: unique.length === 0,
          actual: unique.length === 0
            ? `${seen.size} unique id(s)`
            : `repeated: ${unique.slice(0, 6).join(', ')}`,
          evidence: unique.slice(0, 6).map((id) => `#${id} appears more than once`),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'html.heading-order',
    group: 'html',
    label: L('ترتیب درست عنوان‌ها', 'Heading levels are in order'),
    description: L(
      'بررسی می‌کند سطح عنوان‌ها بیش از یک پله پرش نکند (مثلاً h2 بعد از h4).',
      'Checks that heading levels never skip a step (an h4 straight after an h2).',
    ),
    check: {
      describe: () => 'heading levels descend without skipping a level',
      run(config, ctx) {
        const headings = allElements(ctx)
          .filter((element) => /^h[1-6]$/.test(element.tagName))
          .map((element) => ({ level: Number(element.tagName[1]), element }));

        const skips = [];
        let previous = 0;
        for (const heading of headings) {
          if (previous > 0 && heading.level > previous + 1) {
            skips.push(`h${previous} → h${heading.level}`);
          }
          previous = heading.level;
        }

        return {
          passed: skips.length === 0,
          actual: headings.length === 0
            ? 'the document has no headings'
            : skips.length === 0
              ? `${headings.length} heading(s), in order`
              : `skipped: ${skips.join(', ')}`,
          evidence: skips,
        };
      },
    },
  }),

  {
    kind: 'html.semantic-elements',
    mode: 'static',
    group: 'html',
    label: L('استفاده از عناصر معنایی', 'Uses semantic elements'),
    description: L(
      'بررسی می‌کند از عناصر معنایی HTML5 استفاده شده باشد، نه فقط div و span.',
      'Checks that semantic HTML5 elements are used, rather than only div and span.',
    ),
    fields: [
      field.stringList('elements', {
        required: true,
        label: L('عناصر مورد نیاز', 'Required elements'),
        default: ['header', 'main', 'footer'],
        options: ['header', 'nav', 'main', 'article', 'section', 'aside', 'footer', 'figure', 'figcaption', 'time', 'mark']
          .map((tag) => ({ value: tag, label: L(tag, tag) })),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه', 'all of them') },
        { value: 'any', label: L('حداقل یکی', 'at least one') },
      ], { label: L('حالت', 'Mode'), default: 'all' }),
    ],
    validate(config) {
      return {
        elements: requireStringArray(config, 'elements', { min: 1, max: 20, itemMax: 40 })
          .map((tag) => tag.toLowerCase()),
        mode: requireEnum(config, 'mode', ['all', 'any'], 'all'),
      };
    },
    describe(config) {
      return `the document uses ${config.mode === 'all' ? 'all of' : 'at least one of'}: ${config.elements.join(', ')}`;
    },
    evaluate(config, ctx) {
      const present = new Set(allElements(ctx).map((element) => element.tagName));
      const found = config.elements.filter((tag) => present.has(tag));
      const missing = config.elements.filter((tag) => !present.has(tag));

      return {
        passed: config.mode === 'all' ? missing.length === 0 : found.length > 0,
        expected: this.describe(config),
        actual: found.length === 0 ? 'none of them are present' : `found: ${found.join(', ')}`,
        evidence: missing.length > 0 ? [`missing: ${missing.join(', ')}`] : [],
      };
    },
  },

  {
    kind: 'html.no-inline-style',
    mode: 'static',
    group: 'html',
    label: L('نبود style درون‌خطی', 'No inline style attributes'),
    description: L(
      'استفاده از ویژگی style روی عناصر را ممنوع می‌کند تا سبک‌دهی در CSS بماند.',
      'Forbids the style attribute on elements, keeping presentation in the stylesheet.',
    ),
    fields: [
      field.number('allowance', {
        label: L('تعداد مجاز', 'Permitted count'), default: 0, min: 0, max: 50,
      }),
    ],
    validate(config) {
      return { allowance: optionalNumber(config, 'allowance', 0, { min: 0, max: 50 }) };
    },
    describe(config) {
      return config.allowance === 0
        ? 'no element carries an inline style attribute'
        : `at most ${config.allowance} element(s) carry an inline style attribute`;
    },
    evaluate(config, ctx) {
      const offenders = allElements(ctx).filter((element) => element.hasAttribute?.('style'));
      return {
        passed: offenders.length <= config.allowance,
        expected: this.describe(config),
        actual: `${offenders.length} element(s) have a style attribute`,
        evidence: offenders.slice(0, 6).map(show),
      };
    },
  },

  {
    kind: 'html.element-order',
    mode: 'static',
    group: 'html',
    label: L('ترتیب عناصر', 'Element order'),
    description: L(
      'بررسی می‌کند یک عنصر پیش از عنصر دیگری در سند بیاید.',
      'Checks that one element appears before another in document order.',
    ),
    fields: [
      field.selector('firstSelector', { label: L('انتخابگر اول', 'First selector') }),
      field.selector('secondSelector', { label: L('انتخابگر دوم', 'Second selector') }),
    ],
    validate(config) {
      return {
        firstSelector: validateSelector(config, 'firstSelector'),
        secondSelector: validateSelector(config, 'secondSelector'),
      };
    },
    describe(config) {
      return `${config.firstSelector} appears before ${config.secondSelector}`;
    },
    evaluate(config, ctx) {
      const order = allElements(ctx);
      const first = queryFirst(ctx.document, config.firstSelector);
      const second = queryFirst(ctx.document, config.secondSelector);

      if (!first || !second) {
        return {
          passed: false,
          expected: this.describe(config),
          actual: !first
            ? `nothing matches ${config.firstSelector}`
            : `nothing matches ${config.secondSelector}`,
        };
      }

      const firstIndex = order.indexOf(first);
      const secondIndex = order.indexOf(second);
      return {
        passed: firstIndex < secondIndex,
        expected: this.describe(config),
        actual: firstIndex < secondIndex
          ? 'they are in that order'
          : `${config.secondSelector} comes first`,
        evidence: [show(first), show(second)],
      };
    },
  },

  {
    kind: 'html.table-structure',
    mode: 'static',
    group: 'html',
    label: L('ساختار جدول', 'Table structure'),
    description: L(
      'بررسی می‌کند جدول سرستون (th)، بخش‌بندی (thead/tbody) و در صورت نیاز caption داشته باشد.',
      'Checks a table has header cells, a thead/tbody split, and optionally a caption.',
    ),
    fields: [
      field.selector('selector', { required: false, label: L('انتخابگر جدول', 'Table selector') }),
      field.stringList('requires', {
        required: true,
        label: L('موارد لازم', 'Required parts'),
        default: ['th', 'thead', 'tbody'],
        options: [
          { value: 'th', label: L('سلول سرستون', 'header cells') },
          { value: 'thead', label: L('بخش سر', 'thead') },
          { value: 'tbody', label: L('بدنه', 'tbody') },
          { value: 'caption', label: L('عنوان جدول', 'caption') },
          { value: 'scope', label: L('ویژگی scope روی th', 'scope on header cells') },
        ],
      }),
    ],
    validate(config) {
      return {
        selector: optionalString(config, 'selector', 'table', 200) || 'table',
        requires: requireStringArray(config, 'requires', { min: 1, max: 5, itemMax: 20 }),
      };
    },
    describe(config) {
      return `the table has: ${config.requires.join(', ')}`;
    },
    evaluate(config, ctx) {
      const table = queryFirst(ctx.document, config.selector);
      if (!table) {
        return {
          passed: false,
          expected: this.describe(config),
          actual: `nothing matches ${config.selector}`,
        };
      }

      const descendants = [...table.descendants()].filter((node) => node.type === 'element');
      const has = (tag) => descendants.some((element) => element.tagName === tag);

      const missing = config.requires.filter((requirement) => {
        if (requirement === 'scope') {
          const headers = descendants.filter((element) => element.tagName === 'th');
          return headers.length === 0 || !headers.every((header) => header.hasAttribute('scope'));
        }
        return !has(requirement);
      });

      return {
        passed: missing.length === 0,
        expected: this.describe(config),
        actual: missing.length === 0 ? 'all present' : `missing: ${missing.join(', ')}`,
        evidence: [show(table)],
      };
    },
  },

  {
    kind: 'html.meta-tag',
    mode: 'static',
    group: 'html',
    label: L('متاتگ', 'Meta tag'),
    description: L(
      'وجود و مقدار یک متاتگ مشخص را بررسی می‌کند (viewport، description، og:* و ...).',
      'Checks a named meta tag exists, and optionally what its content is.',
    ),
    fields: [
      field.text('name', {
        required: true, label: L('نام متاتگ', 'Meta name'), default: 'viewport',
        placeholder: 'viewport | description | og:title',
      }),
      field.select('comparison', COMPARISON_OPTIONS, {
        required: false, label: L('نوع بررسی محتوا', 'Content comparison'), default: 'non-empty',
      }),
      field.text('value', { label: L('مقدار مورد انتظار', 'Expected content') }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'comparison', COMPARISON_OPTIONS.map((o) => o.value), 'non-empty');
      const value = optionalString(config, 'value', '');
      if (mode !== 'non-empty' && !value) {
        throw new AssertionConfigError('"value" is required unless the comparison is "non-empty".', 'value');
      }
      if (mode === 'matches') compilePattern(value);
      return { name: requireString(config, 'name', { max: 80 }), comparison: mode, value };
    },
    describe(config) {
      return `<meta name="${config.name}"> content ${describeComparison(config.comparison, config.value)}`;
    },
    evaluate(config, ctx) {
      const tag = queryAll(ctx.document, 'meta').find((element) => (
        element.getAttribute('name') === config.name
        || element.getAttribute('property') === config.name
        || element.getAttribute('http-equiv') === config.name
      ));

      if (!tag) {
        return {
          passed: false,
          expected: this.describe(config),
          actual: `there is no meta tag named "${config.name}"`,
        };
      }

      const content = tag.getAttribute('content') || '';
      return {
        passed: compareText(content, { mode: config.comparison, value: config.value }),
        expected: this.describe(config),
        actual: content ? `content="${clip(content, 120)}"` : 'the tag has no content attribute',
        evidence: [show(tag)],
      };
    },
  },

  countAssertion({
    kind: 'html.comment-count',
    group: 'html',
    label: L('تعداد توضیحات', 'Comment count'),
    description: L(
      'تعداد کامنت‌های HTML را می‌شمارد — برای تشویق به مستندسازی یا جلوگیری از کد مرده.',
      'Counts HTML comments — to encourage documentation, or to discourage dead markup.',
    ),
    subject: () => 'the number of HTML comments',
    count: (config, ctx) => {
      const comments = [...ctx.document.descendants()].filter((node) => node.type === 'comment');
      return { value: comments.length, evidence: comments.slice(0, 4).map((node) => clip(node.data || '', 80)) };
    },
  }),
];

const CSS_ASSERTIONS = [
  {
    kind: 'css.variable-defined',
    mode: 'static',
    group: 'css',
    label: L('تعریف متغیر CSS', 'CSS custom property is defined'),
    description: L(
      'بررسی می‌کند یک متغیر CSS (مثل --brand) تعریف شده باشد.',
      'Checks that a CSS custom property such as --brand is defined.',
    ),
    fields: [
      field.text('property', {
        required: true, label: L('نام متغیر', 'Property name'), placeholder: '--brand',
      }),
      field.selector('selector', { required: false, label: L('انتخابگر', 'Selector') }),
    ],
    validate(config) {
      let property = requireString(config, 'property', { max: 120 }).trim();
      if (!property.startsWith('--')) property = `--${property.replace(/^-+/, '')}`;
      return { property, selector: optionalString(config, 'selector', ':root', 200) || ':root' };
    },
    describe(config) {
      return `${config.property} is defined on ${config.selector}`;
    },
    evaluate(config, ctx) {
      const value = ctx.stylesheet.valueOf(config.selector, config.property);
      const anywhere = value == null
        ? ctx.stylesheet.allSelectors().find((selector) => (
          ctx.stylesheet.valueOf(selector, config.property) != null
        ))
        : null;

      const found = value != null ? value
        : anywhere ? ctx.stylesheet.valueOf(anywhere, config.property)
          : null;

      return {
        passed: found != null,
        expected: this.describe(config),
        actual: found == null
          ? `${config.property} is not defined anywhere`
          : `${config.property}: ${clip(found, 80)}${anywhere ? ` (on ${anywhere})` : ''}`,
      };
    },
  },

  {
    kind: 'css.variable-used',
    mode: 'static',
    group: 'css',
    label: L('استفاده از متغیر CSS', 'CSS custom property is used'),
    description: L(
      'بررسی می‌کند از var(--x) در شیوه‌نامه استفاده شده باشد، نه مقدار ثابت.',
      'Checks that var(--x) is actually used, rather than a hard-coded value.',
    ),
    fields: [
      field.text('property', { required: true, label: L('نام متغیر', 'Property name'), placeholder: '--brand' }),
      field.number('minUses', { label: L('حداقل تعداد استفاده', 'Minimum uses'), default: 1, min: 1, max: 100 }),
    ],
    validate(config) {
      let property = requireString(config, 'property', { max: 120 }).trim();
      if (!property.startsWith('--')) property = `--${property.replace(/^-+/, '')}`;
      return { property, minUses: optionalNumber(config, 'minUses', 1, { min: 1, max: 100 }) };
    },
    describe(config) {
      return `var(${config.property}) is used at least ${config.minUses} time(s)`;
    },
    evaluate(config, ctx) {
      const pattern = compilePattern(`var\\(\\s*${config.property.replace(/[-[\]{}()*+?.,\\^$|#]/g, '\\$&')}\\b`, 'g');
      const uses = (ctx.css.match(pattern) || []).length;
      return {
        passed: uses >= config.minUses,
        expected: this.describe(config),
        actual: `used ${uses} time(s)`,
      };
    },
  },

  {
    kind: 'css.layout-mode',
    mode: 'static',
    group: 'css',
    label: L('نوع چیدمان', 'Layout mode'),
    description: L(
      'بررسی می‌کند یک عنصر با Flexbox یا Grid چیده شده باشد، همراه با ویژگی‌های مرتبط.',
      'Checks an element is laid out with Flexbox or Grid, and that the related properties are set.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر', 'Selector') }),
      field.select('layout', [
        { value: 'flex', label: L('Flexbox', 'Flexbox') },
        { value: 'grid', label: L('Grid', 'Grid') },
      ], { label: L('چیدمان', 'Layout'), default: 'flex' }),
      field.stringList('requires', {
        label: L('ویژگی‌های لازم', 'Required properties'),
        default: [],
        options: ['gap', 'justify-content', 'align-items', 'flex-direction', 'flex-wrap',
          'grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'place-items']
          .map((property) => ({ value: property, label: L(property, property) })),
      }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config, 'selector'),
        layout: requireEnum(config, 'layout', ['flex', 'grid'], 'flex'),
        requires: config.requires === undefined
          ? []
          : requireStringArray(config, 'requires', { min: 0, max: 12, itemMax: 60 }),
      };
    },
    describe(config) {
      const extras = config.requires.length > 0 ? `, with ${config.requires.join(', ')}` : '';
      return `${config.selector} uses ${config.layout}${extras}`;
    },
    evaluate(config, ctx) {
      const display = ctx.stylesheet.valueOf(config.selector, 'display');
      const usesLayout = display != null && new RegExp(`\\b(inline-)?${config.layout}\\b`).test(display);

      const missing = config.requires.filter((property) => (
        ctx.stylesheet.valueOf(config.selector, property) === undefined
      ));

      return {
        passed: usesLayout && missing.length === 0,
        expected: this.describe(config),
        actual: !usesLayout
          ? (display == null
            ? `${config.selector} sets no display property`
            : `display: ${display}`)
          : missing.length > 0
            ? `laid out with ${config.layout}, but missing: ${missing.join(', ')}`
            : `display: ${display}`,
      };
    },
  },

  {
    kind: 'css.no-important',
    mode: 'static',
    group: 'css',
    label: L('بدون !important', 'No !important'),
    description: L(
      'استفاده از !important را محدود می‌کند؛ نشانهٔ مشکل در ویژگی‌مندی انتخابگرهاست.',
      'Limits !important, which is almost always a sign that specificity has gone wrong.',
    ),
    fields: [
      field.number('allowance', { label: L('تعداد مجاز', 'Permitted count'), default: 0, min: 0, max: 50 }),
    ],
    validate(config) {
      return { allowance: optionalNumber(config, 'allowance', 0, { min: 0, max: 50 }) };
    },
    describe(config) {
      return config.allowance === 0
        ? '!important is never used'
        : `!important is used at most ${config.allowance} time(s)`;
    },
    evaluate(config, ctx) {
      const uses = (ctx.css.match(/!\s*important/gi) || []).length;
      return {
        passed: uses <= config.allowance,
        expected: this.describe(config),
        actual: `used ${uses} time(s)`,
      };
    },
  },

  countAssertion({
    kind: 'css.rule-count',
    group: 'css',
    label: L('تعداد قواعد', 'Rule count'),
    description: L('تعداد قواعد شیوه‌نامه را می‌شمارد.', 'Counts the rules in the stylesheet.'),
    subject: () => 'the number of CSS rules',
    count: (config, ctx) => ({ value: ctx.stylesheet.allSelectors().length }),
  }),

  {
    kind: 'css.unit-usage',
    mode: 'static',
    group: 'css',
    label: L('واحدهای مجاز', 'Permitted units'),
    description: L(
      'بررسی می‌کند از واحدهای نسبی (rem، em، %) استفاده شود و واحدهای ممنوع به کار نروند.',
      'Checks that relative units are used, and that forbidden ones are not.',
    ),
    fields: [
      field.stringList('forbidden', {
        label: L('واحدهای ممنوع', 'Forbidden units'),
        default: [],
        options: ['px', 'pt', 'cm', 'in', 'vw', 'vh'].map((unit) => ({ value: unit, label: L(unit, unit) })),
      }),
      field.stringList('required', {
        label: L('واحدهای لازم', 'Required units'),
        default: [],
        options: ['rem', 'em', '%', 'fr', 'ch', 'vmin'].map((unit) => ({ value: unit, label: L(unit, unit) })),
      }),
      field.number('allowance', { label: L('تعداد مجاز خطا', 'Permitted violations'), default: 0, min: 0, max: 200 }),
    ],
    validate(config) {
      const forbidden = config.forbidden === undefined ? [] : requireStringArray(config, 'forbidden', { min: 0, max: 12, itemMax: 8 });
      const required = config.required === undefined ? [] : requireStringArray(config, 'required', { min: 0, max: 12, itemMax: 8 });
      if (forbidden.length === 0 && required.length === 0) {
        throw new AssertionConfigError('Name at least one forbidden or required unit.', 'forbidden');
      }
      return { forbidden, required, allowance: optionalNumber(config, 'allowance', 0, { min: 0, max: 200 }) };
    },
    describe(config) {
      const parts = [];
      if (config.required.length > 0) parts.push(`uses ${config.required.join(', ')}`);
      if (config.forbidden.length > 0) parts.push(`avoids ${config.forbidden.join(', ')}`);
      return `the stylesheet ${parts.join(' and ')}`;
    },
    evaluate(config, ctx) {
      const countUnit = (unit) => {
        const escaped = unit.replace(/[%]/g, '\\%');
        return (ctx.css.match(new RegExp(`\\d\\s*${escaped}\\b`, 'g')) || []).length;
      };

      const violations = config.forbidden
        .map((unit) => ({ unit, uses: countUnit(unit) }))
        .filter((entry) => entry.uses > 0);
      const totalViolations = violations.reduce((total, entry) => total + entry.uses, 0);

      const missing = config.required.filter((unit) => countUnit(unit) === 0);

      return {
        passed: totalViolations <= config.allowance && missing.length === 0,
        expected: this.describe(config),
        actual: [
          violations.length > 0 ? `forbidden: ${violations.map((v) => `${v.uses}× ${v.unit}`).join(', ')}` : '',
          missing.length > 0 ? `never used: ${missing.join(', ')}` : '',
        ].filter(Boolean).join('; ') || 'all unit rules satisfied',
      };
    },
  },

  {
    kind: 'css.at-rule',
    mode: 'static',
    group: 'css',
    label: L('قاعدهٔ @', 'At-rule'),
    description: L(
      'وجود قواعد @ مانند @media، @supports، @keyframes، @font-face یا @container را بررسی می‌کند.',
      'Checks for at-rules such as @media, @supports, @keyframes, @font-face or @container.',
    ),
    fields: [
      field.select('rule', [
        'media', 'supports', 'keyframes', 'font-face', 'container', 'layer', 'import', 'property',
      ].map((rule) => ({ value: rule, label: L(`@${rule}`, `@${rule}`) })), {
        label: L('قاعده', 'At-rule'), default: 'media',
      }),
      field.number('minCount', { label: L('حداقل تعداد', 'Minimum count'), default: 1, min: 0, max: 100 }),
    ],
    validate(config) {
      return {
        rule: requireEnum(config, 'rule',
          ['media', 'supports', 'keyframes', 'font-face', 'container', 'layer', 'import', 'property'], 'media'),
        minCount: optionalNumber(config, 'minCount', 1, { min: 0, max: 100 }),
      };
    },
    describe(config) {
      return `the stylesheet has at least ${config.minCount} @${config.rule} rule(s)`;
    },
    evaluate(config, ctx) {
      const pattern = new RegExp(`@${config.rule}\\b`, 'gi');
      const count = (ctx.css.match(pattern) || []).length;
      return {
        passed: count >= config.minCount,
        expected: this.describe(config),
        actual: `found ${count}`,
      };
    },
  },

  {
    kind: 'css.transition',
    mode: 'static',
    group: 'css',
    label: L('انتقال یا انیمیشن', 'Transition or animation'),
    description: L(
      'بررسی می‌کند برای یک عنصر transition یا animation تعریف شده باشد.',
      'Checks that an element defines a transition or an animation.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر', 'Selector') }),
      field.select('kind', [
        { value: 'either', label: L('هرکدام', 'either') },
        { value: 'transition', label: L('transition', 'transition') },
        { value: 'animation', label: L('animation', 'animation') },
      ], { label: L('نوع', 'Kind'), default: 'either' }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config, 'selector'),
        kind: requireEnum(config, 'kind', ['either', 'transition', 'animation'], 'either'),
      };
    },
    describe(config) {
      return config.kind === 'either'
        ? `${config.selector} defines a transition or an animation`
        : `${config.selector} defines a ${config.kind}`;
    },
    evaluate(config, ctx) {
      const transition = ctx.stylesheet.valueOf(config.selector, 'transition')
        ?? ctx.stylesheet.valueOf(config.selector, 'transition-property');
      const animation = ctx.stylesheet.valueOf(config.selector, 'animation')
        ?? ctx.stylesheet.valueOf(config.selector, 'animation-name');

      const passed = config.kind === 'transition' ? transition != null
        : config.kind === 'animation' ? animation != null
          : transition != null || animation != null;

      return {
        passed,
        expected: this.describe(config),
        actual: [
          transition != null ? `transition: ${clip(transition, 60)}` : '',
          animation != null ? `animation: ${clip(animation, 60)}` : '',
        ].filter(Boolean).join('; ') || 'neither is defined',
      };
    },
  },

  {
    kind: 'css.selector-count',
    mode: 'static',
    group: 'css',
    label: L('تعداد انتخابگرهای منطبق', 'Matching selector count'),
    description: L(
      'تعداد قواعدی را می‌شمارد که با یک الگو مطابقت دارند — مثلاً چند قاعده برای .card تعریف شده.',
      'Counts how many rules match a pattern — how many rules target .card, for instance.',
    ),
    fields: [
      field.regex('pattern', { label: L('الگوی انتخابگر', 'Selector pattern') }),
      field.select('comparison', NUMERIC_COMPARISONS, { label: L('نوع مقایسه', 'Comparison'), default: 'at-least' }),
      field.number('count', { required: true, label: L('مقدار', 'Value'), default: 1, min: 0, max: 1000 }),
    ],
    validate(config) {
      const pattern = requireString(config, 'pattern', { max: 300 });
      compilePattern(pattern);
      return {
        pattern,
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 1000 }),
      };
    },
    describe(config) {
      return `${describeNumeric(config.comparison, config.count)} rule(s) match /${config.pattern}/`;
    },
    evaluate(config, ctx) {
      const regex = compilePattern(config.pattern);
      const matched = ctx.stylesheet.allSelectors()
        .filter((selector) => safeTest(regex, selector).result);
      return {
        passed: compareNumbers(matched.length, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${matched.length}`,
        evidence: matched.slice(0, 6),
      };
    },
  },
];

function languageFeature({ kind, label, description, pattern, flags = 'g', hint, count }) {
  return {
    kind,
    mode: 'static',
    group: 'js',
    label,
    description,
    fields: [
      field.select('comparison', NUMERIC_COMPARISONS, {
        label: L('نوع مقایسه', 'Comparison'), default: 'at-least',
      }),
      field.number('count', { required: true, label: L('تعداد', 'Count'), default: 1, min: 0, max: 1000 }),
    ],
    validate(config) {
      return {
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 1000 }),
      };
    },
    describe(config) {
      return `${hint} appears ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      const uses = count ? count(ctx) : ctx.js.countInCode(pattern, flags);
      return {
        passed: compareNumbers(uses, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${uses}`,
      };
    },
  };
}

const JS_ASSERTIONS = [
  languageFeature({
    kind: 'js.const-declarations',
    label: L('اعلان با const', 'const declarations'),
    description: L('تعداد اعلان‌های const را می‌شمارد.', 'Counts const declarations.'),
    pattern: '\\bconst\\s+[\\w{[]',
    hint: 'a const declaration',
  }),
  languageFeature({
    kind: 'js.no-var',
    label: L('بدون var', 'No var'),
    description: L(
      'استفاده از var را محدود می‌کند؛ let و const دامنهٔ بلوکی دارند.',
      'Limits var, since let and const are block-scoped.',
    ),
    pattern: '\\bvar\\s+[\\w{[]',
    hint: 'a var declaration',
  }),
  languageFeature({
    kind: 'js.arrow-functions',
    label: L('تابع پیکانی', 'Arrow functions'),
    description: L('تعداد توابع پیکانی را می‌شمارد.', 'Counts arrow functions.'),
    pattern: '=>',
    hint: 'an arrow function',
  }),
  languageFeature({
    kind: 'js.template-literals',
    label: L('رشتهٔ قالبی', 'Template literals'),
    description: L('استفاده از رشته‌های قالبی را بررسی می‌کند.', 'Checks for template literals.'),
    pattern: '`',
    count: (ctx) => ctx.js.templateLiteralCount(),
    hint: 'a template literal',
  }),
  languageFeature({
    kind: 'js.destructuring',
    label: L('واسازی', 'Destructuring'),
    description: L('تعداد واسازی‌ها را می‌شمارد.', 'Counts destructuring assignments.'),
    pattern: '(?:const|let|var)\\s*[{[]',
    hint: 'a destructuring assignment',
  }),
  languageFeature({
    kind: 'js.spread',
    label: L('عملگر گسترش', 'Spread / rest'),
    description: L('استفاده از ... را بررسی می‌کند.', 'Checks for the spread and rest syntax.'),
    pattern: '\\.\\.\\.',
    hint: 'the spread or rest syntax',
  }),
  languageFeature({
    kind: 'js.async-await',
    label: L('async/await', 'async / await'),
    description: L('استفاده از async و await را بررسی می‌کند.', 'Checks for async and await.'),
    pattern: '\\b(?:async\\s|await\\s)',
    hint: 'async or await',
  }),
  languageFeature({
    kind: 'js.promises',
    label: L('Promise', 'Promises'),
    description: L('استفاده از Promise را بررسی می‌کند.', 'Checks for Promise usage.'),
    pattern: '\\b(?:new\\s+Promise|\\.then\\s*\\(|Promise\\.(?:all|race|resolve|reject|allSettled))',
    hint: 'a Promise',
  }),
  languageFeature({
    kind: 'js.strict-equality',
    label: L('مقایسهٔ سخت‌گیرانه', 'Strict equality'),
    description: L(
      'استفاده از === و !== را می‌شمارد. برای منع == از حالت «حداکثر ۰» روی js.loose-equality استفاده کنید.',
      'Counts === and !==. To forbid ==, use js.loose-equality with "at most 0".',
    ),
    pattern: '[!=]==',
    hint: 'a strict comparison',
  }),
  languageFeature({
    kind: 'js.loose-equality',
    label: L('مقایسهٔ سست', 'Loose equality'),
    description: L(
      'استفاده از == و != را می‌شمارد — معمولاً برای ممنوع کردن آن‌ها.',
      'Counts == and != — usually in order to forbid them.',
    ),
    pattern: '(?<![=!<>])[=!]=(?!=)',
    hint: 'a loose comparison',
  }),
  languageFeature({
    kind: 'js.optional-chaining',
    label: L('زنجیرهٔ اختیاری', 'Optional chaining'),
    description: L('استفاده از ?. را بررسی می‌کند.', 'Checks for optional chaining.'),
    pattern: '\\?\\.',
    hint: 'optional chaining',
  }),
  languageFeature({
    kind: 'js.nullish-coalescing',
    label: L('عملگر ??', 'Nullish coalescing'),
    description: L('استفاده از ?? را بررسی می‌کند.', 'Checks for the nullish coalescing operator.'),
    pattern: '\\?\\?',
    hint: 'nullish coalescing',
  }),
  languageFeature({
    kind: 'js.classes',
    label: L('کلاس', 'Classes'),
    description: L('تعداد کلاس‌ها را می‌شمارد.', 'Counts class declarations.'),
    pattern: '\\bclass\\s+\\w',
    hint: 'a class declaration',
  }),
  languageFeature({
    kind: 'js.modules',
    label: L('ماژول ES', 'ES modules'),
    description: L('استفاده از import/export را بررسی می‌کند.', 'Checks for import and export.'),
    pattern: '\\b(?:import\\s|export\\s|export\\s*\\{)',
    hint: 'an import or export',
  }),
  languageFeature({
    kind: 'js.error-handling',
    label: L('مدیریت خطا', 'Error handling'),
    description: L('استفاده از try/catch را بررسی می‌کند.', 'Checks for try/catch.'),
    pattern: '\\btry\\s*\\{',
    hint: 'a try/catch block',
  }),
  languageFeature({
    kind: 'js.no-console',
    label: L('بدون console', 'No console calls'),
    description: L(
      'فراخوانی console را محدود می‌کند — معمولاً برای کد نهایی.',
      'Limits console calls — usually for finished work.',
    ),
    pattern: '\\bconsole\\s*\\.',
    hint: 'a console call',
  }),
  languageFeature({
    kind: 'js.no-alert',
    label: L('بدون alert', 'No alert / confirm / prompt'),
    description: L(
      'استفاده از پنجره‌های مسدودکنندهٔ مرورگر را ممنوع می‌کند.',
      'Forbids the blocking browser dialogs.',
    ),
    pattern: '\\b(?:alert|confirm|prompt)\\s*\\(',
    hint: 'a blocking dialog',
  }),

  {
    kind: 'js.array-method',
    mode: 'static',
    group: 'js',
    label: L('متد آرایه', 'Array method'),
    description: L(
      'بررسی می‌کند از متدهای آرایه مانند map، filter و reduce استفاده شده باشد.',
      'Checks that array methods such as map, filter and reduce are used.',
    ),
    fields: [
      field.stringList('methods', {
        required: true,
        label: L('متدها', 'Methods'),
        default: ['map'],
        options: ['map', 'filter', 'reduce', 'forEach', 'find', 'some', 'every', 'sort',
          'flatMap', 'includes', 'slice', 'splice', 'concat', 'join', 'reverse']
          .map((method) => ({ value: method, label: L(method, method) })),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه', 'all of them') },
        { value: 'any', label: L('حداقل یکی', 'at least one') },
        { value: 'none', label: L('هیچ‌کدام', 'none of them') },
      ], { label: L('حالت', 'Mode'), default: 'all' }),
    ],
    validate(config) {
      return {
        methods: requireStringArray(config, 'methods', { min: 1, max: 20, itemMax: 40 }),
        mode: requireEnum(config, 'mode', ['all', 'any', 'none'], 'all'),
      };
    },
    describe(config) {
      const words = { all: 'all of', any: 'at least one of', none: 'none of' };
      return `the code uses ${words[config.mode]}: ${config.methods.map((m) => `.${m}()`).join(', ')}`;
    },
    evaluate(config, ctx) {
      const used = config.methods.filter((method) => (
        ctx.js.countInCode(`\\.\\s*${method}\\s*\\(`, 'g') > 0
      ));
      const missing = config.methods.filter((method) => !used.includes(method));

      const passed = config.mode === 'all' ? missing.length === 0
        : config.mode === 'any' ? used.length > 0
          : used.length === 0;

      return {
        passed,
        expected: this.describe(config),
        actual: used.length > 0 ? `uses: ${used.map((m) => `.${m}()`).join(', ')}` : 'uses none of them',
        evidence: missing.length > 0 && config.mode !== 'none' ? [`not used: ${missing.join(', ')}`] : [],
      };
    },
  },

  {
    kind: 'js.dom-query',
    mode: 'static',
    group: 'js',
    label: L('روش انتخاب عنصر', 'DOM query method'),
    description: L(
      'بررسی می‌کند کد از روش مشخصی برای انتخاب عناصر استفاده کند (مثلاً querySelector به‌جای getElementById).',
      'Checks which DOM query methods the code uses — querySelector rather than getElementById, say.',
    ),
    fields: [
      field.stringList('required', {
        label: L('روش‌های لازم', 'Required methods'),
        default: ['querySelector'],
        options: ['querySelector', 'querySelectorAll', 'getElementById', 'getElementsByClassName',
          'getElementsByTagName', 'closest', 'matches']
          .map((method) => ({ value: method, label: L(method, method) })),
      }),
      field.stringList('forbidden', {
        label: L('روش‌های ممنوع', 'Forbidden methods'),
        default: [],
        options: ['getElementById', 'getElementsByClassName', 'getElementsByTagName']
          .map((method) => ({ value: method, label: L(method, method) })),
      }),
    ],
    validate(config) {
      const required = config.required === undefined ? [] : requireStringArray(config, 'required', { min: 0, max: 12, itemMax: 40 });
      const forbidden = config.forbidden === undefined ? [] : requireStringArray(config, 'forbidden', { min: 0, max: 12, itemMax: 40 });
      if (required.length === 0 && forbidden.length === 0) {
        throw new AssertionConfigError('Name at least one required or forbidden method.', 'required');
      }
      return { required, forbidden };
    },
    describe(config) {
      const parts = [];
      if (config.required.length > 0) parts.push(`uses ${config.required.join(', ')}`);
      if (config.forbidden.length > 0) parts.push(`avoids ${config.forbidden.join(', ')}`);
      return `the code ${parts.join(' and ')}`;
    },
    evaluate(config, ctx) {
      const uses = (method) => ctx.js.countInCode(`\\b${method}\\s*\\(`, 'g') > 0;
      const missing = config.required.filter((method) => !uses(method));
      const violations = config.forbidden.filter(uses);

      return {
        passed: missing.length === 0 && violations.length === 0,
        expected: this.describe(config),
        actual: [
          missing.length > 0 ? `never uses: ${missing.join(', ')}` : '',
          violations.length > 0 ? `uses forbidden: ${violations.join(', ')}` : '',
        ].filter(Boolean).join('; ') || 'all query rules satisfied',
      };
    },
  },

  countAssertion({
    kind: 'js.comment-ratio',
    group: 'js',
    label: L('درصد توضیحات', 'Comment percentage'),
    description: L(
      'نسبت خطوط توضیح به کل خطوط را به درصد می‌سنجد.',
      'Measures comment lines as a percentage of all lines.',
    ),
    subject: () => 'the percentage of lines that are comments',
    count: (config, ctx) => {
      const metrics = ctx.js.metrics();
      const total = metrics.lines || 0;
      const comments = metrics.commentLines ?? 0;
      return { value: total === 0 ? 0 : Math.round((comments / total) * 100) };
    },
  }),
];

const A11Y_ASSERTIONS = [
  booleanAssertion({
    kind: 'a11y.image-alt',
    group: 'a11y',
    label: L('متن جایگزین تصاویر', 'Images have alt text'),
    description: L(
      'بررسی می‌کند همهٔ تصاویر ویژگی alt داشته باشند. تصویر تزئینی باید alt="" داشته باشد.',
      'Checks every image has an alt attribute. A decorative image should have alt="".',
    ),
    check: {
      describe: () => 'every <img> has an alt attribute',
      run(config, ctx) {
        const images = queryAll(ctx.document, 'img');
        const missing = images.filter((image) => !image.hasAttribute('alt'));
        return {
          passed: missing.length === 0,
          actual: images.length === 0
            ? 'the document has no images'
            : `${images.length - missing.length} of ${images.length} have alt text`,
          evidence: missing.map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.form-labels',
    group: 'a11y',
    label: L('برچسب فیلدهای فرم', 'Form fields are labelled'),
    description: L(
      'بررسی می‌کند هر ورودی برچسب داشته باشد — از طریق label[for]، aria-label یا aria-labelledby.',
      'Checks every input is labelled — by a label[for], aria-label or aria-labelledby.',
    ),
    check: {
      describe: () => 'every form field has an accessible label',
      run(config, ctx) {
        const fields = queryAll(ctx.document, 'input, select, textarea')
          .filter((element) => !['hidden', 'submit', 'button', 'reset'].includes(element.getAttribute('type')));

        const labelled = new Set(
          queryAll(ctx.document, 'label')
            .map((label) => label.getAttribute('for'))
            .filter(Boolean),
        );

        const unlabelled = fields.filter((element) => {
          if (element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')) return false;
          if (element.id && labelled.has(element.id)) return false;
          return ![...element.ancestors()].some((ancestor) => ancestor.tagName === 'label');
        });

        return {
          passed: unlabelled.length === 0,
          actual: fields.length === 0
            ? 'the document has no form fields'
            : `${fields.length - unlabelled.length} of ${fields.length} are labelled`,
          evidence: unlabelled.map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.document-language',
    group: 'a11y',
    label: L('زبان سند', 'Document language'),
    description: L(
      'بررسی می‌کند عنصر html ویژگی lang داشته باشد — برای صفحهٔ فارسی dir نیز بررسی می‌شود.',
      'Checks the html element declares a lang — and, for a Persian page, a dir.',
    ),
    fields: [
      field.text('expected', { label: L('زبان مورد انتظار', 'Expected language'), default: '' }),
      field.boolean('requireDir', { label: L('جهت هم لازم است', 'A dir attribute is also required'), default: false }),
    ],
    validate(config) {
      return {
        expected: optionalString(config, 'expected', '', 20).toLowerCase(),
        requireDir: optionalBoolean(config, 'requireDir', false),
      };
    },
    check: {
      describe: (config) => (config.expected
        ? `<html lang="${config.expected}">${config.requireDir ? ' with a dir attribute' : ''}`
        : `<html> declares a lang${config.requireDir ? ' and a dir' : ''}`),
      run(config, ctx) {
        const root = ctx.document.documentElement;
        const lang = (root?.getAttribute('lang') || '').toLowerCase();
        const dir = (root?.getAttribute('dir') || '').toLowerCase();

        const langOk = config.expected
          ? lang === config.expected || lang.startsWith(`${config.expected}-`)
          : lang.length > 0;
        const dirOk = !config.requireDir || dir.length > 0;

        return {
          passed: langOk && dirOk,
          actual: [
            lang ? `lang="${lang}"` : 'no lang attribute',
            config.requireDir ? (dir ? `dir="${dir}"` : 'no dir attribute') : '',
          ].filter(Boolean).join(', '),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.landmarks',
    group: 'a11y',
    label: L('نواحی نشانه', 'Landmark regions'),
    description: L(
      'بررسی می‌کند صفحه نواحی نشانه (main، nav، header، footer) داشته باشد و main یکتا باشد.',
      'Checks the page has landmark regions, and that there is exactly one main.',
    ),
    fields: [
      field.stringList('required', {
        label: L('نواحی لازم', 'Required landmarks'),
        default: ['main'],
        options: ['main', 'nav', 'header', 'footer', 'aside', 'search', 'form']
          .map((role) => ({ value: role, label: L(role, role) })),
      }),
    ],
    validate(config) {
      return {
        required: config.required === undefined
          ? ['main']
          : requireStringArray(config, 'required', { min: 1, max: 8, itemMax: 20 }),
      };
    },
    check: {
      describe: (config) => `the page provides these landmarks: ${config.required.join(', ')}`,
      run(config, ctx) {
        const missing = [];
        for (const landmark of config.required) {
          const byTag = queryAll(ctx.document, landmark).length;
          const byRole = allElements(ctx)
            .filter((element) => element.getAttribute?.('role') === landmark).length;
          if (byTag + byRole === 0) missing.push(landmark);
        }

        const mains = queryAll(ctx.document, 'main').length;
        const tooManyMains = config.required.includes('main') && mains > 1;

        return {
          passed: missing.length === 0 && !tooManyMains,
          actual: tooManyMains
            ? `the page has ${mains} <main> elements; there must be exactly one`
            : missing.length === 0 ? 'all present' : `missing: ${missing.join(', ')}`,
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.link-text',
    group: 'a11y',
    label: L('متن معنادار پیوندها', 'Links have meaningful text'),
    description: L(
      'پیوندهای بدون متن یا با متن مبهم مانند «اینجا» و «بیشتر» را پیدا می‌کند.',
      'Finds links with no text, or with uninformative text like "here" or "read more".',
    ),
    check: {
      describe: () => 'every link has text that describes where it goes',
      run(config, ctx) {
        const vague = /^(here|click here|read more|more|link|this|اینجا|بیشتر|کلیک کنید)$/i;
        const links = queryAll(ctx.document, 'a[href]');

        const bad = links.filter((link) => {
          if (link.hasAttribute('aria-label')) return false;
          const text = (link.textContent || '').trim();
          if (!text) {
            const image = queryFirst(link, 'img');
            return !(image && image.getAttribute('alt'));
          }
          return vague.test(text);
        });

        return {
          passed: bad.length === 0,
          actual: links.length === 0
            ? 'the document has no links'
            : bad.length === 0 ? `${links.length} link(s), all described` : `${bad.length} need better text`,
          evidence: bad.map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.button-name',
    group: 'a11y',
    label: L('نام دکمه‌ها', 'Buttons have an accessible name'),
    description: L(
      'دکمه‌های بدون متن و بدون aria-label را پیدا می‌کند — دکمهٔ فقط-آیکون رایج‌ترین مورد است.',
      'Finds buttons with neither text nor an aria-label — an icon-only button is the usual culprit.',
    ),
    check: {
      describe: () => 'every button has an accessible name',
      run(config, ctx) {
        const buttons = [
          ...queryAll(ctx.document, 'button'),
          ...queryAll(ctx.document, '[role="button"]'),
        ];

        const nameless = buttons.filter((button) => {
          if (button.hasAttribute('aria-label') || button.hasAttribute('aria-labelledby')) return false;
          if ((button.textContent || '').trim()) return false;
          if (button.hasAttribute('title')) return false;
          const image = queryFirst(button, 'img');
          return !(image && image.getAttribute('alt'));
        });

        return {
          passed: nameless.length === 0,
          actual: buttons.length === 0
            ? 'the document has no buttons'
            : `${buttons.length - nameless.length} of ${buttons.length} are named`,
          evidence: nameless.map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'a11y.no-positive-tabindex',
    group: 'a11y',
    label: L('بدون tabindex مثبت', 'No positive tabindex'),
    description: L(
      'tabindex بزرگ‌تر از صفر ترتیب طبیعی فوکوس را می‌شکند.',
      'A tabindex above zero breaks the natural focus order for everyone.',
    ),
    check: {
      describe: () => 'no element sets a tabindex above zero',
      run(config, ctx) {
        const offenders = allElements(ctx).filter((element) => {
          const value = Number.parseInt(element.getAttribute?.('tabindex'), 10);
          return Number.isFinite(value) && value > 0;
        });
        return {
          passed: offenders.length === 0,
          actual: offenders.length === 0 ? 'none found' : `${offenders.length} element(s) do`,
          evidence: offenders.map(show),
        };
      },
    },
  }),
];

const PERF_ASSERTIONS = [
  countAssertion({
    kind: 'perf.html-size',
    group: 'perf',
    label: L('حجم HTML (بایت)', 'HTML size (bytes)'),
    description: L('حجم نشانه‌گذاری را محدود می‌کند.', 'Bounds the size of the markup.'),
    subject: () => 'the HTML size in bytes',
    count: (config, ctx) => ({ value: Buffer.byteLength(ctx.sources.html || '', 'utf8') }),
  }),
  countAssertion({
    kind: 'perf.css-size',
    group: 'perf',
    label: L('حجم CSS (بایت)', 'CSS size (bytes)'),
    description: L('حجم شیوه‌نامه را محدود می‌کند.', 'Bounds the size of the stylesheet.'),
    subject: () => 'the CSS size in bytes',
    count: (config, ctx) => ({ value: Buffer.byteLength(ctx.css || '', 'utf8') }),
  }),
  countAssertion({
    kind: 'perf.js-size',
    group: 'perf',
    label: L('حجم JavaScript (بایت)', 'JavaScript size (bytes)'),
    description: L('حجم کد را محدود می‌کند.', 'Bounds the size of the script.'),
    subject: () => 'the JavaScript size in bytes',
    count: (config, ctx) => ({ value: Buffer.byteLength(ctx.javascript || '', 'utf8') }),
  }),
  countAssertion({
    kind: 'perf.dom-nodes',
    group: 'perf',
    label: L('تعداد گره‌های DOM', 'DOM node count'),
    description: L(
      'تعداد گره‌ها را محدود می‌کند — DOM بزرگ مستقیماً بر زمان رندر اثر می‌گذارد.',
      'Bounds the node count — a large DOM costs render time directly.',
    ),
    subject: () => 'the number of DOM nodes',
    count: (config, ctx) => ({ value: [...ctx.document.descendants()].length }),
  }),
  booleanAssertion({
    kind: 'perf.image-dimensions',
    group: 'perf',
    label: L('ابعاد صریح تصاویر', 'Images declare their dimensions'),
    description: L(
      'بررسی می‌کند تصاویر width و height داشته باشند تا چیدمان هنگام بارگذاری نپرد.',
      'Checks images declare width and height, so the layout does not shift as they load.',
    ),
    check: {
      describe: () => 'every image declares a width and a height',
      run(config, ctx) {
        const images = queryAll(ctx.document, 'img');
        const missing = images.filter((image) => (
          !(image.hasAttribute('width') && image.hasAttribute('height'))
          && !/\b(?:aspect-ratio|width)\s*:/.test(image.getAttribute('style') || '')
        ));
        return {
          passed: missing.length === 0,
          actual: images.length === 0
            ? 'the document has no images'
            : `${images.length - missing.length} of ${images.length} declare both`,
          evidence: missing.map(show),
        };
      },
    },
  }),
  booleanAssertion({
    kind: 'perf.script-loading',
    group: 'perf',
    label: L('بارگذاری غیرمسدودکنندهٔ اسکریپت', 'Scripts load without blocking'),
    description: L(
      'بررسی می‌کند اسکریپت‌های خارجی defer یا async داشته باشند یا انتهای body باشند.',
      'Checks external scripts use defer or async, or sit at the end of the body.',
    ),
    check: {
      describe: () => 'external scripts do not block parsing',
      run(config, ctx) {
        const scripts = queryAll(ctx.document, 'script[src]');
        const blocking = scripts.filter((script) => {
          if (script.hasAttribute('defer') || script.hasAttribute('async')) return false;
          if (script.getAttribute('type') === 'module') return false;
          return [...script.ancestors()].every((ancestor) => ancestor.tagName !== 'body');
        });
        return {
          passed: blocking.length === 0,
          actual: scripts.length === 0
            ? 'the document has no external scripts'
            : blocking.length === 0 ? 'none block parsing' : `${blocking.length} block parsing`,
          evidence: blocking.map(show),
        };
      },
    },
  }),
];

const SECURITY_ASSERTIONS = [
  booleanAssertion({
    kind: 'security.no-inline-handlers',
    group: 'security',
    label: L('بدون رویداد درون‌خطی', 'No inline event handlers'),
    description: L(
      'ویژگی‌هایی مانند onclick در HTML را ممنوع می‌کند؛ رفتار باید در JavaScript باشد و CSP آن‌ها را مسدود می‌کند.',
      'Forbids attributes like onclick. Behaviour belongs in JavaScript, and a CSP blocks them anyway.',
    ),
    check: {
      describe: () => 'no element carries an inline event handler attribute',
      run(config, ctx) {
        const offenders = [];
        for (const element of allElements(ctx)) {
          const handlers = [...(element.attributes?.keys() || [])]
            .filter((name) => /^on[a-z]+$/i.test(name));
          if (handlers.length > 0) {
            offenders.push(`${show(element)} — ${handlers.join(', ')}`);
          }
        }
        return {
          passed: offenders.length === 0,
          actual: offenders.length === 0 ? 'none found' : `${offenders.length} element(s) have one`,
          evidence: offenders,
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'security.no-innerhtml',
    group: 'security',
    label: L('بدون innerHTML', 'No innerHTML assignment'),
    description: L(
      'انتساب به innerHTML رایج‌ترین راه ایجاد XSS است. textContent یا createElement امن هستند.',
      'Assigning to innerHTML is the most common way to create an XSS hole. textContent and createElement are safe.',
    ),
    fields: [
      field.number('allowance', { label: L('تعداد مجاز', 'Permitted count'), default: 0, min: 0, max: 20 }),
    ],
    validate(config) {
      return { allowance: optionalNumber(config, 'allowance', 0, { min: 0, max: 20 }) };
    },
    check: {
      describe: (config) => (config.allowance === 0
        ? 'the code never assigns to innerHTML or outerHTML'
        : `the code assigns to innerHTML at most ${config.allowance} time(s)`),
      run(config, ctx) {
        const uses = ctx.js.countInCode('\\.\\s*(?:inner|outer)HTML\\s*=', 'g')
          + ctx.js.countInCode('insertAdjacentHTML\\s*\\(', 'g')
          + ctx.js.countInCode('document\\s*\\.\\s*write\\s*\\(', 'g');
        return {
          passed: uses <= config.allowance,
          actual: `found ${uses}`,
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'security.external-link-rel',
    group: 'security',
    label: L('rel امن برای پیوند خارجی', 'External links are safe'),
    description: L(
      'پیوندهای target="_blank" باید rel="noopener" داشته باشند، وگرنه صفحهٔ مقصد به window.opener دسترسی دارد.',
      'A target="_blank" link needs rel="noopener", or the opened page gets access to window.opener.',
    ),
    check: {
      describe: () => 'every target="_blank" link carries rel="noopener"',
      run(config, ctx) {
        const links = queryAll(ctx.document, 'a[target="_blank"]');
        const unsafe = links.filter((link) => {
          const rel = (link.getAttribute('rel') || '').toLowerCase();
          return !rel.includes('noopener') && !rel.includes('noreferrer');
        });
        return {
          passed: unsafe.length === 0,
          actual: links.length === 0
            ? 'the document has no target="_blank" links'
            : unsafe.length === 0 ? 'all are safe' : `${unsafe.length} lack rel="noopener"`,
          evidence: unsafe.map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'security.no-eval',
    group: 'security',
    label: L('بدون eval', 'No eval or Function constructor'),
    description: L(
      'eval و new Function رشته را به کد تبدیل می‌کنند و هر ورودی کاربر را به اجرای کد بدل می‌کنند.',
      'eval and new Function turn a string into code, which turns any user input into code execution.',
    ),
    check: {
      describe: () => 'the code never uses eval or the Function constructor',
      run(config, ctx) {
        const uses = ctx.js.countInCode('\\beval\\s*\\(', 'g')
          + ctx.js.countInCode('new\\s+Function\\s*\\(', 'g')
          + ctx.js.countInCode('setTimeout\\s*\\(\\s*[\'"`]', 'g');
        return { passed: uses === 0, actual: uses === 0 ? 'none found' : `found ${uses}` };
      },
    },
  }),

  booleanAssertion({
    kind: 'security.no-secrets',
    group: 'security',
    label: L('بدون کلید و رمز در کد', 'No secrets in the source'),
    description: L(
      'الگوهای کلید API، توکن و رمز عبور را در کد پیدا می‌کند.',
      'Finds API-key, token and password patterns committed into the source.',
    ),
    check: {
      describe: () => 'the source contains no credentials',
      run(config, ctx) {
        const patterns = [
          { name: 'an API key', pattern: /\b(?:api[_-]?key|apikey)\s*[:=]\s*['"][\w-]{16,}['"]/i },
          { name: 'a bearer token', pattern: /\bBearer\s+[\w-]{20,}/ },
          { name: 'a password literal', pattern: /\bpassword\s*[:=]\s*['"][^'"]{6,}['"]/i },
          { name: 'a private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
          { name: 'an AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
        ];

        const haystack = `${ctx.javascript}\n${ctx.sources.html}`;
        const found = patterns.filter((entry) => safeTest(entry.pattern, haystack).result);

        return {
          passed: found.length === 0,
          actual: found.length === 0
            ? 'nothing that looks like a credential'
            : `found ${found.map((entry) => entry.name).join(', ')}`,
          evidence: found.map((entry) => `looks like ${entry.name}`),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'security.form-method',
    group: 'security',
    label: L('روش امن ارسال فرم', 'Forms use a safe method'),
    description: L(
      'فرم‌هایی که داده حساس می‌فرستند باید از POST استفاده کنند، نه GET.',
      'A form carrying sensitive data must use POST, not GET, which puts it in the URL.',
    ),
    check: {
      describe: () => 'a form containing a password field uses POST',
      run(config, ctx) {
        const forms = queryAll(ctx.document, 'form');
        const unsafe = forms.filter((form) => {
          const method = (form.getAttribute('method') || 'get').toLowerCase();
          if (method === 'post') return false;
          return queryAll(form, 'input[type="password"]').length > 0;
        });
        return {
          passed: unsafe.length === 0,
          actual: forms.length === 0
            ? 'the document has no forms'
            : unsafe.length === 0 ? 'all safe' : `${unsafe.length} send a password over GET`,
          evidence: unsafe.map(show),
        };
      },
    },
  }),
];

function projectAssertion({ kind, label, description, fields = [], validate, describe, run }) {
  return {
    kind,
    mode: 'static',
    group: 'project',
    label,
    description,
    fields,
    validate,
    describe,
    evaluate(config, ctx) {
      const files = ctx.files;
      if (!files) {
        return {
          passed: false,
          skipped: true,
          expected: this.describe(config),
          actual: 'this submission is not a project archive, so there are no files to inspect',
        };
      }
      const outcome = run(config, files, ctx);
      return {
        passed: outcome.passed,
        expected: this.describe(config),
        actual: outcome.actual,
        evidence: (outcome.evidence || []).slice(0, 8),
      };
    },
  };
}

const PROJECT_ASSERTIONS = [
  projectAssertion({
    kind: 'project.file-exists',
    label: L('وجود فایل', 'File exists'),
    description: L(
      'بررسی می‌کند فایلی با مسیر یا الگوی مشخص در پروژه وجود داشته باشد.',
      'Checks a file matching a path or glob exists in the project.',
    ),
    fields: [
      field.text('path', { required: true, label: L('مسیر یا الگو', 'Path or glob'), placeholder: 'src/**/*.test.js' }),
      field.boolean('mustExist', { label: L('باید وجود داشته باشد', 'Must exist'), default: true }),
    ],
    validate(config) {
      return {
        path: requireString(config, 'path', { max: 300 }),
        mustExist: optionalBoolean(config, 'mustExist', true),
      };
    },
    describe(config) {
      return `${config.mustExist ? 'a file' : 'no file'} matches ${config.path}`;
    },
    run(config, files) {
      const matcher = globToRegExp(config.path);
      const matched = Object.keys(files).filter((name) => matcher.test(name));
      return {
        passed: config.mustExist ? matched.length > 0 : matched.length === 0,
        actual: matched.length === 0 ? 'no file matches' : `matched: ${matched.slice(0, 5).join(', ')}`,
        evidence: matched.slice(0, 6),
      };
    },
  }),

  projectAssertion({
    kind: 'project.file-content',
    label: L('محتوای فایل', 'File content'),
    description: L(
      'محتوای یک فایل از پروژه را با یک الگو یا متن مقایسه می‌کند.',
      "Compares a project file's content against a pattern or a string.",
    ),
    fields: [
      field.text('path', { required: true, label: L('مسیر فایل', 'File path'), placeholder: 'package.json' }),
      field.select('comparison', COMPARISON_OPTIONS, { label: L('نوع بررسی', 'Comparison'), default: 'contains' }),
      field.longText('value', { label: L('مقدار', 'Value') }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'comparison', COMPARISON_OPTIONS.map((o) => o.value), 'contains');
      const value = optionalString(config, 'value', '');
      if (mode !== 'non-empty' && !value) {
        throw new AssertionConfigError('"value" is required unless the comparison is "non-empty".', 'value');
      }
      if (mode === 'matches') compilePattern(value);
      return { path: requireString(config, 'path', { max: 300 }), comparison: mode, value };
    },
    describe(config) {
      return `${config.path} ${describeComparison(config.comparison, config.value)}`;
    },
    run(config, files) {
      const matcher = globToRegExp(config.path);
      const name = Object.keys(files).find((candidate) => matcher.test(candidate));
      if (!name) return { passed: false, actual: `${config.path} is not in the project` };

      const content = files[name].toString('utf8');
      return {
        passed: compareText(content, { mode: config.comparison, value: config.value }),
        actual: `${name} is ${content.length} bytes`,
        evidence: [clip(content, 200)],
      };
    },
  }),

  projectAssertion({
    kind: 'project.package-field',
    label: L('فیلد package.json', 'package.json field'),
    description: L(
      'یک فیلد از package.json را بررسی می‌کند — نام اسکریپت، وابستگی، نسخه و ...',
      'Checks a field in package.json — a script name, a dependency, the version.',
    ),
    fields: [
      field.text('field', {
        required: true, label: L('مسیر فیلد', 'Field path'), placeholder: 'scripts.test',
      }),
      field.select('comparison', COMPARISON_OPTIONS, { label: L('نوع بررسی', 'Comparison'), default: 'non-empty' }),
      field.text('value', { label: L('مقدار', 'Value') }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'comparison', COMPARISON_OPTIONS.map((o) => o.value), 'non-empty');
      const value = optionalString(config, 'value', '');
      if (mode !== 'non-empty' && !value) {
        throw new AssertionConfigError('"value" is required unless the comparison is "non-empty".', 'value');
      }
      if (mode === 'matches') compilePattern(value);
      return { field: requireString(config, 'field', { max: 200 }), comparison: mode, value };
    },
    describe(config) {
      return `package.json ${config.field} ${describeComparison(config.comparison, config.value)}`;
    },
    run(config, files) {
      const name = Object.keys(files).find((candidate) => /(^|\/)package\.json$/.test(candidate));
      if (!name) return { passed: false, actual: 'the project has no package.json' };

      let manifest;
      try {
        manifest = JSON.parse(files[name].toString('utf8'));
      } catch (error) {
        return { passed: false, actual: `package.json is not valid JSON: ${error.message}` };
      }

      const resolved = config.field.split('.').reduce(
        (node, key) => (node && typeof node === 'object' ? node[key] : undefined),
        manifest,
      );

      if (resolved === undefined) {
        return { passed: false, actual: `${config.field} is not set` };
      }

      const text = typeof resolved === 'string' ? resolved : JSON.stringify(resolved);
      return {
        passed: compareText(text, { mode: config.comparison, value: config.value }),
        actual: `${config.field} = ${clip(text, 120)}`,
      };
    },
  }),

  countAssertion({
    kind: 'project.file-count',
    group: 'project',
    label: L('تعداد فایل‌ها', 'File count'),
    description: L(
      'تعداد فایل‌های منطبق با یک الگو را می‌شمارد.',
      'Counts the project files matching a glob.',
    ),
    fields: [
      field.text('glob', { required: true, label: L('الگو', 'Glob'), default: '**/*', placeholder: 'src/**/*.js' }),
    ],
    validate: (config) => ({ glob: optionalString(config, 'glob', '**/*', 300) || '**/*' }),
    subject: (config) => `the number of files matching ${config.glob}`,
    count: (config, ctx) => {
      if (!ctx.files) return { value: 0 };
      const matcher = globToRegExp(config.glob);
      const matched = Object.keys(ctx.files).filter((name) => matcher.test(name));
      return { value: matched.length, evidence: matched.slice(0, 6) };
    },
  }),

  projectAssertion({
    kind: 'project.no-artifacts',
    label: L('بدون فایل‌های اضافی', 'No build artefacts or junk'),
    description: L(
      'بررسی می‌کند node_modules، .git، فایل‌های سیستمی و خروجی‌های ساخت در آرشیو نباشند.',
      'Checks node_modules, .git, OS junk and build output were not included in the archive.',
    ),
    fields: [
      field.stringList('forbidden', {
        label: L('الگوهای ممنوع', 'Forbidden patterns'),
        default: ['node_modules/**', '.git/**', '**/.DS_Store', 'dist/**', 'build/**', '**/*.log'],
      }),
    ],
    validate(config) {
      return {
        forbidden: config.forbidden === undefined
          ? ['node_modules/**', '.git/**', '**/.DS_Store', 'dist/**', 'build/**', '**/*.log']
          : requireStringArray(config, 'forbidden', { min: 1, max: 30, itemMax: 200 }),
      };
    },
    describe(config) {
      return `the archive contains none of: ${config.forbidden.slice(0, 4).join(', ')}${config.forbidden.length > 4 ? '…' : ''}`;
    },
    run(config, files) {
      const names = Object.keys(files);
      const offenders = [];
      for (const pattern of config.forbidden) {
        const matcher = globToRegExp(pattern);
        offenders.push(...names.filter((name) => matcher.test(name)));
      }
      const unique = [...new Set(offenders)];
      return {
        passed: unique.length === 0,
        actual: unique.length === 0 ? 'the archive is clean' : `${unique.length} unwanted file(s)`,
        evidence: unique.slice(0, 8),
      };
    },
  }),
];

function globToRegExp(glob) {
  const input = String(glob || '');
  let source = '';

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (character === '*') {
      if (input[index + 1] === '*') {
        if (input[index + 2] === '/') {
          source += '(?:.*/)?';
          index += 2;
        } else {
          source += '.*';
          index += 1;
        }
      } else {
        source += '[^/]*';
      }
      continue;
    }

    if (character === '?') { source += '[^/]'; continue; }

    source += character.replace(/[.+^${}()|[\]\\]/, '\\$&');
  }

  return new RegExp(`^${source}$`);
}

const CONTENT_ASSERTIONS = [
  booleanAssertion({
    kind: 'html.form-validation',
    group: 'html',
    label: L('اعتبارسنجی بومی فرم', 'Native form validation'),
    description: L(
      'بررسی می‌کند فیلدهای فرم از اعتبارسنجی بومی مرورگر استفاده کنند (required، type، pattern، min/max).',
      'Checks form fields use the browser\'s own validation — required, type, pattern, min/max.',
    ),
    fields: [
      field.selector('selector', { required: false, label: L('انتخابگر فرم', 'Form selector') }),
      field.stringList('attributes', {
        label: L('ویژگی‌های لازم', 'Required attributes'),
        default: ['required'],
        options: ['required', 'pattern', 'minlength', 'maxlength', 'min', 'max', 'step']
          .map((name) => ({ value: name, label: L(name, name) })),
      }),
    ],
    validate(config) {
      return {
        selector: optionalString(config, 'selector', 'form', 200) || 'form',
        attributes: config.attributes === undefined
          ? ['required']
          : requireStringArray(config, 'attributes', { min: 1, max: 10, itemMax: 30 }),
      };
    },
    check: {
      describe: (config) => `fields in ${config.selector} use: ${config.attributes.join(', ')}`,
      run(config, ctx) {
        const form = queryFirst(ctx.document, config.selector);
        if (!form) return { passed: false, actual: `nothing matches ${config.selector}` };

        const fields = queryAll(form, 'input, select, textarea')
          .filter((element) => !['submit', 'button', 'reset', 'hidden'].includes(element.getAttribute('type')));

        const missing = config.attributes.filter((attribute) => (
          !fields.some((element) => element.hasAttribute(attribute))
        ));

        return {
          passed: fields.length > 0 && missing.length === 0,
          actual: fields.length === 0
            ? 'the form has no fields'
            : missing.length === 0 ? 'all present' : `never used: ${missing.join(', ')}`,
          evidence: fields.slice(0, 5).map(show),
        };
      },
    },
  }),

  {
    kind: 'html.input-type',
    mode: 'static',
    group: 'html',
    label: L('نوع ورودی', 'Input type'),
    description: L(
      'بررسی می‌کند ورودی‌ها نوع درست داشته باشند — email برای ایمیل، number برای عدد و ...',
      'Checks inputs use the right type — email for an address, number for a quantity.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر', 'Selector') }),
      field.text('type', { required: true, label: L('نوع', 'Type'), default: 'email' }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config, 'selector'),
        type: requireString(config, 'type', { max: 30 }).toLowerCase(),
      };
    },
    describe(config) {
      return `${config.selector} is an <input type="${config.type}">`;
    },
    evaluate(config, ctx) {
      const element = queryFirst(ctx.document, config.selector);
      if (!element) {
        return { passed: false, expected: this.describe(config), actual: `nothing matches ${config.selector}` };
      }
      const actual = (element.getAttribute('type') || 'text').toLowerCase();
      return {
        passed: actual === config.type,
        expected: this.describe(config),
        actual: `type="${actual}"`,
        evidence: [show(element)],
      };
    },
  },

  countAssertion({
    kind: 'html.text-length',
    group: 'html',
    label: L('طول متن', 'Text length'),
    description: L(
      'طول متن یک عنصر را می‌سنجد — برای بررسی وجود محتوای واقعی، نه متن نمونه.',
      'Measures an element\'s text length — to check there is real content, not a placeholder.',
    ),
    fields: [field.selector('selector', { label: L('انتخابگر', 'Selector') })],
    validate: (config) => ({ selector: validateSelector(config, 'selector') }),
    subject: (config) => `the text length of ${config.selector}`,
    count: (config, ctx) => {
      const element = queryFirst(ctx.document, config.selector);
      return { value: element ? (element.textContent || '').trim().length : 0 };
    },
  }),

  booleanAssertion({
    kind: 'html.no-empty-elements',
    group: 'html',
    label: L('بدون عناصر خالی', 'No empty elements'),
    description: L(
      'عناصری را پیدا می‌کند که نه متن دارند، نه فرزند، نه محتوای معنادار.',
      'Finds elements with no text, no children and nothing meaningful inside.',
    ),
    fields: [
      field.selector('selector', { required: false, label: L('انتخابگر', 'Selector') }),
    ],
    validate: (config) => ({ selector: optionalString(config, 'selector', 'p, li, h1, h2, h3, span, div', 300) || 'p, li' }),
    check: {
      describe: (config) => `no element matching ${config.selector} is empty`,
      run(config, ctx) {
        const VOID_OK = new Set(['img', 'input', 'br', 'hr', 'source', 'track', 'iframe', 'canvas', 'svg', 'video', 'audio']);
        const empty = queryAll(ctx.document, config.selector).filter((element) => {
          if (VOID_OK.has(element.tagName)) return false;
          if ((element.textContent || '').trim()) return false;
          return !element.elementChildren.some((child) => VOID_OK.has(child.tagName) || (child.textContent || '').trim());
        });
        return {
          passed: empty.length === 0,
          actual: empty.length === 0 ? 'none are empty' : `${empty.length} are empty`,
          evidence: empty.slice(0, 6).map(show),
        };
      },
    },
  }),

  booleanAssertion({
    kind: 'html.responsive-images',
    group: 'html',
    label: L('تصاویر واکنش‌گرا', 'Responsive images'),
    description: L(
      'بررسی می‌کند تصاویر از srcset یا <picture> استفاده کنند.',
      'Checks images use srcset or a <picture> element.',
    ),
    check: {
      describe: () => 'images are served responsively, with srcset or <picture>',
      run(config, ctx) {
        const images = queryAll(ctx.document, 'img');
        if (images.length === 0) return { passed: false, actual: 'the document has no images' };

        const responsive = images.filter((image) => (
          image.hasAttribute('srcset')
          || image.hasAttribute('sizes')
          || [...image.ancestors()].some((ancestor) => ancestor.tagName === 'picture')
        ));

        return {
          passed: responsive.length === images.length,
          actual: `${responsive.length} of ${images.length} are responsive`,
          evidence: images.filter((image) => !responsive.includes(image)).slice(0, 5).map(show),
        };
      },
    },
  }),

  {
    kind: 'css.colour-scheme',
    mode: 'static',
    group: 'css',
    label: L('پشتیبانی از تم روشن و تیره', 'Light and dark theme support'),
    description: L(
      'بررسی می‌کند شیوه‌نامه با prefers-color-scheme یا color-scheme هر دو تم را پشتیبانی کند.',
      'Checks the stylesheet supports both themes, via prefers-color-scheme or color-scheme.',
    ),
    fields: [],
    validate: () => ({}),
    describe: () => 'the stylesheet responds to the reader\'s colour scheme',
    evaluate(config, ctx) {
      const hasQuery = /prefers-color-scheme/i.test(ctx.css);
      const hasProperty = /\bcolor-scheme\s*:/i.test(ctx.css);
      return {
        passed: hasQuery || hasProperty,
        expected: this.describe(config),
        actual: [
          hasQuery ? 'uses @media (prefers-color-scheme)' : '',
          hasProperty ? 'sets color-scheme' : '',
        ].filter(Boolean).join(', ') || 'neither is present',
      };
    },
  },

  {
    kind: 'css.reduced-motion',
    mode: 'static',
    group: 'css',
    label: L('احترام به کاهش حرکت', 'Respects reduced motion'),
    description: L(
      'بررسی می‌کند شیوه‌نامه prefers-reduced-motion را در نظر بگیرد.',
      'Checks the stylesheet honours prefers-reduced-motion.',
    ),
    fields: [],
    validate: () => ({}),
    describe: () => 'the stylesheet honours prefers-reduced-motion',
    evaluate(config, ctx) {
      const present = /prefers-reduced-motion/i.test(ctx.css);
      const animates = /(?:@keyframes|animation\s*:|transition\s*:)/i.test(ctx.css);
      return {
        passed: present || !animates,
        expected: this.describe(config),
        actual: present
          ? 'a prefers-reduced-motion block is present'
          : animates ? 'the stylesheet animates but never opts out' : 'the stylesheet defines no motion',
      };
    },
  },

  countAssertion({
    kind: 'css.media-query-count',
    group: 'css',
    label: L('تعداد پرس‌وجوهای رسانه', 'Media query count'),
    description: L('تعداد بلوک‌های @media را می‌شمارد.', 'Counts @media blocks.'),
    subject: () => 'the number of media queries',
    count: (config, ctx) => {
      const queries = ctx.stylesheet.mediaQueries();
      return { value: queries.length, evidence: queries.slice(0, 5).map((query) => clip(String(query), 80)) };
    },
  }),

  countAssertion({
    kind: 'js.function-count',
    group: 'js',
    label: L('تعداد توابع', 'Function count'),
    description: L('تعداد توابع تعریف‌شده را می‌شمارد.', 'Counts the functions defined.'),
    subject: () => 'the number of functions',
    count: (config, ctx) => ({ value: ctx.js.metrics().functionCount || 0 }),
  }),

  countAssertion({
    kind: 'js.line-count',
    group: 'js',
    label: L('تعداد خطوط', 'Line count'),
    description: L('تعداد خطوط کد را می‌شمارد.', 'Counts the lines of code.'),
    subject: () => 'the number of lines',
    count: (config, ctx) => ({ value: ctx.js.metrics().lines || 0 }),
  }),

  countAssertion({
    kind: 'js.nesting-depth',
    group: 'js',
    label: L('عمق تودرتویی کد', 'Code nesting depth'),
    description: L(
      'بیشترین عمق تودرتویی بلوک‌ها — سنجه‌ای ساده برای پیچیدگی.',
      'The deepest block nesting — a simple proxy for complexity.',
    ),
    subject: () => 'the deepest block nesting',
    count: (config, ctx) => ({ value: ctx.js.maxNestingDepth() || 0 }),
  }),

  languageFeature({
    kind: 'js.json-usage',
    label: L('کار با JSON', 'JSON usage'),
    description: L('استفاده از JSON.parse و JSON.stringify را بررسی می‌کند.', 'Checks for JSON.parse and JSON.stringify.'),
    pattern: '\\bJSON\\s*\\.\\s*(?:parse|stringify)\\s*\\(',
    hint: 'a JSON call',
  }),

  languageFeature({
    kind: 'js.storage-usage',
    label: L('کار با ذخیره‌سازی مرورگر', 'Browser storage usage'),
    description: L(
      'استفاده از localStorage یا sessionStorage را بررسی می‌کند.',
      'Checks for localStorage or sessionStorage.',
    ),
    pattern: '\\b(?:local|session)Storage\\s*\\.',
    hint: 'a browser storage call',
  }),

  languageFeature({
    kind: 'js.fetch-usage',
    label: L('درخواست شبکه', 'Network request'),
    description: L(
      'استفاده از fetch یا XMLHttpRequest را بررسی می‌کند.',
      'Checks for fetch or XMLHttpRequest.',
    ),
    pattern: '\\b(?:fetch\\s*\\(|new\\s+XMLHttpRequest)',
    hint: 'a network request',
  }),

  languageFeature({
    kind: 'js.timer-usage',
    label: L('تایمر', 'Timers'),
    description: L(
      'استفاده از setTimeout، setInterval و requestAnimationFrame را بررسی می‌کند.',
      'Checks for setTimeout, setInterval and requestAnimationFrame.',
    ),
    pattern: '\\b(?:setTimeout|setInterval|requestAnimationFrame)\\s*\\(',
    hint: 'a timer call',
  }),

  languageFeature({
    kind: 'js.regex-usage',
    label: L('عبارت باقاعده', 'Regular expressions'),
    description: L('استفاده از عبارت‌های باقاعده را بررسی می‌کند.', 'Checks for regular expression usage.'),
    pattern: '(?:new\\s+RegExp\\s*\\(|\\.(?:test|match|replace|matchAll)\\s*\\()',
    hint: 'a regular expression',
  }),

  projectAssertion({
    kind: 'project.directory-exists',
    label: L('وجود پوشه', 'Directory exists'),
    description: L(
      'بررسی می‌کند پوشه‌ای با نام مشخص در پروژه وجود داشته باشد.',
      'Checks a directory of the given name exists in the project.',
    ),
    fields: [
      field.text('path', { required: true, label: L('مسیر پوشه', 'Directory path'), placeholder: 'src/components' }),
    ],
    validate: (config) => ({ path: requireString(config, 'path', { max: 300 }).replace(/\/+$/, '') }),
    describe: (config) => `the project contains a ${config.path}/ directory`,
    run(config, files) {
      const prefix = `${config.path}/`;
      const inside = Object.keys(files).filter((name) => name.startsWith(prefix));
      return {
        passed: inside.length > 0,
        actual: inside.length === 0 ? 'no such directory' : `${inside.length} file(s) inside`,
        evidence: inside.slice(0, 6),
      };
    },
  }),

  projectAssertion({
    kind: 'project.entrypoint',
    label: L('نقطهٔ ورود', 'Entry point'),
    description: L(
      'بررسی می‌کند پروژه یک نقطهٔ ورود قابل سرو داشته باشد (index.html در ریشه).',
      'Checks the project has a servable entry point — an index.html at its root.',
    ),
    fields: [
      field.text('path', { label: L('مسیر', 'Path'), default: 'index.html' }),
    ],
    validate: (config) => ({ path: optionalString(config, 'path', 'index.html', 200) || 'index.html' }),
    describe: (config) => `the project has a ${config.path} at its root`,
    run(config, files) {
      const names = Object.keys(files);
      const exact = names.includes(config.path);
      const nested = names.find((name) => name.endsWith(`/${config.path}`));

      return {
        passed: exact,
        actual: exact
          ? `${config.path} is at the root`
          : nested
            ? `found ${nested} — the archive contains a wrapping folder; zip the contents, not the folder`
            : `there is no ${config.path} anywhere in the archive`,
        evidence: names.slice(0, 8),
      };
    },
  }),
];

const EXTRA_ASSERTIONS = [
  ...CONTENT_ASSERTIONS,
  ...HTML_ASSERTIONS,
  ...CSS_ASSERTIONS,
  ...JS_ASSERTIONS,
  ...A11Y_ASSERTIONS,
  ...PERF_ASSERTIONS,
  ...SECURITY_ASSERTIONS,
  ...PROJECT_ASSERTIONS,
];

module.exports = {
  EXTRA_ASSERTIONS,
  globToRegExp,
  compareNumbers,
  describeNumeric,
  NUMERIC_COMPARISONS,
};
