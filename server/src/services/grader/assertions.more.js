'use strict';

const {
  field, L, AssertionConfigError,
  requireString, optionalString, optionalNumber, requireStringArray,
  requireEnum, validateSelector, compareText, clip,
} = require('./assertion-helpers');

const { queryAll, queryFirst } = require('../../lib/selector/query');
const { valuesEqual, valueContains } = require('../../lib/css/stylesheet');
const { compareNumbers, describeNumeric, NUMERIC_COMPARISONS } = require('./assertions.extra');

const show = (element) => clip(element.describe ? element.describe() : String(element), 160);
const textOf = (element) => String(element.textContent || '').replace(/\s+/g, ' ').trim();

const ARIA_ASSERTIONS = [
  {
    kind: 'aria.attribute',
    mode: 'static',
    group: 'a11y',
    label: L('ویژگی ARIA', 'ARIA attribute'),
    description: L(
      'وجود یا مقدار یک ویژگی aria-* را روی عناصر منطبق بررسی می‌کند.',
      'Checks an aria-* attribute on the matching elements.',
    ),
    fields: [
      field.selector('selector', { required: true, label: L('انتخابگر', 'Selector') }),
      field.text('attribute', {
        required: true, default: 'aria-label', label: L('ویژگی', 'Attribute'),
      }),
      field.select('mode', [
        { value: 'exists', label: L('وجود دارد', 'exists') },
        { value: 'equals', label: L('برابر است', 'equals') },
        { value: 'contains', label: L('شامل است', 'contains') },
        { value: 'absent', label: L('وجود ندارد', 'absent') },
      ], { required: true, default: 'exists', label: L('حالت', 'Mode') }),
      field.text('value', { label: L('مقدار', 'Value') }),
      field.boolean('allElements', {
        default: true,
        label: L('همهٔ عناصر', 'Every match'),
        help: L('اگر خاموش باشد، یک تطابق کافی است.', 'When off, one match is enough.'),
      }),
    ],
    validate(config) {
      const attribute = requireString(config, 'attribute', { max: 60 }).toLowerCase();
      if (!attribute.startsWith('aria-') && attribute !== 'role') {
        throw new AssertionConfigError(
          'This assertion is for aria-* attributes and role. Use html.attribute for the rest.',
          'attribute',
        );
      }
      const mode = requireEnum(config, 'mode', ['exists', 'equals', 'contains', 'absent'], 'exists');
      return {
        selector: validateSelector(config, 'selector'),
        attribute,
        mode,
        value: ['equals', 'contains'].includes(mode)
          ? requireString(config, 'value', { max: 200 })
          : optionalString(config, 'value'),
        allElements: config.allElements !== false,
      };
    },
    describe(config) {
      const target = config.allElements ? 'every' : 'at least one';
      if (config.mode === 'exists') return `${target} \`${config.selector}\` has \`${config.attribute}\``;
      if (config.mode === 'absent') return `no \`${config.selector}\` has \`${config.attribute}\``;
      return `${target} \`${config.selector}\` has \`${config.attribute}\` ${config.mode} "${config.value}"`;
    },
    evaluate(config, ctx) {
      const elements = queryAll(ctx.document, config.selector);
      if (elements.length === 0) {
        return { passed: false, expected: this.describe(config), actual: `no element matches \`${config.selector}\`` };
      }

      const failures = [];
      let satisfied = 0;

      for (const element of elements) {
        const present = element.getAttribute(config.attribute);
        const has = present !== null && present !== undefined;

        let ok;
        if (config.mode === 'exists') ok = has && String(present).trim() !== '';
        else if (config.mode === 'absent') ok = !has;
        else if (!has) ok = false;
        else ok = compareText(String(present), config.mode, config.value, { caseSensitive: false });

        if (ok) satisfied += 1;
        else failures.push(show(element));
      }

      const passed = config.allElements ? failures.length === 0 : satisfied > 0;
      return {
        passed,
        expected: this.describe(config),
        actual: passed
          ? `${satisfied} of ${elements.length} matched`
          : `${failures.length} of ${elements.length} did not`,
        evidence: failures.slice(0, 6),
      };
    },
  },

  {
    kind: 'aria.role',
    mode: 'static',
    group: 'a11y',
    label: L('نقش ARIA', 'ARIA role'),
    description: L(
      'بررسی می‌کند چند عنصر با نقش مشخص وجود دارد.',
      'Counts the elements carrying a given ARIA role.',
    ),
    fields: [
      field.text('role', { required: true, default: 'tab', label: L('نقش', 'Role') }),
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 1, min: 0, max: 500, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        role: requireString(config, 'role', { max: 40 }).toLowerCase(),
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 500 }),
      };
    },
    describe(config) {
      return `the number of elements with role="${config.role}" is ${describeNumeric(config.comparison, config.count)}`;
    },
    evaluate(config, ctx) {
      const matches = queryAll(ctx.document, `[role="${config.role}"]`);
      return {
        passed: compareNumbers(matches.length, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${matches.length}`,
        evidence: matches.slice(0, 5).map(show),
      };
    },
  },

  {
    kind: 'aria.labelled-control',
    mode: 'static',
    group: 'a11y',
    label: L('نام دسترس‌پذیر', 'Accessible name'),
    description: L(
      'بررسی می‌کند هر عنصر منطبق نامی دارد: متن، aria-label، aria-labelledby یا برچسب متناظر.',
      'Checks every match has an accessible name: text, aria-label, aria-labelledby, or an associated label.',
    ),
    fields: [
      field.selector('selector', {
        required: true, default: 'button', label: L('انتخابگر', 'Selector'),
      }),
    ],
    validate(config) {
      return { selector: validateSelector(config, 'selector') };
    },
    describe(config) {
      return `every \`${config.selector}\` has an accessible name`;
    },
    evaluate(config, ctx) {
      const elements = queryAll(ctx.document, config.selector);
      if (elements.length === 0) {
        return { passed: false, expected: this.describe(config), actual: `no element matches \`${config.selector}\`` };
      }

      const unnamed = elements.filter((element) => {
        if (textOf(element)) return false;
        if (String(element.getAttribute('aria-label') || '').trim()) return false;
        if (String(element.getAttribute('aria-labelledby') || '').trim()) return false;
        if (String(element.getAttribute('title') || '').trim()) return false;

        const images = queryAll(element, 'img');
        if (images.some((image) => String(image.getAttribute('alt') || '').trim())) return false;

        const id = element.getAttribute('id');
        if (id && queryAll(ctx.document, `label[for="${id}"]`).some((label) => textOf(label))) return false;

        return true;
      });

      return {
        passed: unnamed.length === 0,
        expected: this.describe(config),
        actual: unnamed.length === 0
          ? `all ${elements.length} are named`
          : `${unnamed.length} of ${elements.length} have no accessible name`,
        evidence: unnamed.slice(0, 6).map(show),
      };
    },
  },
];

const STRUCTURE_ASSERTIONS = [
  {
    kind: 'html.sibling-order',
    mode: 'static',
    group: 'html',
    label: L('ترتیب هم‌نیاها', 'Sibling order'),
    description: L(
      'بررسی می‌کند دو عنصر داخل یک والد مشترک، به ترتیب درست آمده‌اند.',
      'Checks two elements appear in order inside a shared parent.',
    ),
    fields: [
      field.selector('parentSelector', { required: true, default: 'body', label: L('والد', 'Parent') }),
      field.selector('firstSelector', { required: true, label: L('اول', 'First') }),
      field.selector('secondSelector', { required: true, label: L('دوم', 'Second') }),
    ],
    validate(config) {
      return {
        parentSelector: validateSelector(config, 'parentSelector'),
        firstSelector: validateSelector(config, 'firstSelector'),
        secondSelector: validateSelector(config, 'secondSelector'),
      };
    },
    describe(config) {
      return `\`${config.firstSelector}\` comes before \`${config.secondSelector}\` inside \`${config.parentSelector}\``;
    },
    evaluate(config, ctx) {
      const parent = queryFirst(ctx.document, config.parentSelector);
      if (!parent) {
        return { passed: false, expected: this.describe(config), actual: `no \`${config.parentSelector}\`` };
      }

      const order = [...parent.descendants()].filter((node) => node.type === 'element');
      const first = queryAll(parent, config.firstSelector)[0];
      const second = queryAll(parent, config.secondSelector)[0];

      const firstAt = first ? order.indexOf(first) : -1;
      const secondAt = second ? order.indexOf(second) : -1;

      if (firstAt === -1 || secondAt === -1) {
        return {
          passed: false,
          expected: this.describe(config),
          actual: firstAt === -1
            ? `\`${config.firstSelector}\` is not inside \`${config.parentSelector}\``
            : `\`${config.secondSelector}\` is not inside \`${config.parentSelector}\``,
        };
      }

      return {
        passed: firstAt < secondAt,
        expected: this.describe(config),
        actual: firstAt < secondAt ? 'in order' : 'the second one comes first',
      };
    },
  },

  {
    kind: 'html.attribute-unique',
    mode: 'static',
    group: 'html',
    label: L('یکتایی ویژگی', 'Unique attribute values'),
    description: L(
      'بررسی می‌کند مقدار یک ویژگی روی عناصر منطبق تکراری نیست — مثل name در گروه رادیو یا for در برچسب‌ها.',
      'Checks an attribute value is not repeated across the matches — a for on labels, a value in a select.',
    ),
    fields: [
      field.selector('selector', { required: true, default: 'label', label: L('انتخابگر', 'Selector') }),
      field.text('attribute', { required: true, default: 'for', label: L('ویژگی', 'Attribute') }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config, 'selector'),
        attribute: requireString(config, 'attribute', { max: 60 }),
      };
    },
    describe(config) {
      return `no two \`${config.selector}\` share a \`${config.attribute}\``;
    },
    evaluate(config, ctx) {
      const elements = queryAll(ctx.document, config.selector);
      const seen = new Map();
      const duplicates = [];

      for (const element of elements) {
        const value = element.getAttribute(config.attribute);
        if (value === null || value === undefined || String(value).trim() === '') continue;
        const key = String(value);
        if (seen.has(key)) duplicates.push(`${config.attribute}="${key}"`);
        else seen.set(key, element);
      }

      return {
        passed: duplicates.length === 0,
        expected: this.describe(config),
        actual: duplicates.length === 0
          ? `${seen.size} distinct value(s)`
          : `${duplicates.length} repeated value(s)`,
        evidence: [...new Set(duplicates)].slice(0, 6),
      };
    },
  },

  {
    kind: 'html.child-count',
    mode: 'static',
    group: 'html',
    label: L('تعداد فرزند مستقیم', 'Direct child count'),
    description: L(
      'فرزندان بی‌واسطهٔ یک عنصر را می‌شمارد — نه همهٔ نوادگان.',
      'Counts an element\'s immediate children — not every descendant.',
    ),
    fields: [
      field.selector('selector', { required: true, label: L('انتخابگر', 'Selector') }),
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 1, min: 0, max: 1000, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        selector: validateSelector(config, 'selector'),
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 1000 }),
      };
    },
    describe(config) {
      return `\`${config.selector}\` has ${describeNumeric(config.comparison, config.count)} direct child element(s)`;
    },
    evaluate(config, ctx) {
      const parent = queryFirst(ctx.document, config.selector);
      if (!parent) {
        return { passed: false, expected: this.describe(config), actual: `no \`${config.selector}\`` };
      }
      const children = (parent.children || []).filter((node) => node.type === 'element');
      return {
        passed: compareNumbers(children.length, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${children.length}`,
        evidence: children.slice(0, 5).map(show),
      };
    },
  },
];

function cssFeature({ kind, label, description, subject, patterns }) {
  return {
    kind,
    mode: 'static',
    group: 'css',
    label,
    description,
    fields: [
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 1, min: 0, max: 1000, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 1000 }),
      };
    },
    describe(config) {
      return `${subject} appears ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      let uses = 0;
      for (const pattern of patterns) {
        const matches = String(ctx.css || '').match(new RegExp(pattern.source, `${pattern.flags}g`));
        uses += matches ? matches.length : 0;
      }
      return {
        passed: compareNumbers(uses, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${uses}`,
      };
    },
  };
}

const CSS_MORE_ASSERTIONS = [
  cssFeature({
    kind: 'css.logical-properties',
    label: L('ویژگی‌های منطقی', 'Logical properties'),
    description: L(
      'استفاده از margin-inline، padding-block و مشابه آن‌ها را می‌شمارد؛ پایهٔ پشتیبانی درست از RTL.',
      'Counts margin-inline, padding-block and friends — the basis of real RTL support.',
    ),
    subject: 'a logical property',
    patterns: [/(?:margin|padding|border|inset)-(?:inline|block)(?:-(?:start|end))?\s*:/i],
  }),

  cssFeature({
    kind: 'css.container-query',
    label: L('پرس‌وجوی ظرف', 'Container query'),
    description: L(
      'تعداد @container و container-type را می‌شمارد.',
      'Counts @container rules and container-type declarations.',
    ),
    subject: 'a container query',
    patterns: [/@container\b/i, /container-type\s*:/i],
  }),

  cssFeature({
    kind: 'css.nesting',
    label: L('تودرتویی CSS', 'CSS nesting'),
    description: L(
      'استفاده از تودرتویی بومی CSS با & را می‌شمارد.',
      'Counts uses of native CSS nesting with &.',
    ),
    subject: 'a nested rule',
    patterns: [/&\s*[.:[>+~a-zA-Z]/],
  }),

  cssFeature({
    kind: 'css.clamp-usage',
    label: L('اندازهٔ سیال', 'Fluid sizing'),
    description: L(
      'استفاده از clamp()، min() و max() را می‌شمارد — تایپوگرافی سیال بدون نقطهٔ شکست.',
      'Counts clamp(), min() and max() — fluid sizing without a breakpoint.',
    ),
    subject: 'a fluid size function',
    patterns: [/\b(?:clamp|min|max)\s*\(/i],
  }),

  {
    kind: 'css.property-count',
    mode: 'static',
    group: 'css',
    label: L('تعداد اعلان یک ویژگی', 'Declarations of a property'),
    description: L(
      'می‌شمارد یک ویژگی چند بار در کل شیوه‌نامه اعلان شده است — برای محدود کردن تکرار.',
      'Counts how many times one property is declared across the stylesheet — useful for bounding repetition.',
    ),
    fields: [
      field.text('property', { required: true, default: 'color', label: L('ویژگی', 'Property') }),
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-most', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 10, min: 0, max: 1000, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        property: requireString(config, 'property', { max: 60 }).toLowerCase(),
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-most'),
        count: optionalNumber(config, 'count', 10, { min: 0, max: 1000 }),
      };
    },
    describe(config) {
      return `\`${config.property}\` is declared ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      let uses = 0;
      for (const rule of ctx.stylesheet.rules || []) {
        for (const declaration of rule.declarations || []) {
          if (String(declaration.property).toLowerCase() === config.property) uses += 1;
        }
      }
      return {
        passed: compareNumbers(uses, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${uses}`,
      };
    },
  },

  {
    kind: 'css.declaration-any',
    mode: 'static',
    group: 'css',
    label: L('اعلان روی هر انتخابگری', 'Declaration on any selector'),
    description: L(
      'بررسی می‌کند ویژگی و مقدار مشخصی جایی در شیوه‌نامه هست — بدون قید انتخابگر.',
      'Checks a property/value pair appears somewhere in the stylesheet, on any selector.',
    ),
    fields: [
      field.text('property', { required: true, default: 'display', label: L('ویژگی', 'Property') }),
      field.select('mode', [
        { value: 'exists', label: L('وجود دارد', 'exists') },
        { value: 'equals', label: L('برابر است', 'equals') },
        { value: 'contains', label: L('شامل است', 'contains') },
      ], { required: true, default: 'equals', label: L('حالت', 'Mode') }),
      field.text('value', { label: L('مقدار', 'Value') }),
    ],
    validate(config) {
      const mode = requireEnum(config, 'mode', ['exists', 'equals', 'contains'], 'equals');
      return {
        property: requireString(config, 'property', { max: 60 }).toLowerCase(),
        mode,
        value: mode === 'exists'
          ? optionalString(config, 'value')
          : requireString(config, 'value', { max: 200 }),
      };
    },
    describe(config) {
      if (config.mode === 'exists') return `\`${config.property}\` is declared somewhere`;
      return `some rule declares \`${config.property}\` ${config.mode === 'equals' ? 'as' : 'containing'} \`${config.value}\``;
    },
    evaluate(config, ctx) {
      const hits = [];

      for (const rule of ctx.stylesheet.rules || []) {
        for (const declaration of rule.declarations || []) {
          if (String(declaration.property).toLowerCase() !== config.property) continue;

          const matches = config.mode === 'exists'
            || (config.mode === 'equals' && valuesEqual(declaration.value, config.value))
            || (config.mode === 'contains' && valueContains(declaration.value, config.value));

          if (matches) hits.push(`${rule.selector} { ${declaration.property}: ${clip(declaration.value, 60)} }`);
        }
      }

      return {
        passed: hits.length > 0,
        expected: this.describe(config),
        actual: hits.length > 0 ? `found on ${hits.length} rule(s)` : 'not found',
        evidence: hits.slice(0, 5),
      };
    },
  },
];

const JS_MORE_ASSERTIONS = [
  {
    kind: 'js.function-named',
    mode: 'static',
    group: 'js',
    label: L('تابع با نام مشخص', 'Named function'),
    description: L(
      'بررسی می‌کند تابعی با نام مشخص تعریف شده — چه با function، چه به‌صورت const و تابع پیکانی، چه متد کلاس.',
      'Checks a function of a given name is defined — as a declaration, an arrow assigned to a binding, or a class method.',
    ),
    fields: [
      field.text('name', { required: true, default: 'render', label: L('نام تابع', 'Function name') }),
    ],
    validate(config) {
      const name = requireString(config, 'name', { max: 80 });
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
        throw new AssertionConfigError(
          `"${name}" is not a valid JavaScript identifier.`, 'name',
        );
      }
      return { name };
    },
    describe(config) {
      return `a function named \`${config.name}\` is defined`;
    },
    evaluate(config, ctx) {
      const escaped = config.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const forms = [
        new RegExp(`\\b(?:async\\s+)?function\\s*\\*?\\s*${escaped}\\s*\\(`),
        new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?(?:function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`),
        new RegExp(`(?:^|\\n)\\s*(?:async\\s+|static\\s+|\\*\\s*)*${escaped}\\s*\\([^)]*\\)\\s*\\{`),
      ];

      const found = forms.some((pattern) => ctx.js.testCode(pattern));
      return {
        passed: found,
        expected: this.describe(config),
        actual: found ? 'defined' : 'not found',
      };
    },
  },

  {
    kind: 'js.calls-function',
    mode: 'static',
    group: 'js',
    label: L('فراخوانی تابع', 'Function is called'),
    description: L(
      'بررسی می‌کند تابعی با نام مشخص دست‌کم چند بار فراخوانی شده است.',
      'Checks a named function is called at least a given number of times.',
    ),
    fields: [
      field.text('name', { required: true, default: 'render', label: L('نام تابع', 'Function name') }),
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 1, min: 0, max: 500, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      const name = requireString(config, 'name', { max: 80 });
      if (!/^[A-Za-z_$][\w$.]*$/.test(name)) {
        throw new AssertionConfigError(
          `"${name}" is not a valid call target.`, 'name',
        );
      }
      return {
        name,
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 500 }),
      };
    },
    describe(config) {
      return `\`${config.name}()\` is called ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      const escaped = config.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const calls = ctx.js.countInCode(new RegExp(`(?<!function\\s)\\b${escaped}\\s*\\(`), 'g');
      return {
        passed: compareNumbers(calls, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${calls}`,
      };
    },
  },

  {
    kind: 'js.pure-functions',
    mode: 'static',
    group: 'js',
    label: L('بدون متغیر سراسری', 'No implicit globals'),
    description: L(
      'بررسی می‌کند هیچ انتساب بدون اعلان (متغیر سراسری ضمنی) در کد نیست.',
      'Checks there is no assignment to an undeclared binding — an implicit global.',
    ),
    fields: [],
    validate() {
      return {};
    },
    describe() {
      return 'no variable is assigned without being declared';
    },
    evaluate(config, ctx) {
      const code = ctx.js.code;
      const declared = new Set();

      for (const match of code.matchAll(/\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
        declared.add(match[1]);
      }
      for (const match of code.matchAll(/\b(?:function|catch)?\s*\(([^)]*)\)\s*(?:=>|\{)/g)) {
        for (const part of match[1].split(',')) {
          const name = part.trim().replace(/[={].*$/, '').trim();
          if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name);
        }
      }
      for (const match of code.matchAll(/\bfor\s*\(\s*(?:const|let|var)?\s*([A-Za-z_$][\w$]*)/g)) {
        declared.add(match[1]);
      }

      const leaked = [];
      for (const match of code.matchAll(/(?:^|[;{}\n])\s*([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) {
        const name = match[1];
        if (declared.has(name)) continue;
        if (['if', 'for', 'while', 'return', 'else', 'do', 'switch', 'case'].includes(name)) continue;
        leaked.push(name);
      }

      const unique = [...new Set(leaked)];
      return {
        passed: unique.length === 0,
        expected: this.describe(),
        actual: unique.length === 0 ? 'none found' : `${unique.length} implicit global(s)`,
        evidence: unique.slice(0, 6),
      };
    },
  },

  {
    kind: 'js.selector-used',
    mode: 'static',
    group: 'js',
    label: L('انتخابگر استفاده‌شده', 'Selector is queried'),
    description: L(
      'بررسی می‌کند کد جاوااسکریپت انتخابگر مشخصی را جست‌وجو می‌کند.',
      'Checks the JavaScript queries a given selector.',
    ),
    fields: [
      field.text('selector', { required: true, default: '#app', label: L('انتخابگر', 'Selector') }),
    ],
    validate(config) {
      return { selector: requireString(config, 'selector', { max: 200 }) };
    },
    describe(config) {
      return `the script looks up \`${config.selector}\``;
    },
    evaluate(config, ctx) {
      const referenced = ctx.js.referencedSelectors();
      const wanted = config.selector.trim();
      const found = referenced.some((entry) => entry.trim() === wanted)
        || (wanted.startsWith('#') && referenced.some((entry) => entry.trim() === wanted.slice(1)));

      return {
        passed: found,
        expected: this.describe(config),
        actual: found ? 'queried' : `queried selectors: ${referenced.slice(0, 6).join(', ') || 'none'}`,
        evidence: referenced.slice(0, 8),
      };
    },
  },
];

function frameworkFeature({ kind, group, label, description, subject, patterns, defaultCount = 1 }) {
  return {
    kind,
    mode: 'static',
    group,
    label,
    description,
    fields: [
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: defaultCount, min: 0, max: 500, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', defaultCount, { min: 0, max: 500 }),
      };
    },
    describe(config) {
      return `${subject} appears ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      let uses = 0;
      for (const pattern of patterns) {
        const matches = source.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`));
        uses += matches ? matches.length : 0;
      }
      return {
        passed: compareNumbers(uses, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${uses}`,
      };
    },
  };
}

const FRAMEWORK_ASSERTIONS = [
  frameworkFeature({
    kind: 'react.component',
    group: 'react',
    label: L('کامپوننت React', 'React component'),
    description: L(
      'تعداد کامپوننت‌های تابعی (نامی با حرف بزرگ که JSX برمی‌گرداند) را می‌شمارد.',
      'Counts function components — a capitalised binding or declaration that returns JSX.',
    ),
    subject: 'a function component',
    patterns: [
      /\bfunction\s+[A-Z][\w$]*\s*\(/,
      /\b(?:const|let)\s+[A-Z][\w$]*\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
      /\bclass\s+[A-Z][\w$]*\s+extends\s+(?:React\.)?Component\b/,
    ],
  }),

  frameworkFeature({
    kind: 'react.jsx',
    group: 'react',
    label: L('عنصر JSX', 'JSX element'),
    description: L('تعداد عناصر JSX را می‌شمارد.', 'Counts JSX elements.'),
    subject: 'a JSX element',
    patterns: [/<[A-Za-z][\w.]*(?:\s[^<>]*)?\/?>/],
  }),

  {
    kind: 'react.hook',
    mode: 'static',
    group: 'react',
    label: L('هوک React', 'React hook'),
    description: L(
      'بررسی می‌کند هوک‌های مشخصی استفاده شده‌اند — مثل useState یا useEffect.',
      'Checks that particular hooks are used — useState, useEffect and friends.',
    ),
    fields: [
      field.stringList('hooks', {
        required: true,
        default: ['useState'],
        label: L('هوک‌ها', 'Hooks'),
        options: [
          'useState', 'useEffect', 'useContext', 'useReducer', 'useCallback',
          'useMemo', 'useRef', 'useId', 'useTransition', 'useLayoutEffect',
        ].map((name) => ({ value: name, label: L(name, name) })),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه', 'all of them') },
        { value: 'any', label: L('هرکدام', 'any of them') },
        { value: 'none', label: L('هیچ‌کدام', 'none of them') },
      ], { required: true, default: 'all', label: L('حالت', 'Mode') }),
    ],
    validate(config) {
      const hooks = requireStringArray(config, 'hooks', { max: 20 })
        .map((hook) => String(hook).trim())
        .filter((hook) => /^use[A-Z][\w$]*$/.test(hook));

      if (hooks.length === 0) {
        throw new AssertionConfigError('List at least one hook, named like useState.', 'hooks');
      }
      return {
        hooks,
        mode: requireEnum(config, 'mode', ['all', 'any', 'none'], 'all'),
      };
    },
    describe(config) {
      const list = config.hooks.map((hook) => `\`${hook}\``).join(', ');
      if (config.mode === 'none') return `none of ${list} are used`;
      return `${config.mode === 'all' ? 'all' : 'at least one'} of ${list} are used`;
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const found = config.hooks.filter((hook) => (
        new RegExp(`\\b${hook}\\s*\\(`).test(source)
      ));

      const passed = config.mode === 'all' ? found.length === config.hooks.length
        : config.mode === 'any' ? found.length > 0
          : found.length === 0;

      return {
        passed,
        expected: this.describe(config),
        actual: found.length === 0 ? 'none found' : `found ${found.join(', ')}`,
        evidence: found,
      };
    },
  },

  {
    kind: 'react.no-index-keys',
    mode: 'static',
    group: 'react',
    label: L('کلید فهرست از ایندکس نباشد', 'No array index as key'),
    description: L(
      'بررسی می‌کند key={index} در map استفاده نشده — منشأ کلاسیک باگ در فهرست‌های مرتب‌شونده.',
      'Checks no `key={index}` is passed inside a map — the classic source of reorder bugs.',
    ),
    fields: [],
    validate() {
      return {};
    },
    describe() {
      return 'no list key is the array index';
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const matches = source.match(/key\s*=\s*\{\s*(?:index|i|idx)\s*\}/g) || [];
      return {
        passed: matches.length === 0,
        expected: this.describe(),
        actual: matches.length === 0 ? 'none found' : `${matches.length} index key(s)`,
        evidence: matches.slice(0, 5),
      };
    },
  },

  {
    kind: 'express.route',
    mode: 'static',
    group: 'express',
    label: L('مسیر Express', 'Express route'),
    description: L(
      'بررسی می‌کند مسیری با متد و مسیر مشخص تعریف شده است.',
      'Checks a route is declared for a given method and path.',
    ),
    fields: [
      field.select('method', [
        { value: 'get', label: L('GET', 'GET') },
        { value: 'post', label: L('POST', 'POST') },
        { value: 'put', label: L('PUT', 'PUT') },
        { value: 'patch', label: L('PATCH', 'PATCH') },
        { value: 'delete', label: L('DELETE', 'DELETE') },
        { value: 'any', label: L('هر متدی', 'any method') },
      ], { required: true, default: 'get', label: L('متد', 'Method') }),
      field.text('path', { required: true, default: '/api/health', label: L('مسیر', 'Path') }),
    ],
    validate(config) {
      return {
        method: requireEnum(config, 'method', ['get', 'post', 'put', 'patch', 'delete', 'any'], 'get'),
        path: requireString(config, 'path', { max: 200 }),
      };
    },
    describe(config) {
      const method = config.method === 'any' ? 'a route' : `a ${config.method.toUpperCase()} route`;
      return `${method} is declared for \`${config.path}\``;
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const verb = config.method === 'any' ? '(?:get|post|put|patch|delete|all|use)' : config.method;
      const escapedPath = config.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      const pattern = new RegExp(`\\.\\s*${verb}\\s*\\(\\s*['"\`]${escapedPath}['"\`]`, 'i');
      const found = pattern.test(source);

      const declared = [...source.matchAll(/\.\s*(get|post|put|patch|delete|all|use)\s*\(\s*['"`]([^'"`]+)['"`]/gi)]
        .map((match) => `${match[1].toUpperCase()} ${match[2]}`);

      return {
        passed: found,
        expected: this.describe(config),
        actual: found ? 'declared' : `declared routes: ${declared.slice(0, 6).join(', ') || 'none'}`,
        evidence: declared.slice(0, 8),
      };
    },
  },

  {
    kind: 'express.middleware',
    mode: 'static',
    group: 'express',
    label: L('میان‌افزار Express', 'Express middleware'),
    description: L(
      'بررسی می‌کند میان‌افزارهای مشخصی نصب شده‌اند — مثل express.json یا یک لایهٔ احراز هویت.',
      'Checks particular middleware is mounted — express.json, an auth layer, a rate limiter.',
    ),
    fields: [
      field.stringList('names', {
        required: true,
        default: ['express.json'],
        label: L('نام‌ها', 'Names'),
        help: L('نام تابع یا عبارت فراخوانی.', 'A function name or call expression.'),
      }),
      field.select('mode', [
        { value: 'all', label: L('همه', 'all of them') },
        { value: 'any', label: L('هرکدام', 'any of them') },
        { value: 'none', label: L('هیچ‌کدام', 'none of them') },
      ], { required: true, default: 'all', label: L('حالت', 'Mode') }),
    ],
    validate(config) {
      const names = requireStringArray(config, 'names', { max: 20 })
        .map((name) => String(name).trim())
        .filter(Boolean);
      if (names.length === 0) {
        throw new AssertionConfigError('List at least one middleware.', 'names');
      }
      return { names, mode: requireEnum(config, 'mode', ['all', 'any', 'none'], 'all') };
    },
    describe(config) {
      const list = config.names.map((name) => `\`${name}\``).join(', ');
      if (config.mode === 'none') return `none of ${list} are mounted`;
      return `${config.mode === 'all' ? 'all' : 'at least one'} of ${list} are mounted`;
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const found = config.names.filter((name) => {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\buse\\s*\\(([^)]*\\b)?${escaped}\\b`).test(source)
          || new RegExp(`\\b${escaped}\\s*\\(`).test(source);
      });

      const passed = config.mode === 'all' ? found.length === config.names.length
        : config.mode === 'any' ? found.length > 0
          : found.length === 0;

      return {
        passed,
        expected: this.describe(config),
        actual: found.length === 0 ? 'none found' : `found ${found.join(', ')}`,
        evidence: found,
      };
    },
  },

  {
    kind: 'express.status-code',
    mode: 'static',
    group: 'express',
    label: L('کد وضعیت', 'Status code'),
    description: L(
      'بررسی می‌کند کد وضعیت مشخصی در پاسخ‌ها استفاده شده — مثل 201 برای ساخت یا 404 برای نبود.',
      'Checks a status code is used in a response — 201 on create, 404 on absence.',
    ),
    fields: [
      field.number('code', { required: true, default: 201, min: 100, max: 599, label: L('کد', 'Code') }),
      field.select('comparison', NUMERIC_COMPARISONS, { required: true, default: 'at-least', label: L('مقایسه', 'Comparison') }),
      field.number('count', { required: true, default: 1, min: 0, max: 200, label: L('تعداد', 'Count') }),
    ],
    validate(config) {
      return {
        code: optionalNumber(config, 'code', 201, { min: 100, max: 599 }),
        comparison: requireEnum(config, 'comparison', NUMERIC_COMPARISONS.map((o) => o.value), 'at-least'),
        count: optionalNumber(config, 'count', 1, { min: 0, max: 200 }),
      };
    },
    describe(config) {
      return `status ${config.code} is sent ${describeNumeric(config.comparison, config.count)} time(s)`;
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const matches = source.match(new RegExp(`\\.\\s*(?:status|sendStatus)\\s*\\(\\s*${config.code}\\s*\\)`, 'g')) || [];
      return {
        passed: compareNumbers(matches.length, config.comparison, config.count),
        expected: this.describe(config),
        actual: `found ${matches.length}`,
      };
    },
  },

  {
    kind: 'express.error-handler',
    mode: 'static',
    group: 'express',
    label: L('میان‌افزار خطا', 'Error-handling middleware'),
    description: L(
      'بررسی می‌کند میان‌افزار چهارآرگومانی مدیریت خطا تعریف شده است.',
      'Checks a four-argument error-handling middleware is defined.',
    ),
    fields: [],
    validate() {
      return {};
    },
    describe() {
      return 'a four-argument error handler (err, req, res, next) is defined';
    },
    evaluate(config, ctx) {
      const source = String(ctx.javascript || '');
      const pattern = /\(\s*[A-Za-z_$][\w$]*\s*,\s*[A-Za-z_$][\w$]*\s*,\s*[A-Za-z_$][\w$]*\s*,\s*[A-Za-z_$][\w$]*\s*\)\s*(?:=>|\{)/;
      const found = pattern.test(source);
      return {
        passed: found,
        expected: this.describe(),
        actual: found ? 'defined' : 'not found',
      };
    },
  },
];

const MORE_ASSERTIONS = [
  ...ARIA_ASSERTIONS,
  ...STRUCTURE_ASSERTIONS,
  ...CSS_MORE_ASSERTIONS,
  ...JS_MORE_ASSERTIONS,
  ...FRAMEWORK_ASSERTIONS,
];

module.exports = { MORE_ASSERTIONS };
