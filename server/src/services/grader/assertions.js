'use strict';

const { queryAll, queryFirst } = require('../../lib/selector/query');
const { parseSelector } = require('../../lib/selector/parse');
const { valuesEqual, valueContains, normaliseSelector } = require('../../lib/css/stylesheet');
const { KNOWN_APIS, RISKY_APIS } = require('../../lib/js/analyzer');

const {
  AssertionConfigError,
  field,
  L,
  COMPARISON_OPTIONS,
  requireString,
  optionalString,
  optionalNumber,
  optionalBoolean,
  requireEnum,
  requireStringArray,
  validateSelector,
  compilePattern,
  safeTest,
  compareText,
  describeComparison,
  clip,
} = require('./assertion-helpers');

const { EXTRA_ASSERTIONS } = require('./assertions.extra');
const { MORE_ASSERTIONS } = require('./assertions.more');

const ASSERTIONS = [
  {
    kind: 'html.element-exists',
    mode: 'static',
    group: 'html',
    label: L('وجود عنصر', 'Element exists'),
    description: L(
      'بررسی می‌کند که حداقل تعداد مشخصی عنصر با انتخابگر داده‌شده در HTML وجود دارد.',
      'Checks that at least N elements matching the selector exist in the HTML.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر CSS', 'CSS selector') }),
      field.number('min', { label: L('حداقل تعداد', 'Minimum count'), default: 1, min: 0, max: 1000 }),
    ],
    validate(config) {
      return { selector: validateSelector(config), min: optionalNumber(config, 'min', 1, { min: 0, max: 1000 }) };
    },
    describe(config) {
      return config.min === 1
        ? `an element matching \`${config.selector}\` exists`
        : `at least ${config.min} elements match \`${config.selector}\``;
    },
    evaluate(config, ctx) {
      const found = queryAll(ctx.document, config.selector);
      const passed = found.length >= config.min;
      return {
        passed,
        expected: `at least ${config.min} × \`${config.selector}\``,
        actual: `${found.length} found`,
        evidence: found.slice(0, 5).map((element) => element.describe()),
      };
    },
  },

  {
    kind: 'html.element-count',
    mode: 'static',
    group: 'html',
    label: L('تعداد عناصر', 'Element count'),
    description: L(
      'تعداد عناصر منطبق با انتخابگر را با مقدار مورد انتظار مقایسه می‌کند.',
      'Compares how many elements match the selector against an expected count.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر CSS', 'CSS selector') }),
      field.select('comparison', [
        { value: 'exactly', label: L('دقیقاً', 'exactly') },
        { value: 'at-least', label: L('حداقل', 'at least') },
        { value: 'at-most', label: L('حداکثر', 'at most') },
        { value: 'between', label: L('بین', 'between') },
      ], { label: L('نوع مقایسه', 'Comparison'), default: 'exactly' }),
      field.number('count', { label: L('تعداد', 'Count'), default: 1, min: 0, max: 1000 }),
      field.number('max', { label: L('حداکثر (برای «بین»)', 'Max (for "between")'), min: 0, max: 1000 }),
    ],
    validate(config) {
      const comparison = requireEnum(config, 'comparison', ['exactly', 'at-least', 'at-most', 'between'], 'exactly');
      const count = optionalNumber(config, 'count', 1, { min: 0, max: 1000 });
      const max = optionalNumber(config, 'max', undefined, { min: 0, max: 1000 });
      if (comparison === 'between') {
        if (max === undefined) throw new AssertionConfigError('"max" is required when comparison is "between".', 'max');
        if (max < count) throw new AssertionConfigError('"max" must be greater than or equal to "count".', 'max');
      }
      return { selector: validateSelector(config), comparison, count, ...(max === undefined ? {} : { max }) };
    },
    describe(config) {
      const label = { exactly: 'exactly', 'at-least': 'at least', 'at-most': 'at most', between: 'between' }[config.comparison];
      const amount = config.comparison === 'between' ? `${config.count} and ${config.max}` : config.count;
      return `${label} ${amount} elements match \`${config.selector}\``;
    },
    evaluate(config, ctx) {
      const found = queryAll(ctx.document, config.selector).length;
      const passed = {
        exactly: found === config.count,
        'at-least': found >= config.count,
        'at-most': found <= config.count,
        between: found >= config.count && found <= (config.max ?? Infinity),
      }[config.comparison];
      return {
        passed,
        expected: this.describe(config),
        actual: `${found} element(s) matched`,
      };
    },
  },

  {
    kind: 'html.text',
    mode: 'static',
    group: 'html',
    label: L('متن عنصر', 'Element text'),
    description: L(
      'محتوای متنی عنصر منتخب را بررسی می‌کند (textContent).',
      "Checks the selected element's text content (textContent).",
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر CSS', 'CSS selector') }),
      field.select('mode', COMPARISON_OPTIONS, { label: L('نوع مقایسه', 'Comparison'), default: 'contains' }),
      field.text('value', { label: L('مقدار مورد انتظار', 'Expected value') }),
      field.number('index', { label: L('اندیس عنصر (از ۰)', 'Element index (0-based)'), default: 0, min: 0, max: 999 }),
      field.boolean('caseSensitive', { label: L('حساس به حروف بزرگ/کوچک', 'Case sensitive') }),
      field.boolean('normalizeWhitespace', { label: L('یکسان‌سازی فاصله‌ها', 'Normalise whitespace'), default: true }),
      field.boolean('anyElement', {
        label: L('کافی است یکی از عناصر منطبق باشد', 'Any matching element satisfies it'),
      }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'mode', COMPARISON_OPTIONS.map((option) => option.value), 'contains');
      const value = mode === 'non-empty' ? optionalString(config, 'value') : requireString(config, 'value', { max: 2000 });
      if (mode === 'matches') compilePattern(value);
      return {
        selector: validateSelector(config),
        mode,
        value,
        index: optionalNumber(config, 'index', 0, { min: 0, max: 999 }),
        caseSensitive: optionalBoolean(config, 'caseSensitive', false),
        normalizeWhitespace: optionalBoolean(config, 'normalizeWhitespace', true),
        anyElement: optionalBoolean(config, 'anyElement', false),
      };
    },
    describe(config) {
      const scope = config.anyElement ? 'any element' : `element #${config.index}`;
      return `text of ${scope} matching \`${config.selector}\` ${describeComparison(config.mode, config.value)}`;
    },
    evaluate(config, ctx) {
      const found = queryAll(ctx.document, config.selector);
      if (found.length === 0) {
        return { passed: false, expected: this.describe(config), actual: 'no element matched the selector' };
      }
      if (config.anyElement) {
        const hit = found.find((element) => compareText(element.textContent, config));
        return {
          passed: Boolean(hit),
          expected: this.describe(config),
          actual: hit ? `matched on <${hit.describe()}>` : `none of ${found.length} element(s) matched`,
          evidence: found.slice(0, 5).map((element) => clip(element.visibleText)),
        };
      }
      const target = found[config.index];
      if (!target) {
        return {
          passed: false,
          expected: this.describe(config),
          actual: `only ${found.length} element(s) matched, index ${config.index} is out of range`,
        };
      }
      return {
        passed: compareText(target.textContent, config),
        expected: this.describe(config),
        actual: `"${clip(target.visibleText)}"`,
      };
    },
  },

  {
    kind: 'html.attribute',
    mode: 'static',
    group: 'html',
    label: L('ویژگی عنصر', 'Element attribute'),
    description: L(
      'وجود یا مقدار یک ویژگی (attribute) روی عنصر منتخب را بررسی می‌کند.',
      'Checks the presence or value of an attribute on the selected element.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر CSS', 'CSS selector') }),
      field.text('attribute', { required: true, label: L('نام ویژگی', 'Attribute name'), placeholder: 'type' }),
      field.select('mode', [
        { value: 'exists', label: L('وجود دارد', 'exists') },
        { value: 'absent', label: L('وجود ندارد', 'is absent') },
        ...COMPARISON_OPTIONS.filter((option) => option.value !== 'non-empty'),
      ], { label: L('نوع بررسی', 'Check'), default: 'equals' }),
      field.text('value', { label: L('مقدار مورد انتظار', 'Expected value') }),
      field.boolean('caseSensitive', { label: L('حساس به حروف', 'Case sensitive') }),
      field.boolean('allElements', {
        label: L('باید برای همهٔ عناصر منطبق برقرار باشد', 'Must hold for every matching element'),
      }),
    ],
    validate(config) {
      const mode = requireEnum(
        config, 'mode',
        ['exists', 'absent', 'equals', 'contains', 'not-contains', 'matches', 'starts-with', 'ends-with'],
        'equals',
      );
      const needsValue = !['exists', 'absent'].includes(mode);
      const value = needsValue ? requireString(config, 'value', { max: 1000 }) : optionalString(config, 'value');
      if (mode === 'matches') compilePattern(value);
      const attribute = requireString(config, 'attribute', { max: 100 }).toLowerCase();
      if (!/^[a-z_:][a-z0-9_:.-]*$/.test(attribute)) {
        throw new AssertionConfigError('"attribute" is not a valid attribute name.', 'attribute');
      }
      return {
        selector: validateSelector(config),
        attribute,
        mode,
        value,
        caseSensitive: optionalBoolean(config, 'caseSensitive', false),
        allElements: optionalBoolean(config, 'allElements', false),
      };
    },
    describe(config) {
      if (config.mode === 'exists') return `\`${config.selector}\` has the \`${config.attribute}\` attribute`;
      if (config.mode === 'absent') return `\`${config.selector}\` does not have the \`${config.attribute}\` attribute`;
      return `\`${config.attribute}\` of \`${config.selector}\` ${describeComparison(config.mode, config.value)}`;
    },
    evaluate(config, ctx) {
      const found = queryAll(ctx.document, config.selector);
      if (found.length === 0) {
        return { passed: false, expected: this.describe(config), actual: 'no element matched the selector' };
      }

      const check = (element) => {
        const has = element.hasAttribute(config.attribute);
        if (config.mode === 'exists') return has;
        if (config.mode === 'absent') return !has;
        if (!has) return false;
        return compareText(element.getAttribute(config.attribute), {
          ...config,
          normalizeWhitespace: false,
        });
      };

      const results = found.map(check);
      const passed = config.allElements ? results.every(Boolean) : results.some(Boolean);
      const sample = found.slice(0, 5).map((element) => {
        const value = element.getAttribute(config.attribute);
        return `${element.describe()} → ${value === null ? '(absent)' : `"${clip(value, 80)}"`}`;
      });
      return {
        passed,
        expected: this.describe(config),
        actual: `${results.filter(Boolean).length}/${found.length} matching element(s) satisfied it`,
        evidence: sample,
      };
    },
  },

  {
    kind: 'html.class',
    mode: 'static',
    group: 'html',
    label: L('کلاس عنصر', 'Element class'),
    description: L(
      'بررسی می‌کند عنصر منتخب کلاس‌های خواسته‌شده را دارد یا ندارد.',
      'Checks that the selected element carries (or lacks) the required classes.',
    ),
    fields: [
      field.selector('selector', { label: L('انتخابگر CSS', 'CSS selector') }),
      field.stringList('classes', { required: true, label: L('کلاس‌ها', 'Classes') }),
      field.select('mode', [
        { value: 'all', label: L('همه را دارد', 'has all of them') },
        { value: 'any', label: L('حداقل یکی را دارد', 'has any of them') },
        { value: 'none', label: L('هیچ‌کدام را ندارد', 'has none of them') },
      ], { label: L('حالت', 'Mode'), default: 'all' }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config),
        classes: requireStringArray(config, 'classes', { itemMax: 100 }),
        mode: requireEnum(config, 'mode', ['all', 'any', 'none'], 'all'),
      };
    },
    describe(config) {
      const verb = { all: 'has all of', any: 'has any of', none: 'has none of' }[config.mode];
      return `\`${config.selector}\` ${verb} the classes [${config.classes.join(', ')}]`;
    },
    evaluate(config, ctx) {
      const element = queryFirst(ctx.document, config.selector);
      if (!element) {
        return { passed: false, expected: this.describe(config), actual: 'no element matched the selector' };
      }
      const own = element.classList;
      const has = (name) => own.includes(name);
      const passed = {
        all: config.classes.every(has),
        any: config.classes.some(has),
        none: !config.classes.some(has),
      }[config.mode];
      return {
        passed,
        expected: this.describe(config),
        actual: own.length ? `class="${own.join(' ')}"` : 'element has no class attribute',
      };
    },
  },

  {
    kind: 'html.nesting',
    mode: 'static',
    group: 'html',
    label: L('ساختار تودرتو', 'Nesting structure'),
    description: L(
      'بررسی می‌کند عنصر فرزند داخل عنصر والد قرار گرفته است.',
      'Checks that a child element is nested inside a parent element.',
    ),
    fields: [
      field.selector('parentSelector', { label: L('انتخابگر والد', 'Parent selector') }),
      field.selector('childSelector', { label: L('انتخابگر فرزند', 'Child selector') }),
      field.select('relation', [
        { value: 'descendant', label: L('در هر عمقی', 'anywhere inside') },
        { value: 'direct', label: L('فرزند مستقیم', 'direct child') },
      ], { label: L('نوع رابطه', 'Relation'), default: 'descendant' }),
      field.number('min', { label: L('حداقل تعداد', 'Minimum count'), default: 1, min: 1, max: 500 }),
    ],
    validate(config) {
      return {
        parentSelector: validateSelector(config, 'parentSelector'),
        childSelector: validateSelector(config, 'childSelector'),
        relation: requireEnum(config, 'relation', ['descendant', 'direct'], 'descendant'),
        min: optionalNumber(config, 'min', 1, { min: 1, max: 500 }),
      };
    },
    describe(config) {
      const relation = config.relation === 'direct' ? 'a direct child' : 'a descendant';
      return `at least ${config.min} \`${config.childSelector}\` is ${relation} of \`${config.parentSelector}\``;
    },
    evaluate(config, ctx) {
      const combinator = config.relation === 'direct' ? ' > ' : ' ';
      const combined = `${config.parentSelector}${combinator}${config.childSelector}`;
      let found;
      try {
        found = queryAll(ctx.document, combined);
      } catch {
        const parents = queryAll(ctx.document, config.parentSelector);
        const children = queryAll(ctx.document, config.childSelector);
        found = children.filter((child) => parents.some((parent) => (
          config.relation === 'direct'
            ? child.parent === parent
            : [...child.ancestors()].includes(parent)
        )));
      }
      return {
        passed: found.length >= config.min,
        expected: this.describe(config),
        actual: `${found.length} matching relationship(s) found`,
        evidence: found.slice(0, 5).map((element) => element.describe()),
      };
    },
  },

  {
    kind: 'html.document-structure',
    mode: 'static',
    group: 'html',
    label: L('ساختار سند', 'Document structure'),
    description: L(
      'الزامات پایه‌ای یک سند HTML معتبر را بررسی می‌کند: doctype، زبان، عنوان، charset و ...',
      'Checks the baseline requirements of a valid HTML document: doctype, lang, title, charset, …',
    ),
    fields: [
      field.stringList('requires', {
        required: true,
        label: L('موارد الزامی', 'Required items'),
        options: [
          { value: 'doctype', label: L('اعلان <!DOCTYPE html>', '<!DOCTYPE html> declaration') },
          { value: 'html-lang', label: L('ویژگی lang روی <html>', 'lang attribute on <html>') },
          { value: 'head', label: L('وجود <head>', '<head> element') },
          { value: 'body', label: L('وجود <body>', '<body> element') },
          { value: 'title', label: L('عنوان غیرخالی', 'non-empty <title>') },
          { value: 'meta-charset', label: L('<meta charset>', '<meta charset>') },
          { value: 'viewport', label: L('<meta name="viewport">', '<meta name="viewport">') },
          { value: 'no-parse-errors', label: L('بدون خطای ساختاری', 'no structural parse errors') },
          { value: 'img-alt', label: L('همهٔ تصاویر alt دارند', 'every <img> has alt') },
          { value: 'label-for', label: L('همهٔ label ها for دارند', 'every <label> has for') },
        ],
      }),
    ],
    validate(config) {
      const allowed = [
        'doctype', 'html-lang', 'head', 'body', 'title', 'meta-charset',
        'viewport', 'no-parse-errors', 'img-alt', 'label-for',
      ];
      const requires = requireStringArray(config, 'requires', { itemMax: 40 });
      for (const item of requires) {
        if (!allowed.includes(item)) {
          throw new AssertionConfigError(`Unknown structure requirement "${item}".`, 'requires');
        }
      }
      return { requires };
    },
    describe(config) {
      return `document satisfies: ${config.requires.join(', ')}`;
    },
    evaluate(config, ctx) {
      const { document } = ctx;
      const checks = {
        doctype: () => Boolean(document.doctype) && /^html$/i.test(document.doctype.data.trim()),
        'html-lang': () => {
          const root = queryFirst(document, 'html');
          return Boolean(root && (root.getAttribute('lang') || '').trim());
        },
        head: () => Boolean(queryFirst(document, 'head')),
        body: () => Boolean(queryFirst(document, 'body')),
        title: () => {
          const title = queryFirst(document, 'title');
          return Boolean(title && title.visibleText !== '');
        },
        'meta-charset': () => queryAll(document, 'meta').some((meta) => meta.hasAttribute('charset')
          || (meta.getAttribute('http-equiv') || '').toLowerCase() === 'content-type'),
        viewport: () => queryAll(document, 'meta').some(
          (meta) => (meta.getAttribute('name') || '').toLowerCase() === 'viewport',
        ),
        'no-parse-errors': () => document.diagnostics.filter((entry) => entry.severity === 'warning').length === 0,
        'img-alt': () => {
          const images = queryAll(document, 'img');
          return images.length === 0 || images.every((image) => image.hasAttribute('alt'));
        },
        'label-for': () => {
          const labels = queryAll(document, 'label');
          return labels.length === 0 || labels.every(
            (label) => label.hasAttribute('for') || label.elementChildren.some(
              (child) => ['input', 'select', 'textarea'].includes(child.tagName),
            ),
          );
        },
      };

      const failures = config.requires.filter((requirement) => !checks[requirement]?.());
      return {
        passed: failures.length === 0,
        expected: this.describe(config),
        actual: failures.length === 0 ? 'all requirements satisfied' : `missing: ${failures.join(', ')}`,
        evidence: failures,
      };
    },
  },

  {
    kind: 'html.pattern',
    mode: 'static',
    group: 'html',
    label: L('الگو در HTML', 'HTML pattern'),
    description: L(
      'یک عبارت باقاعده را روی متن خام HTML بررسی می‌کند.',
      'Tests a regular expression against the raw HTML source.',
    ),
    fields: [
      field.regex('pattern', { label: L('الگو (RegExp)', 'Pattern (RegExp)') }),
      field.text('flags', { label: L('پرچم‌ها', 'Flags'), default: 'i', placeholder: 'i' }),
      field.select('expect', [
        { value: 'present', label: L('باید وجود داشته باشد', 'must be present') },
        { value: 'absent', label: L('نباید وجود داشته باشد', 'must be absent') },
      ], { label: L('انتظار', 'Expectation'), default: 'present' }),
    ],
    validate(config) {
      const pattern = requireString(config, 'pattern', { max: 500 });
      const flags = optionalString(config, 'flags', 'i', 10);
      compilePattern(pattern, flags);
      return { pattern, flags, expect: requireEnum(config, 'expect', ['present', 'absent'], 'present') };
    },
    describe(config) {
      return `HTML source ${config.expect === 'present' ? 'matches' : 'does not match'} /${config.pattern}/${config.flags}`;
    },
    evaluate(config, ctx) {
      const regex = compilePattern(config.pattern, config.flags);
      const { result } = safeTest(regex, ctx.html);
      return {
        passed: config.expect === 'present' ? result : !result,
        expected: this.describe(config),
        actual: result ? 'pattern found' : 'pattern not found',
      };
    },
  },

  {
    kind: 'css.selector-exists',
    mode: 'static',
    group: 'css',
    label: L('وجود انتخابگر در CSS', 'CSS selector exists'),
    description: L(
      'بررسی می‌کند قاعده‌ای برای انتخابگر داده‌شده در CSS تعریف شده است.',
      'Checks that a rule is defined for the given selector in the CSS.',
    ),
    fields: [
      field.text('selector', { required: true, label: L('انتخابگر', 'Selector'), placeholder: '.card' }),
      field.boolean('mustBeApplied', {
        label: L('باید حداقل یک عنصر را هم انتخاب کند', 'Must also match at least one element'),
      }),
    ],
    validate(config) {
      const selector = requireString(config, 'selector', { max: 300 });
      return { selector, mustBeApplied: optionalBoolean(config, 'mustBeApplied', false) };
    },
    describe(config) {
      const suffix = config.mustBeApplied ? ' and matches at least one element' : '';
      return `CSS declares a rule for \`${config.selector}\`${suffix}`;
    },
    evaluate(config, ctx) {
      const rules = ctx.stylesheet.rulesFor(config.selector);
      if (rules.length === 0) {
        const known = ctx.stylesheet.allSelectors().slice(0, 8);
        return {
          passed: false,
          expected: this.describe(config),
          actual: 'no rule found for that selector',
          evidence: known.length ? [`selectors present: ${known.join(', ')}`] : [],
        };
      }
      if (config.mustBeApplied) {
        let matched = 0;
        try {
          matched = queryAll(ctx.document, config.selector).length;
        } catch {
          matched = 0;
        }
        if (matched === 0) {
          return {
            passed: false,
            expected: this.describe(config),
            actual: 'the rule exists but selects no element in the HTML',
          };
        }
      }
      return {
        passed: true,
        expected: this.describe(config),
        actual: `${rules.length} rule(s) found`,
      };
    },
  },

  {
    kind: 'css.declaration',
    mode: 'static',
    group: 'css',
    label: L('اعلان CSS', 'CSS declaration'),
    description: L(
      'بررسی می‌کند یک ویژگی CSS با مقدار مشخص برای انتخابگر تعریف شده است. شورت‌هند‌ها نیز شناسایی می‌شوند.',
      'Checks a CSS property/value for a selector. Shorthand declarations are recognised too.',
    ),
    fields: [
      field.text('selector', { required: true, label: L('انتخابگر', 'Selector'), placeholder: '.card' }),
      field.text('property', { required: true, label: L('ویژگی', 'Property'), placeholder: 'display' }),
      field.select('mode', [
        { value: 'exists', label: L('تعریف شده است', 'is declared') },
        { value: 'equals', label: L('برابر است با', 'equals') },
        { value: 'contains', label: L('شامل است', 'contains') },
        { value: 'matches', label: L('با الگو مطابقت دارد', 'matches pattern') },
      ], { label: L('نوع بررسی', 'Check'), default: 'equals' }),
      field.text('value', { label: L('مقدار', 'Value'), placeholder: 'flex' }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'mode', ['exists', 'equals', 'contains', 'matches'], 'equals');
      const value = mode === 'exists' ? optionalString(config, 'value') : requireString(config, 'value', { max: 500 });
      if (mode === 'matches') compilePattern(value);
      const property = requireString(config, 'property', { max: 100 }).trim().toLowerCase();
      if (!/^-{0,2}[a-z][a-z0-9-]*$/.test(property)) {
        throw new AssertionConfigError('"property" is not a valid CSS property name.', 'property');
      }
      return { selector: requireString(config, 'selector', { max: 300 }), property, mode, value };
    },
    describe(config) {
      if (config.mode === 'exists') return `\`${config.selector}\` declares \`${config.property}\``;
      const verb = { equals: 'is', contains: 'contains', matches: 'matches' }[config.mode];
      return `\`${config.selector} { ${config.property} }\` ${verb} \`${config.value}\``;
    },
    evaluate(config, ctx) {
      const matches = ctx.stylesheet.declarationsFor(config.selector, config.property);
      if (matches.length === 0) {
        const declared = ctx.stylesheet.propertiesFor(config.selector);
        return {
          passed: false,
          expected: this.describe(config),
          actual: declared.length
            ? `\`${config.property}\` is not declared; found: ${declared.join(', ')}`
            : `no rule found for \`${config.selector}\``,
        };
      }
      if (config.mode === 'exists') {
        return { passed: true, expected: this.describe(config), actual: 'the property is declared' };
      }

      const actual = ctx.stylesheet.valueOf(config.selector, config.property);
      let passed = false;
      if (config.mode === 'equals') passed = valuesEqual(actual, config.value);
      else if (config.mode === 'contains') passed = valueContains(actual, config.value);
      else passed = safeTest(compilePattern(config.value, 'i'), String(actual ?? '')).result;

      const viaShorthand = matches[matches.length - 1].viaShorthand;
      return {
        passed,
        expected: this.describe(config),
        actual: `${config.property}: ${clip(actual, 120)}${viaShorthand ? ` (via \`${viaShorthand}\` shorthand)` : ''}`,
      };
    },
  },

  {
    kind: 'css.responsive',
    mode: 'static',
    group: 'css',
    label: L('طراحی واکنش‌گرا', 'Responsive design'),
    description: L(
      'وجود media query و تعداد قواعد داخل آن را بررسی می‌کند.',
      'Checks that media queries exist and how many rules live inside them.',
    ),
    fields: [
      field.number('minMediaQueries', { label: L('حداقل تعداد media query', 'Minimum media queries'), default: 1, min: 1, max: 50 }),
      field.number('minRulesInside', { label: L('حداقل قواعد درون آن‌ها', 'Minimum rules inside them'), default: 1, min: 0, max: 500 }),
      field.text('conditionContains', { label: L('شرط شامل باشد (اختیاری)', 'Condition contains (optional)'), placeholder: 'max-width' }),
    ],
    validate(config) {
      return {
        minMediaQueries: optionalNumber(config, 'minMediaQueries', 1, { min: 1, max: 50 }),
        minRulesInside: optionalNumber(config, 'minRulesInside', 1, { min: 0, max: 500 }),
        conditionContains: optionalString(config, 'conditionContains', '', 200),
      };
    },
    describe(config) {
      const condition = config.conditionContains ? ` containing "${config.conditionContains}"` : '';
      return `at least ${config.minMediaQueries} media query${condition} with ${config.minRulesInside}+ rule(s) inside`;
    },
    evaluate(config, ctx) {
      let queries = ctx.stylesheet.mediaQueries();
      if (config.conditionContains) {
        const needle = config.conditionContains.toLowerCase();
        queries = queries.filter((query) => query.toLowerCase().includes(needle));
      }
      const inside = ctx.stylesheet.responsiveRules().filter((rule) => !config.conditionContains
        || rule.conditions.some((condition) => condition.toLowerCase().includes(config.conditionContains.toLowerCase()))).length;

      return {
        passed: queries.length >= config.minMediaQueries && inside >= config.minRulesInside,
        expected: this.describe(config),
        actual: `${queries.length} media query/queries, ${inside} rule(s) inside`,
        evidence: queries.slice(0, 5),
      };
    },
  },

  {
    kind: 'css.pattern',
    mode: 'static',
    group: 'css',
    label: L('الگو در CSS', 'CSS pattern'),
    description: L(
      'یک عبارت باقاعده را روی متن خام CSS بررسی می‌کند.',
      'Tests a regular expression against the raw CSS source.',
    ),
    fields: [
      field.regex('pattern', { label: L('الگو (RegExp)', 'Pattern (RegExp)') }),
      field.text('flags', { label: L('پرچم‌ها', 'Flags'), default: 'i' }),
      field.select('expect', [
        { value: 'present', label: L('باید وجود داشته باشد', 'must be present') },
        { value: 'absent', label: L('نباید وجود داشته باشد', 'must be absent') },
      ], { label: L('انتظار', 'Expectation'), default: 'present' }),
    ],
    validate(config) {
      const pattern = requireString(config, 'pattern', { max: 500 });
      const flags = optionalString(config, 'flags', 'i', 10);
      compilePattern(pattern, flags);
      return { pattern, flags, expect: requireEnum(config, 'expect', ['present', 'absent'], 'present') };
    },
    describe(config) {
      return `CSS source ${config.expect === 'present' ? 'matches' : 'does not match'} /${config.pattern}/${config.flags}`;
    },
    evaluate(config, ctx) {
      const { result } = safeTest(compilePattern(config.pattern, config.flags), ctx.css);
      return {
        passed: config.expect === 'present' ? result : !result,
        expected: this.describe(config),
        actual: result ? 'pattern found' : 'pattern not found',
      };
    },
  },

  {
    kind: 'js.uses-api',
    mode: 'static',
    group: 'js',
    label: L('استفاده از API', 'Uses API'),
    description: L(
      'بررسی می‌کند کد جاوااسکریپت از APIهای خواسته‌شده استفاده کرده است. رشته‌ها و کامنت‌ها نادیده گرفته می‌شوند.',
      'Checks the JavaScript uses the required APIs. Strings and comments are excluded.',
    ),
    fields: [
      field.stringList('apis', {
        required: true,
        label: L('APIها', 'APIs'),
        options: [...Object.keys(KNOWN_APIS), ...Object.keys(RISKY_APIS)]
          .map((name) => ({ value: name, label: L(name, name) })),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه استفاده شده باشند', 'all must be used') },
        { value: 'any', label: L('حداقل یکی استفاده شده باشد', 'any must be used') },
        { value: 'none', label: L('هیچ‌کدام استفاده نشده باشند', 'none may be used') },
      ], { label: L('حالت', 'Mode'), default: 'all' }),
    ],
    validate(config) {
      return {
        apis: requireStringArray(config, 'apis', { itemMax: 80 }),
        mode: requireEnum(config, 'mode', ['all', 'any', 'none'], 'all'),
      };
    },
    describe(config) {
      const verb = { all: 'uses all of', any: 'uses at least one of', none: 'uses none of' }[config.mode];
      return `JavaScript ${verb}: ${config.apis.join(', ')}`;
    },
    evaluate(config, ctx) {
      const used = config.apis.filter((api) => ctx.js.usesApi(api));
      const missing = config.apis.filter((api) => !used.includes(api));
      const passed = {
        all: missing.length === 0,
        any: used.length > 0,
        none: used.length === 0,
      }[config.mode];
      return {
        passed,
        expected: this.describe(config),
        actual: config.mode === 'none'
          ? (used.length ? `found forbidden usage: ${used.join(', ')}` : 'none of them are used')
          : (used.length ? `used: ${used.join(', ')}` : 'none of them are used'),
        evidence: config.mode === 'none' ? used : missing.map((api) => `missing: ${api}`),
      };
    },
  },

  {
    kind: 'js.event-listener',
    mode: 'static',
    group: 'js',
    label: L('شنونده رویداد', 'Event listener'),
    description: L(
      'بررسی می‌کند برای رویدادهای خواسته‌شده شنونده ثبت شده است (addEventListener یا onX).',
      'Checks that listeners are registered for the required events (addEventListener or onX).',
    ),
    fields: [
      field.stringList('events', {
        required: true,
        label: L('رویدادها', 'Events'),
        default: ['click'],
        options: ['click', 'submit', 'input', 'change', 'keydown', 'keyup', 'mouseover', 'mouseout', 'load', 'DOMContentLoaded', 'focus', 'blur']
          .map((name) => ({ value: name, label: L(name, name) })),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه', 'all of them') },
        { value: 'any', label: L('حداقل یکی', 'any of them') },
      ], { label: L('حالت', 'Mode'), default: 'all' }),
      field.selector('onSelector', {
        required: false,
        label: L('روی این انتخابگر (اختیاری)', 'On this selector (optional)'),
        help: L(
          'در صورت تکمیل، بررسی می‌شود که همین انتخابگر هم در کد ارجاع داده شده باشد.',
          'When set, the code must also reference this selector.',
        ),
      }),
    ],
    validate(config) {
      const result = {
        events: requireStringArray(config, 'events', { itemMax: 40 }),
        mode: requireEnum(config, 'mode', ['all', 'any'], 'all'),
      };
      const onSelector = optionalString(config, 'onSelector', '', 300);
      if (onSelector.trim()) result.onSelector = onSelector.trim();
      return result;
    },
    describe(config) {
      const target = config.onSelector ? ` on \`${config.onSelector}\`` : '';
      const verb = config.mode === 'all' ? 'listens for all of' : 'listens for at least one of';
      return `JavaScript ${verb}: ${config.events.join(', ')}${target}`;
    },
    evaluate(config, ctx) {
      const registered = ctx.js.eventTypes();
      const found = config.events.filter((event) => registered.includes(event));
      let passed = config.mode === 'all' ? found.length === config.events.length : found.length > 0;

      let selectorNote = '';
      if (passed && config.onSelector) {
        const referenced = ctx.js.referencedSelectors();
        const normalised = normaliseSelector(config.onSelector);
        const hit = referenced.some((entry) => normaliseSelector(entry) === normalised);
        if (!hit) {
          passed = false;
          selectorNote = `; the code never references \`${config.onSelector}\` (found: ${referenced.join(', ') || 'none'})`;
        }
      }
      return {
        passed,
        expected: this.describe(config),
        actual: `${registered.length ? `listeners found for: ${registered.join(', ')}` : 'no event listener found'}${selectorNote}`,
      };
    },
  },

  {
    kind: 'js.pattern',
    mode: 'static',
    group: 'js',
    label: L('الگو در JavaScript', 'JavaScript pattern'),
    description: L(
      'یک عبارت باقاعده را روی کد جاوااسکریپت بررسی می‌کند. به‌صورت پیش‌فرض رشته‌ها و کامنت‌ها حذف می‌شوند تا نتوان تست را دور زد.',
      'Tests a regular expression against the JavaScript. Strings and comments are stripped by default so the test cannot be gamed.',
    ),
    fields: [
      field.regex('pattern', { label: L('الگو (RegExp)', 'Pattern (RegExp)') }),
      field.text('flags', { label: L('پرچم‌ها', 'Flags'), default: '' }),
      field.select('scope', [
        { value: 'code', label: L('فقط کد (بدون رشته و کامنت)', 'code only (no strings/comments)') },
        { value: 'source', label: L('متن کامل', 'full source') },
      ], { label: L('دامنه', 'Scope'), default: 'code' }),
      field.select('expect', [
        { value: 'present', label: L('باید وجود داشته باشد', 'must be present') },
        { value: 'absent', label: L('نباید وجود داشته باشد', 'must be absent') },
      ], { label: L('انتظار', 'Expectation'), default: 'present' }),
      field.number('minCount', { label: L('حداقل تعداد تکرار', 'Minimum occurrences'), default: 1, min: 1, max: 100 }),
    ],
    validate(config) {
      const pattern = requireString(config, 'pattern', { max: 500 });
      const flags = optionalString(config, 'flags', '', 10);
      compilePattern(pattern, flags);
      return {
        pattern,
        flags,
        scope: requireEnum(config, 'scope', ['code', 'source'], 'code'),
        expect: requireEnum(config, 'expect', ['present', 'absent'], 'present'),
        minCount: optionalNumber(config, 'minCount', 1, { min: 1, max: 100 }),
      };
    },
    describe(config) {
      const where = config.scope === 'code' ? 'code (strings/comments excluded)' : 'source';
      if (config.expect === 'absent') return `JavaScript ${where} does not match /${config.pattern}/${config.flags}`;
      const times = config.minCount > 1 ? ` at least ${config.minCount} times` : '';
      return `JavaScript ${where} matches /${config.pattern}/${config.flags}${times}`;
    },
    evaluate(config, ctx) {
      const haystack = config.scope === 'code' ? ctx.js.code : ctx.js.source;
      const globalFlags = config.flags.includes('g') ? config.flags : `${config.flags}g`;
      const regex = compilePattern(config.pattern, globalFlags);
      const matches = haystack.match(regex);
      const count = matches ? matches.length : 0;
      const passed = config.expect === 'present' ? count >= config.minCount : count === 0;
      return {
        passed,
        expected: this.describe(config),
        actual: `${count} occurrence(s) found`,
        evidence: matches ? matches.slice(0, 3).map((match) => clip(match, 80)) : [],
      };
    },
  },

  {
    kind: 'js.metric',
    mode: 'static',
    group: 'js',
    label: L('سنجهٔ کد', 'Code metric'),
    description: L(
      'یک سنجهٔ ساختاری کد (تعداد توابع، خطوط، عمق تودرتویی و ...) را با مقدار مرجع مقایسه می‌کند.',
      'Compares a structural code metric (function count, lines, nesting depth, …) against a threshold.',
    ),
    fields: [
      field.select('metric', [
        { value: 'functionCount', label: L('تعداد توابع', 'function count') },
        { value: 'declarationCount', label: L('تعداد اعلان متغیر', 'variable declarations') },
        { value: 'lines', label: L('تعداد خطوط', 'total lines') },
        { value: 'nonEmptyLines', label: L('خطوط غیرخالی', 'non-empty lines') },
        { value: 'commentCount', label: L('تعداد کامنت', 'comment count') },
        { value: 'maxNestingDepth', label: L('بیشترین عمق تودرتویی', 'max nesting depth') },
        { value: 'characters', label: L('تعداد کاراکتر', 'character count') },
      ], { label: L('سنجه', 'Metric'), default: 'functionCount' }),
      field.select('operator', [
        { value: '>=', label: '>=' },
        { value: '<=', label: '<=' },
        { value: '==', label: '==' },
        { value: '>', label: '>' },
        { value: '<', label: '<' },
      ], { label: L('عملگر', 'Operator'), default: '>=' }),
      field.number('value', { required: true, label: L('مقدار', 'Value'), default: 1, min: 0, max: 100000 }),
    ],
    validate(config) {
      return {
        metric: requireEnum(config, 'metric', [
          'functionCount', 'declarationCount', 'lines', 'nonEmptyLines',
          'commentCount', 'maxNestingDepth', 'characters',
        ], 'functionCount'),
        operator: requireEnum(config, 'operator', ['>=', '<=', '==', '>', '<'], '>='),
        value: optionalNumber(config, 'value', 1, { min: 0, max: 100000 }),
      };
    },
    describe(config) {
      return `JavaScript ${config.metric} ${config.operator} ${config.value}`;
    },
    evaluate(config, ctx) {
      const metrics = ctx.js.metrics();
      const actual = metrics[config.metric] ?? 0;
      const passed = {
        '>=': actual >= config.value,
        '<=': actual <= config.value,
        '==': actual === config.value,
        '>': actual > config.value,
        '<': actual < config.value,
      }[config.operator];
      return { passed, expected: this.describe(config), actual: `${config.metric} = ${actual}` };
    },
  },

  {
    kind: 'js.no-syntax-errors',
    mode: 'static',
    group: 'js',
    label: L('نبود خطای آشکار نحوی', 'No obvious syntax errors'),
    description: L(
      'توازن پرانتزها و آکولادها را بررسی می‌کند. کد هرگز اجرا نمی‌شود؛ این بررسی صرفاً واژگانی است.',
      'Checks bracket balance. The code is never executed — this is a purely lexical check.',
    ),
    fields: [],
    validate() {
      return {};
    },
    describe() {
      return 'JavaScript brackets are balanced';
    },
    evaluate(_config, ctx) {
      const balance = ctx.js.bracketBalance();
      return {
        passed: balance.balanced,
        expected: 'balanced brackets',
        actual: balance.balanced ? 'brackets are balanced' : `${balance.reason} at character ${balance.position}`,
      };
    },
  },

  {
    kind: 'js.no-risky-apis',
    mode: 'static',
    group: 'js',
    label: L('نبود APIهای پرخطر', 'No risky APIs'),
    description: L(
      'استفاده از eval، document.write، alert و مانند آن‌ها را ممنوع می‌کند.',
      'Forbids eval, document.write, alert and similar APIs.',
    ),
    fields: [
      field.stringList('forbidden', {
        label: L('موارد ممنوع', 'Forbidden APIs'),
        default: ['eval', 'new Function', 'document.write'],
        options: Object.keys(RISKY_APIS).map((name) => ({ value: name, label: L(name, name) })),
      }),
    ],
    validate(config) {
      const forbidden = config.forbidden === undefined
        ? ['eval', 'new Function', 'document.write']
        : requireStringArray(config, 'forbidden', { min: 1, itemMax: 60 });
      return { forbidden };
    },
    describe(config) {
      return `JavaScript avoids: ${config.forbidden.join(', ')}`;
    },
    evaluate(config, ctx) {
      const used = config.forbidden.filter((api) => ctx.js.usesApi(api));
      return {
        passed: used.length === 0,
        expected: this.describe(config),
        actual: used.length ? `found: ${used.join(', ')}` : 'none of the forbidden APIs are used',
        evidence: used,
      };
    },
  },

  {
    kind: 'runtime.behavior',
    mode: 'runtime',
    group: 'runtime',
    label: L('رفتار زنده (در sandbox)', 'Live behaviour (sandboxed)'),
    description: L(
      'مجموعه‌ای از تعامل‌ها (کلیک، تایپ و ...) را در iframe ایزوله اجرا و سپس نتیجه را در DOM بررسی می‌کند. این تست در مرورگر اجرا می‌شود و نتیجهٔ آن «تأییدنشده» علامت می‌خورد.',
      'Runs a sequence of interactions (click, type, …) inside the isolated iframe and asserts on the resulting DOM. Executed in the browser, so its result is recorded as unverified.',
    ),
    fields: [
      {
        name: 'steps',
        type: 'steps',
        required: true,
        label: L('گام‌ها', 'Steps'),
        help: L('هر گام: نوع کنش، انتخابگر و مقدار.', 'Each step: action, selector and value.'),
        default: [{ action: 'click', selector: '#btn', value: '' }],
        actions: [
          { value: 'click', label: L('کلیک', 'click'), needsSelector: true },
          { value: 'input', label: L('تایپ در ورودی', 'type into input'), needsSelector: true, needsValue: true },
          { value: 'change', label: L('تغییر مقدار', 'change value'), needsSelector: true, needsValue: true },
          { value: 'submit', label: L('ارسال فرم', 'submit form'), needsSelector: true },
          { value: 'keydown', label: L('فشردن کلید', 'key down'), needsSelector: true, needsValue: true },
          { value: 'focus', label: L('فوکوس', 'focus'), needsSelector: true },
          { value: 'wait', label: L('انتظار (میلی‌ثانیه)', 'wait (ms)'), needsValue: true },
        ],
      },
      field.selector('assertSelector', { label: L('انتخابگر بررسی', 'Assertion selector') }),
      field.select('assertType', [
        { value: 'text', label: L('متن عنصر', 'element text') },
        { value: 'value', label: L('مقدار ورودی', 'input value') },
        { value: 'exists', label: L('وجود عنصر', 'element exists') },
        { value: 'count', label: L('تعداد عناصر', 'element count') },
        { value: 'attribute', label: L('ویژگی', 'attribute') },
        { value: 'class', label: L('کلاس', 'class') },
        { value: 'style', label: L('سبک محاسبه‌شده', 'computed style') },
      ], { label: L('نوع بررسی', 'Assertion type'), default: 'text' }),
      field.text('assertName', {
        label: L('نام ویژگی/سبک/کلاس', 'Attribute / style / class name'),
        placeholder: 'data-state',
      }),
      field.select('assertMode', COMPARISON_OPTIONS, { label: L('نوع مقایسه', 'Comparison'), default: 'equals' }),
      field.text('assertValue', { label: L('مقدار مورد انتظار', 'Expected value') }),
      field.number('timeoutMs', { label: L('مهلت اجرا (ms)', 'Timeout (ms)'), default: 2000, min: 100, max: 10000 }),
    ],
    validate(config) {
      const rawSteps = Array.isArray(config.steps) ? config.steps : [];
      if (rawSteps.length === 0) throw new AssertionConfigError('"steps" must contain at least one step.', 'steps');
      if (rawSteps.length > 25) throw new AssertionConfigError('"steps" must contain at most 25 steps.', 'steps');

      const allowedActions = ['click', 'input', 'change', 'submit', 'keydown', 'focus', 'wait'];
      const steps = rawSteps.map((step, index) => {
        const action = step?.action;
        if (!allowedActions.includes(action)) {
          throw new AssertionConfigError(`Step ${index + 1}: unknown action "${action}".`, 'steps');
        }
        const entry = { action };
        if (action !== 'wait') {
          const selector = typeof step.selector === 'string' ? step.selector.trim() : '';
          if (!selector) throw new AssertionConfigError(`Step ${index + 1}: "selector" is required.`, 'steps');
          try {
            parseSelector(selector);
          } catch (error) {
            throw new AssertionConfigError(`Step ${index + 1}: invalid selector — ${error.message}`, 'steps');
          }
          entry.selector = selector;
        }
        if (['input', 'change', 'keydown', 'wait'].includes(action)) {
          entry.value = String(step.value ?? '').slice(0, 500);
        }
        return entry;
      });

      const assertType = requireEnum(config, 'assertType',
        ['text', 'value', 'exists', 'count', 'attribute', 'class', 'style'], 'text');
      const needsName = ['attribute', 'style', 'class'].includes(assertType);
      const assertName = needsName
        ? requireString(config, 'assertName', { max: 100 })
        : optionalString(config, 'assertName');
      const needsValue = !['exists'].includes(assertType);
      const assertMode = requireEnum(config, 'assertMode',
        COMPARISON_OPTIONS.map((option) => option.value), 'equals');
      const assertValue = needsValue && assertMode !== 'non-empty'
        ? requireString(config, 'assertValue', { max: 1000 })
        : optionalString(config, 'assertValue');
      if (assertMode === 'matches') compilePattern(assertValue);

      return {
        steps,
        assertSelector: validateSelector(config, 'assertSelector'),
        assertType,
        assertName,
        assertMode,
        assertValue,
        timeoutMs: optionalNumber(config, 'timeoutMs', 2000, { min: 100, max: 10000 }),
      };
    },
    describe(config) {
      const steps = config.steps
        .map((step) => (step.action === 'wait' ? `wait ${step.value}ms` : `${step.action} ${step.selector}`))
        .join(' → ');
      const subject = {
        text: 'text', value: 'value', exists: 'existence', count: 'count',
        attribute: `attribute \`${config.assertName}\``,
        class: `class \`${config.assertName}\``,
        style: `computed \`${config.assertName}\``,
      }[config.assertType];
      return `after [${steps}], ${subject} of \`${config.assertSelector}\` ${describeComparison(config.assertMode, config.assertValue)}`;
    },
    evaluate(config) {
      return {
        passed: false,
        skipped: true,
        expected: this.describe(config),
        actual: 'requires a live DOM — evaluated in the browser sandbox, not on the server',
      };
    },
  },

  {
    kind: 'runtime.no-errors',
    mode: 'runtime',
    group: 'runtime',
    label: L('بدون خطای زمان اجرا', 'No runtime errors'),
    description: L(
      'بررسی می‌کند اجرای کد در sandbox هیچ خطایی در کنسول تولید نکند.',
      'Checks that running the code in the sandbox throws no console errors.',
    ),
    fields: [
      field.number('timeoutMs', { label: L('مهلت اجرا (ms)', 'Timeout (ms)'), default: 1500, min: 100, max: 10000 }),
    ],
    validate(config) {
      return { timeoutMs: optionalNumber(config, 'timeoutMs', 1500, { min: 100, max: 10000 }) };
    },
    describe() {
      return 'the page runs without throwing a JavaScript error';
    },
    evaluate(config) {
      return {
        passed: false,
        skipped: true,
        expected: this.describe(config),
        actual: 'requires execution — evaluated in the browser sandbox, not on the server',
      };
    },
  },

  ...['jest', 'cypress', 'command'].map((judge) => ({
    kind: `${judge}.case`,
    mode: 'worker',
    group: judge,
    label: {
      jest: L('یک تست Jest', 'A Jest test'),
      cypress: L('یک سناریوی Cypress', 'A Cypress test'),
      command: L('یک مورد از خروجی دستور', 'A case from the command report'),
    }[judge],
    description: {
      jest: L(
        'یک تست مشخص از بستهٔ Jest شما. نتیجه در کارگر ایزوله به‌دست می‌آید.',
        'One named test from your Jest bundle, decided in an isolated worker.',
      ),
      cypress: L(
        'یک سناریوی مشخص از بستهٔ Cypress شما، روی پروژهٔ سروشدهٔ دانشجو.',
        "One named spec from your Cypress bundle, run against the student's served project.",
      ),
      command: L(
        'یک مورد از گزارش JUnit/TAP که دستور شما تولید می‌کند.',
        'One case from the JUnit or TAP report your command produces.',
      ),
    }[judge],
    fields: [
      field.text('testName', {
        label: L('نام تست', 'Test name'),
        help: L(
          'باید با نام کامل تست در بستهٔ شما مطابقت کند. اگر خالی بماند، بر اساس ترتیب تطبیق داده می‌شود.',
          'Must match the full test name in your bundle. Left empty, cases are matched positionally.',
        ),
        default: '',
      }),
    ],
    validate(config) {
      return { testName: String(config.testName || '').trim().slice(0, 300) };
    },
    describe(config) {
      return config.testName
        ? `the ${judge} test "${config.testName}" passes`
        : `the corresponding ${judge} case passes`;
    },
    evaluate(config) {
      return {
        passed: false,
        skipped: true,
        pending: true,
        expected: this.describe(config),
        actual: `requires execution — queued for a ${judge} worker`,
      };
    },
  })),
];

const ALL_ASSERTIONS = [...ASSERTIONS, ...EXTRA_ASSERTIONS, ...MORE_ASSERTIONS];

const BY_KIND = new Map(ALL_ASSERTIONS.map((assertion) => [assertion.kind, assertion]));

function getAssertion(kind) {
  return BY_KIND.get(kind);
}

function listKinds() {
  return ALL_ASSERTIONS.map((assertion) => assertion.kind);
}

function catalogue() {
  return ALL_ASSERTIONS.map((assertion) => ({
    kind: assertion.kind,
    mode: assertion.mode,
    group: assertion.group,
    label: assertion.label,
    description: assertion.description,
    fields: assertion.fields,
  }));
}

function validateConfig(kind, config) {
  const assertion = getAssertion(kind);
  if (!assertion) throw new AssertionConfigError(`Unknown assertion kind "${kind}".`, 'kind');
  const normalised = assertion.validate(config && typeof config === 'object' ? config : {});
  return { assertion, config: normalised };
}

module.exports = {
  ASSERTIONS: ALL_ASSERTIONS,
  AssertionConfigError,
  catalogue,
  getAssertion,
  listKinds,
  validateConfig,
  compilePattern,
  compareText,
  field,
  L,
  COMPARISON_OPTIONS,
  requireString,
  optionalString,
  optionalNumber,
  optionalBoolean,
  requireEnum,
  requireStringArray,
  validateSelector,
  safeTest,
  describeComparison,
  clip,
};
