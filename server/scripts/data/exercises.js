'use strict';

const { DIFFICULTY } = require('../../src/config/constants');

const t = (title, kind, config, weight = 1, flags = {}) => ({ title, kind, config, weight, ...flags });

const page = (title, body, { lang = 'en', head = '', css = 'styles.css', js = 'app.js' } = {}) => `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>${head ? `\n${head}` : ''}
  <link rel="stylesheet" href="${css}">
</head>
<body>
${body}
  <script src="${js}" defer></script>
</body>
</html>
`;

const blank = (title, hint, { lang = 'en' } = {}) => page(title, `  <!-- ${hint} -->`, { lang });

const VALID_DOCUMENT = ['doctype', 'html-lang', 'head', 'body', 'title', 'meta-charset', 'viewport'];

const HTML_EXERCISES = [
  {
    slug: 'semantic-article-page',
    title: 'A semantically structured article page',
    difficulty: DIFFICULTY.EASY,
    tags: ['html', 'semantics', 'a11y'],
    summary: 'Lay out a blog article using landmark elements rather than a pile of divs.',
    description: `Build an article page out of the elements that describe what each region *is*.

Required structure:

- a \`<header>\` containing an \`<h1>\`
- a \`<nav>\` with at least three links
- a \`<main>\` containing one \`<article>\`
- inside the article: an \`<h2>\`, at least two \`<p>\` elements, and a \`<time>\` with a \`datetime\` attribute
- an \`<aside>\` for related links
- a \`<footer>\`

Every heading level must follow the previous one — no jumping from \`<h1>\` to \`<h3>\`.

Why it matters: screen readers navigate by landmark. A page of \`<div>\`s has none,
so the "skip to content" a sighted user gets from a glance simply does not exist.`,
    files: {
      'index.html': page('Field notes', `  <header>
    <h1>Field notes</h1>
  </header>

  <nav aria-label="Main">
    <a href="#latest">Latest</a>
    <a href="#archive">Archive</a>
    <a href="#about">About</a>
  </nav>

  <main>
    <article>
      <h2>Reading a waterfall chart</h2>
      <time datetime="2026-03-14">14 March 2026</time>
      <p>A waterfall chart shows how a value moves from one total to another, one
        contribution at a time. The bars are not independent — each one starts
        where the previous one stopped.</p>
      <p>That is also the trap. Reordering the bars changes nothing about the
        data and everything about the story, so the order has to be defensible
        before the chart is worth drawing.</p>
    </article>
  </main>

  <aside>
    <h2>Related</h2>
    <ul>
      <li><a href="#stacked">Stacked bars considered harmful</a></li>
      <li><a href="#axes">When to break an axis</a></li>
    </ul>
  </aside>

  <footer>
    <p>Written in the open.</p>
  </footer>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 60ch;
  margin-inline: auto;
  padding: 2rem 1rem;
  line-height: 1.6;
}

nav {
  display: flex;
  gap: 1rem;
  padding-block: 1rem;
  border-block: 1px solid #ddd;
}

aside {
  margin-block-start: 3rem;
  padding: 1rem;
  background: #f5f5f7;
  border-radius: 8px;
}
`,
    },
    starter: {
      'index.html': blank('Field notes', 'Build the page structure here'),
      'styles.css': '/* Style the page here */\n',
    },
    tests: [
      t('Sample: the page has a heading', 'html.element-exists', { selector: 'h1', min: 1 }, 1, { sample: true }),
      t('Landmark elements are used', 'html.semantic-elements', { elements: ['header', 'nav', 'main', 'article', 'aside', 'footer'], mode: 'all' }, 4),
      t('Accessibility landmarks are present', 'a11y.landmarks', { required: ['main', 'nav', 'header', 'footer'] }, 3),
      t('The navigation has at least three links', 'html.element-count', { selector: 'nav a', comparison: 'at-least', count: 3 }, 2),
      t('The article contains at least two paragraphs', 'html.element-count', { selector: 'article p', comparison: 'at-least', count: 2 }, 2),
      t('A machine-readable date is published', 'html.attribute', { selector: 'time', attribute: 'datetime', mode: 'exists' }, 2),
      t('Heading levels do not skip', 'html.heading-order', {}, 3),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 2),
      t('Every link has discernible text', 'a11y.link-text', {}, 2),
      t('No inline style attributes', 'html.no-inline-style', { allowance: 0 }, 1),
    ],
  },

  {
    slug: 'accessible-signup-form',
    title: 'An accessible sign-up form',
    difficulty: DIFFICULTY.EASY,
    tags: ['html', 'forms', 'a11y'],
    summary: 'Build a registration form every label, keyboard and screen reader can follow.',
    description: `Build a form with \`id="signup"\` containing:

- a full-name field \`#name\` — text, \`required\`
- an email field \`#email\` — \`type="email"\`, \`required\`
- a password field \`#password\` — \`type="password"\`, \`minlength="8"\`
- a \`<label for="…">\` for every one of them
- a \`<button type="submit">\`
- a \`<fieldset>\` with a \`<legend>\` around the account details

The form must \`POST\`, not \`GET\`: a password in a query string ends up in
browser history, in server logs, and in the referrer header of the next page.`,
    files: {
      'index.html': page('Create an account', `  <main>
    <h1>Create an account</h1>

    <form id="signup" method="post" action="/register">
      <fieldset>
        <legend>Account details</legend>

        <label for="name">Full name</label>
        <input id="name" name="name" type="text" autocomplete="name" required>

        <label for="email">Email address</label>
        <input id="email" name="email" type="email" autocomplete="email" required>

        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="new-password"
               minlength="8" required>
      </fieldset>

      <button type="submit">Create account</button>
    </form>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

label {
  display: block;
  margin-block: 1rem 0.25rem;
  font-weight: 600;
}

input {
  display: block;
  width: 100%;
  padding: 0.6rem;
  border: 1px solid #ccc;
  border-radius: 6px;
  font: inherit;
}

button {
  margin-block-start: 1.5rem;
  padding: 0.7rem 1.4rem;
  border: 0;
  border-radius: 6px;
  background: #4f46e5;
  color: #fff;
  font: inherit;
  cursor: pointer;
}
`,
    },
    starter: {
      'index.html': blank('Create an account', 'Build the form here'),
      'styles.css': '/* Style the form here */\n',
    },
    tests: [
      t('Sample: the form exists', 'html.element-exists', { selector: 'form#signup', min: 1 }, 1, { sample: true }),
      t('Every control has a label', 'a11y.form-labels', {}, 4),
      t('The name field is required', 'html.attribute', { selector: '#name', attribute: 'required', mode: 'exists' }, 2),
      t('The email field uses type=email', 'html.input-type', { selector: '#email', type: 'email' }, 2),
      t('The password field uses type=password', 'html.input-type', { selector: '#password', type: 'password' }, 2),
      t('A minimum password length is enforced', 'html.attribute', { selector: '#password', attribute: 'minlength', mode: 'exists' }, 2),
      t('Validation attributes are present', 'html.form-validation', { selector: '#signup', attributes: ['required', 'minlength'] }, 2),
      t('Fields are grouped in a fieldset', 'html.nesting', { parentSelector: 'fieldset', childSelector: 'input', relation: 'descendant', min: 3 }, 2),
      t('The fieldset is captioned', 'html.element-exists', { selector: 'fieldset legend', min: 1 }, 1),
      t('The form posts rather than gets', 'security.form-method', {}, 3),
      t('The submit button is a real submit button', 'html.attribute', { selector: '#signup button', attribute: 'type', mode: 'equals', value: 'submit' }, 1),
      t('Buttons have accessible names', 'a11y.button-name', {}, 1),
    ],
  },

  {
    slug: 'data-table-with-scope',
    title: 'A data table a screen reader can read',
    difficulty: DIFFICULTY.EASY,
    tags: ['html', 'tables', 'a11y'],
    summary: 'Mark up tabular data with the header semantics that make it navigable.',
    description: `Build a results table with \`id="results"\` that has:

- a \`<caption>\` describing the table
- a \`<thead>\` whose header cells are \`<th scope="col">\`
- a \`<tbody>\` with at least four rows
- a row header in each row: \`<th scope="row">\`

\`scope\` is the whole exercise. Without it a screen reader reading cell "17"
says "17". With it, it says "Negin Sharifi, Assignment 2, 17".`,
    files: {
      'index.html': page('Assignment results', `  <main>
    <h1>Assignment results</h1>

    <table id="results">
      <caption>Marks for the second web programming assignment</caption>
      <thead>
        <tr>
          <th scope="col">Student</th>
          <th scope="col">Submitted</th>
          <th scope="col">Tests passed</th>
          <th scope="col">Mark</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Negin Sharifi</th>
          <td>12 March</td>
          <td>18 / 18</td>
          <td>20</td>
        </tr>
        <tr>
          <th scope="row">Amir Hosseini</th>
          <td>12 March</td>
          <td>16 / 18</td>
          <td>17.5</td>
        </tr>
        <tr>
          <th scope="row">Sara Ahmadi</th>
          <td>13 March</td>
          <td>18 / 18</td>
          <td>19</td>
        </tr>
        <tr>
          <th scope="row">Reza Nouri</th>
          <td>14 March</td>
          <td>11 / 18</td>
          <td>12</td>
        </tr>
      </tbody>
    </table>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

#results {
  border-collapse: collapse;
  width: 100%;
}

caption {
  text-align: start;
  padding-block-end: 0.75rem;
  color: #555;
}

th, td {
  border: 1px solid #ddd;
  padding: 0.5rem 0.75rem;
  text-align: start;
}

thead th {
  background: #f5f5f7;
}
`,
    },
    starter: {
      'index.html': blank('Assignment results', 'Build the table here'),
      'styles.css': '/* Style the table here */\n',
    },
    tests: [
      t('Sample: a table exists', 'html.element-exists', { selector: 'table#results', min: 1 }, 1, { sample: true }),
      t('The table is fully structured', 'html.table-structure', { selector: '#results', requires: ['th', 'thead', 'tbody', 'caption', 'scope'] }, 5),
      t('There are four column headers', 'html.element-count', { selector: '#results thead th', comparison: 'exactly', count: 4 }, 2),
      t('There are at least four data rows', 'html.element-count', { selector: '#results tbody tr', comparison: 'at-least', count: 4 }, 2),
      t('Each row is headed by a row header', 'html.element-count', { selector: '#results tbody th[scope="row"]', comparison: 'at-least', count: 4 }, 3),
      t('Borders are collapsed', 'css.declaration', { selector: '#results', property: 'border-collapse', mode: 'equals', value: 'collapse' }, 2),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 1),
    ],
  },

  {
    slug: 'responsive-image-gallery-markup',
    title: 'Responsive image markup',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['html', 'performance', 'images'],
    summary: 'Ship images that do not cost mobile users a megabyte or shift the layout.',
    description: `Build a gallery of six figures. Each \`<figure class="item">\` must contain:

- an \`<img>\` with \`alt\`, explicit \`width\` and \`height\`, and \`loading="lazy"\`
- a \`<figcaption>\`

Then add one \`<picture>\` element that offers a \`<source>\` alongside its
\`<img>\` fallback.

\`width\` and \`height\` are not decoration: without them the browser cannot
reserve space before the image arrives, so everything below it jumps down when
it does.`,
    files: {
      'index.html': page('Gallery', `  <main>
    <h1>Gallery</h1>

    <picture>
      <source srcset="hero.avif" type="image/avif">
      <img src="hero.jpg" alt="The observatory at dawn" width="1200" height="600" loading="lazy">
    </picture>

    <div class="gallery">
      <figure class="item">
        <img src="1.jpg" alt="Frost on a window" width="400" height="300" loading="lazy">
        <figcaption>Frost, January</figcaption>
      </figure>
      <figure class="item">
        <img src="2.jpg" alt="A gull over the pier" width="400" height="300" loading="lazy">
        <figcaption>Gull, February</figcaption>
      </figure>
      <figure class="item">
        <img src="3.jpg" alt="Rain on tarmac" width="400" height="300" loading="lazy">
        <figcaption>Rain, March</figcaption>
      </figure>
      <figure class="item">
        <img src="4.jpg" alt="Blossom against brick" width="400" height="300" loading="lazy">
        <figcaption>Blossom, April</figcaption>
      </figure>
      <figure class="item">
        <img src="5.jpg" alt="A long evening shadow" width="400" height="300" loading="lazy">
        <figcaption>Shadow, May</figcaption>
      </figure>
      <figure class="item">
        <img src="6.jpg" alt="Wheat before the storm" width="400" height="300" loading="lazy">
        <figcaption>Wheat, June</figcaption>
      </figure>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

.gallery {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1rem;
}

.item {
  margin: 0;
}

.item img {
  width: 100%;
  height: auto;
  display: block;
  border-radius: 8px;
}

@media (max-width: 700px) {
  .gallery { grid-template-columns: repeat(2, 1fr); }
}
`,
    },
    starter: {
      'index.html': blank('Gallery', 'Build the gallery here'),
      'styles.css': '/* Lay the gallery out here */\n',
    },
    tests: [
      t('Sample: the gallery container exists', 'html.element-exists', { selector: '.gallery', min: 1 }, 1, { sample: true }),
      t('There are six gallery items', 'html.element-count', { selector: '.gallery figure.item', comparison: 'at-least', count: 6 }, 2),
      t('Every item is captioned', 'html.element-count', { selector: '.item figcaption', comparison: 'at-least', count: 6 }, 2),
      t('Every image has alternative text', 'a11y.image-alt', {}, 4),
      t('Images declare their dimensions', 'perf.image-dimensions', {}, 4),
      t('Images below the fold load lazily', 'html.attribute', { selector: '.item img', attribute: 'loading', mode: 'equals', value: 'lazy', allElements: true }, 3),
      t('A picture element offers a modern format', 'html.nesting', { parentSelector: 'picture', childSelector: 'source', relation: 'direct', min: 1 }, 2),
      t('The grid is responsive', 'css.responsive', { minMediaQueries: 1, minRulesInside: 1, conditionContains: 'max-width' }, 2),
    ],
  },
];

const CSS_EXERCISES = [
  {
    slug: 'flexbox-profile-card',
    title: 'A profile card with Flexbox',
    difficulty: DIFFICULTY.EASY,
    tags: ['css', 'flexbox', 'layout'],
    summary: 'Sit an avatar beside a block of text and keep them aligned at any width.',
    description: `Build a profile card:

- an element with \`id="card"\` and class \`card\`
- inside it an \`<img>\` with \`alt\`, and a \`<div class="info">\`
- inside \`.info\`, an \`<h2>\` for the name and a \`<p>\` for the role

In CSS, \`.card\` must use \`display: flex\` with a \`gap\` and \`align-items\`.

Use \`gap\`, not margins. Margins on the child mean the last one has a trailing
gap you then have to write a \`:last-child\` rule to remove.`,
    files: {
      'index.html': page('Profile card', `  <div id="card" class="card">
    <img src="avatar.png" alt="Portrait of Dwin Gharibi" width="96" height="96">
    <div class="info">
      <h2>Dwin Gharibi</h2>
      <p>Computer engineering, final year</p>
    </div>
  </div>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
  background: #f5f5f7;
}

.card {
  display: flex;
  gap: 1rem;
  align-items: center;
  padding: 1rem;
  background: #fff;
  border-radius: 12px;
  max-width: 26rem;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
}

.card img {
  border-radius: 50%;
  flex-shrink: 0;
}

.info h2 {
  margin: 0 0 0.25rem;
  font-size: 1.125rem;
}

.info p {
  margin: 0;
  color: #555;
}
`,
    },
    starter: {
      'index.html': blank('Profile card', 'Build the card here'),
      'styles.css': '/* Lay the card out here */\n',
    },
    tests: [
      t('Sample: the card exists', 'html.element-exists', { selector: '#card.card', min: 1 }, 1, { sample: true }),
      t('The image has alternative text', 'html.attribute', { selector: '#card img', attribute: 'alt', mode: 'exists' }, 2),
      t('The info block is a direct child', 'html.nesting', { parentSelector: '#card', childSelector: '.info', relation: 'direct', min: 1 }, 2),
      t('The name and role live inside .info', 'html.nesting', { parentSelector: '.info', childSelector: 'h2', relation: 'descendant', min: 1 }, 2),
      t('The card is a flex container with a gap', 'css.layout-mode', { selector: '.card', layout: 'flex', requires: ['gap', 'align-items'] }, 5),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 2),
      t('No inline styles', 'html.no-inline-style', { allowance: 0 }, 1),
    ],
  },

  {
    slug: 'css-grid-dashboard',
    title: 'A dashboard laid out with named grid areas',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['css', 'grid', 'layout', 'responsive'],
    summary: 'Compose a four-region app shell with grid-template-areas and reflow it on mobile.',
    description: `Build an application shell with \`class="shell"\` containing four regions:
\`.shell__sidebar\`, \`.shell__topbar\`, \`.shell__main\` and \`.shell__footer\`.

In CSS:

- \`.shell\` uses \`display: grid\` with \`grid-template-areas\` and \`grid-template-columns\`
- each region sets its own \`grid-area\`
- a \`@media (max-width: 800px)\` query restacks the areas into a single column

Named areas are the reason this is readable six months later: the CSS contains a
picture of the layout, not a set of line numbers.`,
    files: {
      'index.html': page('Dashboard', `  <div class="shell">
    <aside class="shell__sidebar">
      <h2>KNJudge</h2>
      <nav aria-label="Sections">
        <a href="#overview">Overview</a>
        <a href="#exercises">Exercises</a>
        <a href="#reports">Reports</a>
      </nav>
    </aside>

    <header class="shell__topbar">
      <h1>Overview</h1>
    </header>

    <main class="shell__main">
      <p>Twelve submissions are waiting for review.</p>
    </main>

    <footer class="shell__footer">
      <p>Rendered at build time.</p>
    </footer>
  </div>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  margin: 0;
}

.shell {
  display: grid;
  min-height: 100vh;
  grid-template-columns: 240px 1fr;
  grid-template-rows: auto 1fr auto;
  grid-template-areas:
    'sidebar topbar'
    'sidebar main'
    'sidebar footer';
}

.shell__sidebar {
  grid-area: sidebar;
  padding: 1.5rem;
  background: #1f2333;
  color: #fff;
}

.shell__sidebar nav {
  display: grid;
  gap: 0.5rem;
}

.shell__sidebar a {
  color: #c9cbe0;
  text-decoration: none;
}

.shell__topbar {
  grid-area: topbar;
  padding: 1rem 1.5rem;
  border-bottom: 1px solid #e5e5ea;
}

.shell__main {
  grid-area: main;
  padding: 1.5rem;
}

.shell__footer {
  grid-area: footer;
  padding: 1rem 1.5rem;
  color: #666;
  border-top: 1px solid #e5e5ea;
}

@media (max-width: 800px) {
  .shell {
    grid-template-columns: 1fr;
    grid-template-areas:
      'topbar'
      'main'
      'sidebar'
      'footer';
  }
}
`,
    },
    starter: {
      'index.html': blank('Dashboard', 'Build the four regions here'),
      'styles.css': '/* Lay the shell out here */\n',
    },
    tests: [
      t('Sample: the shell exists', 'html.element-exists', { selector: '.shell', min: 1 }, 1, { sample: true }),
      t('All four regions are present', 'html.element-count', { selector: '.shell__sidebar, .shell__topbar, .shell__main, .shell__footer', comparison: 'at-least', count: 4 }, 3),
      t('The shell is a grid with named areas', 'css.layout-mode', { selector: '.shell', layout: 'grid', requires: ['grid-template-columns', 'grid-template-areas'] }, 5),
      t('The sidebar is placed by area', 'css.declaration', { selector: '.shell__sidebar', property: 'grid-area', mode: 'contains', value: 'sidebar' }, 2),
      t('The main region is placed by area', 'css.declaration', { selector: '.shell__main', property: 'grid-area', mode: 'contains', value: 'main' }, 2),
      t('The layout restacks on small screens', 'css.responsive', { minMediaQueries: 1, minRulesInside: 1, conditionContains: 'max-width' }, 4),
      t('Landmarks are used for the regions', 'a11y.landmarks', { required: ['main', 'nav', 'header', 'footer'] }, 3),
    ],
  },

  {
    slug: 'design-tokens-with-variables',
    title: 'A theme built on custom properties',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['css', 'variables', 'theming'],
    summary: 'Drive a whole palette from custom properties and switch it for dark mode.',
    description: `Define a token layer on \`:root\`:

- \`--color-bg\`, \`--color-text\`, \`--color-accent\`, \`--space\`, \`--radius\`

Then use each of them at least twice. Add a \`@media (prefers-color-scheme: dark)\`
block that redefines the colour tokens — and *only* the tokens.

That constraint is the lesson. If dark mode has to re-state component rules, the
tokens are not doing their job.`,
    files: {
      'index.html': page('Tokens', `  <main class="page">
    <h1>Design tokens</h1>
    <p class="lede">One palette, defined once, used everywhere.</p>
    <div class="panel">
      <h2>A panel</h2>
      <p>This panel reads its colours, spacing and radius from custom properties.</p>
      <a class="button" href="#next">Continue</a>
    </div>
  </main>`),
      'styles.css': `:root {
  --color-bg: #ffffff;
  --color-text: #1a1a1f;
  --color-accent: #4f46e5;
  --space: 1rem;
  --radius: 10px;
}

body {
  margin: 0;
  font-family: system-ui, sans-serif;
  background: var(--color-bg);
  color: var(--color-text);
}

.page {
  max-width: 42rem;
  margin-inline: auto;
  padding: calc(var(--space) * 2);
}

.lede {
  color: var(--color-accent);
}

.panel {
  padding: var(--space);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius);
  background: var(--color-bg);
  color: var(--color-text);
}

.button {
  display: inline-block;
  margin-block-start: var(--space);
  padding: calc(var(--space) / 2) var(--space);
  border-radius: var(--radius);
  background: var(--color-accent);
  color: var(--color-bg);
  text-decoration: none;
}

@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #14141a;
    --color-text: #f2f2f7;
    --color-accent: #8b8bff;
  }
}
`,
    },
    starter: {
      'index.html': page('Tokens', `  <main class="page">
    <h1>Design tokens</h1>
    <div class="panel">
      <h2>A panel</h2>
    </div>
  </main>`),
      'styles.css': '/* Define your tokens on :root, then use them */\n',
    },
    tests: [
      t('Sample: a background token is defined', 'css.variable-defined', { property: '--color-bg' }, 1, { sample: true }),
      t('A text colour token is defined', 'css.variable-defined', { property: '--color-text' }, 2),
      t('An accent token is defined', 'css.variable-defined', { property: '--color-accent' }, 2),
      t('A spacing token is defined', 'css.variable-defined', { property: '--space' }, 2),
      t('A radius token is defined', 'css.variable-defined', { property: '--radius' }, 2),
      t('The accent token is actually used', 'css.variable-used', { property: '--color-accent', minUses: 2 }, 3),
      t('The spacing token is actually used', 'css.variable-used', { property: '--space', minUses: 2 }, 3),
      t('A dark colour scheme is supported', 'css.colour-scheme', {}, 4),
      t('No !important anywhere', 'css.no-important', { allowance: 0 }, 2),
    ],
  },

  {
    slug: 'responsive-pricing-table',
    title: 'A pricing table that survives a phone',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['css', 'responsive', 'grid'],
    summary: 'Three plan cards side by side, stacked on narrow screens, with fluid units throughout.',
    description: `Build three \`.plan\` cards inside a \`.plans\` grid.

Requirements:

- \`.plans\` uses \`display: grid\` with \`grid-template-columns\` and a \`gap\`
- below 45em wide, the grid becomes a single column
- sizes use relative units (\`rem\`, \`%\`, \`fr\`) — no \`px\` for spacing or type
- one plan carries \`.plan--featured\` and is visually distinct

Fixed pixel type is the reason so many sites are unusable for anyone who has
raised their default font size. Relative units respect that choice.`,
    files: {
      'index.html': page('Plans', `  <main>
    <h1>Plans</h1>
    <div class="plans">
      <article class="plan">
        <h2>Starter</h2>
        <p class="plan__price">Free</p>
        <p>One course, up to thirty students.</p>
      </article>
      <article class="plan plan--featured">
        <h2>Department</h2>
        <p class="plan__price">$29</p>
        <p>Unlimited courses and a judge fleet of four.</p>
      </article>
      <article class="plan">
        <h2>Campus</h2>
        <p class="plan__price">$99</p>
        <p>Single sign-on, audit export and priority support.</p>
      </article>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  margin: 0;
  padding: 2rem 1rem;
  font-size: 1rem;
}

h1 {
  text-align: center;
  font-size: 2rem;
}

.plans {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1.5rem;
  max-width: 68rem;
  margin-inline: auto;
}

.plan {
  padding: 1.5rem;
  border: 0.0625rem solid #e2e2ea;
  border-radius: 0.75rem;
  text-align: center;
}

.plan__price {
  font-size: 2.5rem;
  font-weight: 700;
  margin-block: 0.5rem;
}

.plan--featured {
  border-color: #4f46e5;
  box-shadow: 0 0.5rem 1.5rem rgb(79 70 229 / 0.15);
}

@media (max-width: 45em) {
  .plans {
    grid-template-columns: 1fr;
  }
}
`,
    },
    starter: {
      'index.html': blank('Plans', 'Build three plan cards here'),
      'styles.css': '/* Lay the plans out here */\n',
    },
    tests: [
      t('Sample: three plans exist', 'html.element-count', { selector: '.plan', comparison: 'at-least', count: 3 }, 1, { sample: true }),
      t('One plan is featured', 'html.element-exists', { selector: '.plan--featured', min: 1 }, 2),
      t('The plans are a grid with a gap', 'css.layout-mode', { selector: '.plans', layout: 'grid', requires: ['grid-template-columns', 'gap'] }, 4),
      t('The grid collapses on small screens', 'css.responsive', { minMediaQueries: 1, minRulesInside: 1, conditionContains: 'max-width' }, 4),
      t('Relative units are used, not pixels', 'css.unit-usage', { forbidden: ['px'], required: ['rem'], allowance: 0 }, 4),
      t('The breakpoint itself is relative', 'css.pattern', { pattern: 'max-width:\\s*[\\d.]+em', flags: 'i', expect: 'present' }, 2),
      t('Each plan is an article', 'html.element-count', { selector: 'article.plan', comparison: 'at-least', count: 3 }, 2),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 1),
    ],
  },

  {
    slug: 'css-animation-with-motion-safety',
    title: 'An animation that respects reduced motion',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['css', 'animation', 'a11y'],
    summary: 'Animate a loading indicator, then turn it off for people who asked for less motion.',
    description: `Build a \`.spinner\` and a \`.card\` that animate in.

Requirements:

- a \`@keyframes\` block driving the spinner
- a \`transition\` on \`.card\` for its hover state
- a \`@media (prefers-reduced-motion: reduce)\` block that neutralises both

Vestibular disorders are not rare, and a spinning element can trigger genuine
nausea. The media query is the browser telling you the user already asked.`,
    files: {
      'index.html': page('Loading', `  <main>
    <h1>Loading</h1>
    <div class="spinner" role="status" aria-label="Loading"></div>
    <div class="card">
      <h2>Results</h2>
      <p>Your report will appear here.</p>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}

.spinner {
  width: 2.5rem;
  height: 2.5rem;
  border: 0.25rem solid #e2e2ea;
  border-top-color: #4f46e5;
  border-radius: 50%;
  animation: spin 900ms linear infinite;
}

.card {
  margin-block-start: 2rem;
  padding: 1.5rem;
  border: 1px solid #e2e2ea;
  border-radius: 0.75rem;
  transition: transform 200ms ease, box-shadow 200ms ease;
}

.card:hover {
  transform: translateY(-2px);
  box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.08);
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none;
  }

  .card {
    transition: none;
  }
}
`,
    },
    starter: {
      'index.html': page('Loading', `  <main>
    <h1>Loading</h1>
    <div class="spinner" role="status" aria-label="Loading"></div>
    <div class="card">
      <h2>Results</h2>
    </div>
  </main>`),
      'styles.css': '/* Animate the spinner here */\n',
    },
    tests: [
      t('Sample: a spinner element exists', 'html.element-exists', { selector: '.spinner', min: 1 }, 1, { sample: true }),
      t('Keyframes are defined', 'css.at-rule', { rule: 'keyframes', minCount: 1 }, 3),
      t('The spinner is animated', 'css.transition', { selector: '.spinner', kind: 'animation' }, 3),
      t('The card transitions', 'css.transition', { selector: '.card', kind: 'transition' }, 3),
      t('Reduced motion is honoured', 'css.reduced-motion', {}, 5),
      t('The spinner announces itself', 'html.attribute', { selector: '.spinner', attribute: 'role', mode: 'equals', value: 'status' }, 2),
    ],
  },

  {
    slug: 'specificity-and-cascade',
    title: 'Winning the cascade without !important',
    difficulty: DIFFICULTY.HARD,
    tags: ['css', 'cascade', 'architecture'],
    summary: 'Build a component whose variants override its base rules by structure, not by force.',
    description: `Build a \`.btn\` with three variants: \`.btn--primary\`, \`.btn--danger\`
and \`.btn--ghost\`, plus a \`.btn:disabled\` state.

Rules:

- no \`!important\` anywhere
- no ID selectors in the stylesheet
- no selector deeper than three compound parts
- at least twelve rules in total

\`!important\` is not a tool, it is a debt: the next person who needs to override
your rule has no move left except another \`!important\`.`,
    files: {
      'index.html': page('Buttons', `  <main>
    <h1>Buttons</h1>
    <p>
      <button class="btn btn--primary" type="button">Save</button>
      <button class="btn btn--danger" type="button">Delete</button>
      <button class="btn btn--ghost" type="button">Cancel</button>
      <button class="btn btn--primary" type="button" disabled>Saving</button>
    </p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 1.2rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  font: inherit;
  cursor: pointer;
  background: #ececf2;
  color: #1a1a1f;
}

.btn:hover {
  filter: brightness(0.97);
}

.btn:focus-visible {
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn--primary {
  background: #4f46e5;
  color: #ffffff;
}

.btn--primary:hover {
  background: #4338ca;
}

.btn--danger {
  background: #dc2626;
  color: #ffffff;
}

.btn--danger:hover {
  background: #b91c1c;
}

.btn--ghost {
  background: transparent;
  border-color: #c9c9d4;
}

.btn--ghost:hover {
  background: #f5f5f7;
}

.btn--ghost:disabled {
  border-color: #e2e2ea;
}
`,
    },
    starter: {
      'index.html': page('Buttons', `  <main>
    <h1>Buttons</h1>
    <p>
      <button class="btn btn--primary" type="button">Save</button>
      <button class="btn btn--danger" type="button">Delete</button>
      <button class="btn btn--ghost" type="button">Cancel</button>
      <button class="btn btn--primary" type="button" disabled>Saving</button>
    </p>
  </main>`),
      'styles.css': '/* Write the button system here */\n',
    },
    tests: [
      t('Sample: a base button rule exists', 'css.selector-exists', { selector: '.btn' }, 1, { sample: true }),
      t('A primary variant exists', 'css.selector-exists', { selector: '.btn--primary' }, 2),
      t('A danger variant exists', 'css.selector-exists', { selector: '.btn--danger' }, 2),
      t('A ghost variant exists', 'css.selector-exists', { selector: '.btn--ghost' }, 2),
      t('The disabled state is styled', 'css.selector-exists', { selector: '.btn:disabled' }, 3),
      t('Keyboard focus is visible', 'css.selector-exists', { selector: '.btn:focus-visible' }, 3),
      t('No !important', 'css.no-important', { allowance: 0 }, 4),
      t('No ID selectors', 'css.selector-count', { pattern: '#[a-zA-Z]', comparison: 'at-most', count: 0 }, 3),
      t('The system has real breadth', 'css.rule-count', { comparison: 'at-least', count: 12 }, 2),
    ],
  },
];

const JS_EXERCISES = [
  {
    slug: 'click-counter',
    title: 'A click counter',
    difficulty: DIFFICULTY.EASY,
    tags: ['javascript', 'dom', 'events'],
    summary: 'The smallest complete event-handling exercise: a button, a number, and a listener.',
    description: `Build a counter:

- a button with \`id="increment"\`
- an element with \`id="count"\` starting at \`0\`
- each click adds one to \`#count\`

Use \`addEventListener\` and \`textContent\`. Do not use \`innerHTML\`: assigning a
string to \`innerHTML\` re-parses it as markup, which is both slower and the most
common way a page grows an injection bug.`,
    files: {
      'index.html': page('Counter', `  <main>
    <h1>Counter</h1>
    <p><span id="count">0</span></p>
    <button id="increment" type="button">Increment</button>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
  text-align: center;
}

#count {
  font-size: 3rem;
  font-weight: 700;
  color: #4f46e5;
}

#increment {
  padding: 0.6rem 1.4rem;
  border: 0;
  border-radius: 0.5rem;
  background: #4f46e5;
  color: #fff;
  font: inherit;
  cursor: pointer;
}
`,
      'app.js': `const output = document.querySelector('#count');
const button = document.querySelector('#increment');

let value = 0;

button.addEventListener('click', () => {
  value += 1;
  output.textContent = String(value);
});
`,
    },
    starter: {
      'index.html': blank('Counter', 'Build the button and the readout here'),
      'styles.css': '/* Style the counter here */\n',
      'app.js': '// Wire the listener up here\n',
    },
    tests: [
      t('Sample: the page has a button', 'html.element-exists', { selector: 'button', min: 1 }, 1, { sample: true }),
      t('Sample: an element with id=count exists', 'html.element-exists', { selector: '#count', min: 1 }, 1, { sample: true }),
      t('The increment button exists', 'html.element-exists', { selector: '#increment', min: 1 }, 1),
      t('The readout starts at zero', 'html.text', { selector: '#count', mode: 'equals', value: '0', index: 0 }, 2),
      t('A click listener is registered', 'js.event-listener', { events: ['click'], mode: 'all', onSelector: '#increment' }, 3),
      t('textContent is used', 'js.uses-api', { apis: ['textContent'], mode: 'all' }, 2),
      t('innerHTML is not used', 'js.uses-api', { apis: ['innerHTML'], mode: 'none' }, 2),
      t('The code parses', 'js.no-syntax-errors', {}, 1),
      t('One click makes it 1', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#increment' }],
        assertSelector: '#count', assertType: 'text', assertMode: 'equals', assertValue: '1', timeoutMs: 2000,
      }, 4),
      t('Three clicks make it 3', 'runtime.behavior', {
        steps: [
          { action: 'click', selector: '#increment' },
          { action: 'click', selector: '#increment' },
          { action: 'click', selector: '#increment' },
        ],
        assertSelector: '#count', assertType: 'text', assertMode: 'equals', assertValue: '3', timeoutMs: 2000,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'todo-list',
    title: 'A to-do list',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'dom', 'events'],
    summary: 'Create elements from user input and append them to a list.',
    description: `Build a to-do list:

- a text input \`#task-input\`
- an add button \`#add-task\`
- an empty \`<ul id="tasks">\`

Clicking the button appends the input's text as a new \`<li>\` and clears the
input. Empty input adds nothing.

Build the \`<li>\` with \`createElement\` and \`textContent\`, not by concatenating
an HTML string — a task called \`<img onerror=…>\` should end up as text.`,
    files: {
      'index.html': page('To-do', `  <main>
    <h1>To-do</h1>
    <p>
      <input id="task-input" type="text" placeholder="Something to do" aria-label="New task">
      <button id="add-task" type="button">Add</button>
    </p>
    <ul id="tasks"></ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

#tasks {
  padding-inline-start: 1.25rem;
}

#task-input {
  padding: 0.5rem;
  font: inherit;
}
`,
      'app.js': `const input = document.querySelector('#task-input');
const button = document.querySelector('#add-task');
const list = document.querySelector('#tasks');

button.addEventListener('click', () => {
  const text = input.value.trim();
  if (!text) return;

  const item = document.createElement('li');
  item.textContent = text;
  list.appendChild(item);

  input.value = '';
  input.focus();
});
`,
    },
    starter: {
      'index.html': blank('To-do', 'Build the input, the button and the list here'),
      'styles.css': '/* Style the list here */\n',
      'app.js': '// Add items to the list here\n',
    },
    tests: [
      t('Sample: the input exists', 'html.element-exists', { selector: 'input#task-input', min: 1 }, 1, { sample: true }),
      t('The add button exists', 'html.element-exists', { selector: '#add-task', min: 1 }, 1),
      t('The list starts empty', 'html.element-count', { selector: '#tasks li', comparison: 'exactly', count: 0 }, 2),
      t('Elements are created, not concatenated', 'js.uses-api', { apis: ['createElement', 'appendChild'], mode: 'all' }, 3),
      t('innerHTML is never assigned', 'security.no-innerhtml', { allowance: 0 }, 3),
      t('A click listener is registered', 'js.event-listener', { events: ['click'], mode: 'all' }, 2),
      t('Adding a task creates one item', 'runtime.behavior', {
        steps: [
          { action: 'input', selector: '#task-input', value: 'Write the report' },
          { action: 'click', selector: '#add-task' },
        ],
        assertSelector: '#tasks li', assertType: 'count', assertMode: 'equals', assertValue: '1', timeoutMs: 2000,
      }, 4),
      t('The task text is stored correctly', 'runtime.behavior', {
        steps: [
          { action: 'input', selector: '#task-input', value: 'Write the report' },
          { action: 'click', selector: '#add-task' },
        ],
        assertSelector: '#tasks li', assertType: 'text', assertMode: 'contains', assertValue: 'Write the report', timeoutMs: 2000,
      }, 3, { hidden: true }),
      t('An empty input adds nothing', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#add-task' }],
        assertSelector: '#tasks li', assertType: 'count', assertMode: 'equals', assertValue: '0', timeoutMs: 2000,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'form-validation-feedback',
    title: 'Client-side validation with real feedback',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'forms', 'a11y'],
    summary: 'Intercept a submit, validate the fields, and report the problem where it happened.',
    description: `Given a form \`#signup\` with \`#name\`, \`#email\` and an \`#error\` element:

- listen for \`submit\` and call \`preventDefault()\`
- if the name is empty, write a message into \`#error\`
- if the email does not contain \`@\`, write a message into \`#error\`
- when everything is valid, clear \`#error\`

Validate on the server too. Client-side validation is a courtesy to the user, not
a security control — anybody can post straight to the endpoint.`,
    files: {
      'index.html': page('Sign up', `  <main>
    <h1>Sign up</h1>
    <form id="signup" method="post" action="/register" novalidate>
      <label for="name">Name</label>
      <input id="name" name="name" type="text" required>

      <label for="email">Email</label>
      <input id="email" name="email" type="email" required>

      <p id="error" role="alert"></p>
      <button type="submit">Sign up</button>
    </form>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 28rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

label { display: block; margin-block: 1rem 0.25rem; }
input { display: block; width: 100%; padding: 0.5rem; font: inherit; }
#error { color: #b91c1c; min-height: 1.5rem; }
`,
      'app.js': `const form = document.querySelector('#signup');
const error = document.querySelector('#error');
const name = document.querySelector('#name');
const email = document.querySelector('#email');

form.addEventListener('submit', (event) => {
  event.preventDefault();

  if (!name.value.trim()) {
    error.textContent = 'Enter your name.';
    name.focus();
    return;
  }

  if (!email.value.includes('@')) {
    error.textContent = 'Enter a valid email address.';
    email.focus();
    return;
  }

  error.textContent = '';
});
`,
    },
    starter: {
      'index.html': page('Sign up', `  <main>
    <h1>Sign up</h1>
    <form id="signup" method="post" action="/register" novalidate>
      <label for="name">Name</label>
      <input id="name" name="name" type="text" required>

      <label for="email">Email</label>
      <input id="email" name="email" type="email" required>

      <p id="error" role="alert"></p>
      <button type="submit">Sign up</button>
    </form>
  </main>`),
      'styles.css': '/* Style the form here */\n',
      'app.js': '// Validate the form here\n',
    },
    tests: [
      t('Sample: the form exists', 'html.element-exists', { selector: 'form#signup', min: 1 }, 1, { sample: true }),
      t('An alert region is present', 'html.attribute', { selector: '#error', attribute: 'role', mode: 'equals', value: 'alert' }, 2),
      t('The submit event is handled', 'js.event-listener', { events: ['submit'], mode: 'all' }, 3),
      t('The default submission is prevented', 'js.uses-api', { apis: ['preventDefault'], mode: 'all' }, 3),
      t('Every control has a label', 'a11y.form-labels', {}, 2),
      t('An empty form reports an error', 'runtime.behavior', {
        steps: [{ action: 'submit', selector: '#signup' }],
        assertSelector: '#error', assertType: 'text', assertMode: 'non-empty', assertValue: '', timeoutMs: 2000,
      }, 4),
      t('A malformed email is rejected', 'runtime.behavior', {
        steps: [
          { action: 'input', selector: '#name', value: 'Sara' },
          { action: 'input', selector: '#email', value: 'not-an-email' },
          { action: 'submit', selector: '#signup' },
        ],
        assertSelector: '#error', assertType: 'text', assertMode: 'non-empty', assertValue: '', timeoutMs: 2000,
      }, 4, { hidden: true }),
      t('A valid form clears the error', 'runtime.behavior', {
        steps: [
          { action: 'input', selector: '#name', value: 'Sara' },
          { action: 'input', selector: '#email', value: 'sara@example.com' },
          { action: 'submit', selector: '#signup' },
        ],
        assertSelector: '#error', assertType: 'text', assertMode: 'not-contains', assertValue: 'Enter', timeoutMs: 2000,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'array-methods-report',
    title: 'Summarising data with array methods',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'arrays', 'functional'],
    summary: 'Turn a list of records into a rendered summary using map, filter and reduce.',
    description: `Given an array of submission records in \`app.js\`, render a summary into \`#summary\`:

- \`filter\` down to submissions that passed
- \`map\` them into display strings
- \`reduce\` them into a total score
- write the average into \`#average\`

Use \`const\`, arrow functions and template literals. No \`var\`, and use \`===\`
rather than \`==\` — \`'0' == 0\` is true, and that has cost people real money.`,
    files: {
      'index.html': page('Summary', `  <main>
    <h1>Submission summary</h1>
    <ul id="summary"></ul>
    <p>Average: <strong id="average">0</strong></p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 36rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}
`,
      'app.js': `const submissions = [
  { student: 'Negin', score: 92, passed: true },
  { student: 'Amir', score: 61, passed: false },
  { student: 'Sara', score: 88, passed: true },
  { student: 'Reza', score: 45, passed: false },
  { student: 'Dwin', score: 100, passed: true },
];

const passing = submissions.filter((entry) => entry.passed === true);

const lines = passing.map((entry) => \`\${entry.student} scored \${entry.score}\`);

const total = passing.reduce((sum, entry) => sum + entry.score, 0);
const average = passing.length === 0 ? 0 : Math.round(total / passing.length);

const list = document.querySelector('#summary');

lines.forEach((line) => {
  const item = document.createElement('li');
  item.textContent = line;
  list.appendChild(item);
});

document.querySelector('#average').textContent = String(average);
`,
    },
    starter: {
      'index.html': page('Summary', `  <main>
    <h1>Submission summary</h1>
    <ul id="summary"></ul>
    <p>Average: <strong id="average">0</strong></p>
  </main>`),
      'styles.css': '/* Style the summary here */\n',
      'app.js': `const submissions = [
  { student: 'Negin', score: 92, passed: true },
  { student: 'Amir', score: 61, passed: false },
  { student: 'Sara', score: 88, passed: true },
  { student: 'Reza', score: 45, passed: false },
  { student: 'Dwin', score: 100, passed: true },
];

// Summarise the passing submissions here
`,
    },
    tests: [
      t('Sample: a summary list exists', 'html.element-exists', { selector: '#summary', min: 1 }, 1, { sample: true }),
      t('filter, map and reduce are all used', 'js.array-method', { methods: ['filter', 'map', 'reduce'], mode: 'all' }, 5),
      t('Arrow functions are used', 'js.arrow-functions', { comparison: 'at-least', count: 3 }, 2),
      t('Template literals are used', 'js.template-literals', { comparison: 'at-least', count: 1 }, 2),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 3),
      t('Comparisons are strict', 'js.strict-equality', { comparison: 'at-least', count: 2 }, 3),
      t('No loose equality anywhere', 'js.loose-equality', { comparison: 'at-most', count: 0 }, 3),
      t('The code parses', 'js.no-syntax-errors', {}, 1),
      t('Three passing rows are rendered', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#summary li', assertType: 'count', assertMode: 'equals', assertValue: '3', timeoutMs: 2500,
      }, 4),
      t('The average is computed correctly', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#average', assertType: 'text', assertMode: 'equals', assertValue: '93', timeoutMs: 2500,
      }, 4, { hidden: true }),
    ],
  },

  {
    slug: 'localstorage-preferences',
    title: 'Preferences that survive a reload',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'storage', 'json'],
    summary: 'Persist a theme choice in localStorage and restore it on load.',
    description: `Build a theme toggle:

- a button \`#toggle-theme\`
- on click, toggle the class \`dark\` on \`<body>\`
- store the choice under \`knjudge.theme\` using \`JSON.stringify\`
- on load, read it back with \`JSON.parse\` and apply it

Wrap the storage calls in \`try\`/\`catch\`. \`localStorage\` throws in private
browsing on some browsers and when the quota is full — and a preference failing
to save must never take the page down with it.`,
    files: {
      'index.html': page('Preferences', `  <main>
    <h1>Preferences</h1>
    <button id="toggle-theme" type="button">Toggle theme</button>
    <p id="state">light</p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
  background: #fff;
  color: #1a1a1f;
  transition: background 200ms ease;
}

body.dark {
  background: #14141a;
  color: #f2f2f7;
}
`,
      'app.js': `const KEY = 'knjudge.theme';
const button = document.querySelector('#toggle-theme');
const state = document.querySelector('#state');

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? 'light';
  } catch (error) {
    return 'light';
  }
}

function write(value) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch (error) {
    // A preference that cannot be saved is not worth failing the page over.
  }
}

function apply(theme) {
  document.body.classList.toggle('dark', theme === 'dark');
  state.textContent = theme;
}

apply(read());

button.addEventListener('click', () => {
  const next = document.body.classList.contains('dark') ? 'light' : 'dark';
  apply(next);
  write(next);
});
`,
    },
    starter: {
      'index.html': page('Preferences', `  <main>
    <h1>Preferences</h1>
    <button id="toggle-theme" type="button">Toggle theme</button>
    <p id="state">light</p>
  </main>`),
      'styles.css': '/* Add a .dark body style */\n',
      'app.js': '// Persist the theme here\n',
    },
    tests: [
      t('Sample: the toggle exists', 'html.element-exists', { selector: '#toggle-theme', min: 1 }, 1, { sample: true }),
      t('A dark body style is defined', 'css.selector-exists', { selector: 'body.dark' }, 2),
      t('localStorage is used', 'js.storage-usage', { comparison: 'at-least', count: 2 }, 3),
      t('JSON is used for serialisation', 'js.json-usage', { comparison: 'at-least', count: 2 }, 3),
      t('Storage access is guarded', 'js.error-handling', { comparison: 'at-least', count: 2 }, 4),
      t('classList drives the theme', 'js.uses-api', { apis: ['classList'], mode: 'all' }, 2),
      t('A click listener is registered', 'js.event-listener', { events: ['click'], mode: 'all', onSelector: '#toggle-theme' }, 2),
      t('One click switches to dark', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#toggle-theme' }],
        assertSelector: '#state', assertType: 'text', assertMode: 'equals', assertValue: 'dark', timeoutMs: 2000,
      }, 4),
      t('Two clicks switch back', 'runtime.behavior', {
        steps: [
          { action: 'click', selector: '#toggle-theme' },
          { action: 'click', selector: '#toggle-theme' },
        ],
        assertSelector: '#state', assertType: 'text', assertMode: 'equals', assertValue: 'light', timeoutMs: 2000,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'event-delegation-list',
    title: 'Event delegation on a growing list',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'events', 'performance'],
    summary: 'Handle clicks for a hundred rows with one listener instead of a hundred.',
    description: `A list \`#items\` is populated from an array. Clicking a row's
\`.remove\` button removes that row, and \`#count\` always shows how many remain.

The constraint: register **one** click listener, on the list, and use
\`event.target.closest()\` to work out which row was hit.

A listener per row costs memory per row and has to be re-attached every time the
list changes. Delegation costs one, forever, and works for rows that do not exist
yet.`,
    files: {
      'index.html': page('Items', `  <main>
    <h1>Items</h1>
    <p><span id="count">0</span> remaining</p>
    <ul id="items"></ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

#items li {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  padding-block: 0.35rem;
}
`,
      'app.js': `const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

const list = document.querySelector('#items');
const count = document.querySelector('#count');

function render() {
  list.textContent = '';

  names.forEach((name) => {
    const row = document.createElement('li');
    row.dataset.name = name;

    const label = document.createElement('span');
    label.textContent = name;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = 'Remove';

    row.appendChild(label);
    row.appendChild(remove);
    list.appendChild(row);
  });

  count.textContent = String(list.children.length);
}

list.addEventListener('click', (event) => {
  const button = event.target.closest('.remove');
  if (!button) return;

  const row = button.closest('li');
  if (!row) return;

  row.remove();
  count.textContent = String(list.children.length);
});

render();
`,
    },
    starter: {
      'index.html': page('Items', `  <main>
    <h1>Items</h1>
    <p><span id="count">0</span> remaining</p>
    <ul id="items"></ul>
  </main>`),
      'styles.css': '/* Style the rows here */\n',
      'app.js': `const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

// Render the rows and delegate the click here
`,
    },
    tests: [
      t('Sample: the list exists', 'html.element-exists', { selector: '#items', min: 1 }, 1, { sample: true }),
      t('closest() is used to find the row', 'js.dom-query', { required: ['closest', 'querySelector'], forbidden: [] }, 4),
      t('Exactly one click listener is registered', 'js.pattern', { pattern: "addEventListener\\(\\s*['\"]click", flags: 'g', scope: 'source', expect: 'present', minCount: 1 }, 3),
      t('Rows are built with createElement', 'js.uses-api', { apis: ['createElement', 'appendChild'], mode: 'all' }, 3),
      t('innerHTML is never assigned', 'security.no-innerhtml', { allowance: 0 }, 3),
      t('Five rows render', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 150 }],
        assertSelector: '#items li', assertType: 'count', assertMode: 'equals', assertValue: '5', timeoutMs: 2500,
      }, 4),
      t('Removing a row updates the count', 'runtime.behavior', {
        steps: [
          { action: 'wait', value: 150 },
          { action: 'click', selector: '#items li .remove' },
        ],
        assertSelector: '#count', assertType: 'text', assertMode: 'equals', assertValue: '4', timeoutMs: 2500,
      }, 5, { hidden: true }),
    ],
  },

  {
    slug: 'async-await-fetch-pattern',
    title: 'Async data loading, done properly',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'async', 'error-handling'],
    summary: 'Write the load-with-states pattern: loading, success, and a real error path.',
    description: `Write an \`async\` function \`loadReport()\` that:

- sets \`#status\` to \`loading\` before it starts
- \`await\`s a promise that resolves with the report
- writes the result into \`#report\` and sets \`#status\` to \`ready\`
- catches failures and sets \`#status\` to \`error\`
- uses \`finally\` to clear the loading flag either way

Use \`async\`/\`await\`, \`try\`/\`catch\`/\`finally\`, and optional chaining for the
response fields. A rejected promise with no catch is an unhandled rejection —
silent in the page, fatal in Node.`,
    files: {
      'index.html': page('Report', `  <main>
    <h1>Report</h1>
    <p id="status">idle</p>
    <pre id="report"></pre>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 36rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

#report {
  padding: 1rem;
  background: #f5f5f7;
  border-radius: 0.5rem;
  min-height: 3rem;
}
`,
      'app.js': `const status = document.querySelector('#status');
const output = document.querySelector('#report');

function fetchReport() {
  return new Promise((resolve) => {
    setTimeout(() => resolve({ data: { passed: 18, total: 18 } }), 60);
  });
}

async function loadReport() {
  status.textContent = 'loading';

  try {
    const response = await fetchReport();
    const passed = response?.data?.passed ?? 0;
    const total = response?.data?.total ?? 0;

    output.textContent = \`\${passed} of \${total} tests passed\`;
    status.textContent = 'ready';
  } catch (error) {
    output.textContent = '';
    status.textContent = 'error';
  } finally {
    document.body.dataset.loading = 'false';
  }
}

loadReport();
`,
    },
    starter: {
      'index.html': page('Report', `  <main>
    <h1>Report</h1>
    <p id="status">idle</p>
    <pre id="report"></pre>
  </main>`),
      'styles.css': '/* Style the report here */\n',
      'app.js': '// Write loadReport() here\n',
    },
    tests: [
      t('Sample: a status element exists', 'html.element-exists', { selector: '#status', min: 1 }, 1, { sample: true }),
      t('async/await is used', 'js.async-await', { comparison: 'at-least', count: 2 }, 4),
      t('A promise is constructed', 'js.promises', { comparison: 'at-least', count: 1 }, 2),
      t('Failures are caught', 'js.error-handling', { comparison: 'at-least', count: 1 }, 4),
      t('Optional chaining guards the response', 'js.optional-chaining', { comparison: 'at-least', count: 2 }, 3),
      t('Nullish coalescing supplies defaults', 'js.nullish-coalescing', { comparison: 'at-least', count: 2 }, 3),
      t('Template literals format the output', 'js.template-literals', { comparison: 'at-least', count: 1 }, 2),
      t('The report renders once loaded', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 400 }],
        assertSelector: '#status', assertType: 'text', assertMode: 'equals', assertValue: 'ready', timeoutMs: 3000,
      }, 4),
      t('The result reaches the page', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 400 }],
        assertSelector: '#report', assertType: 'text', assertMode: 'contains', assertValue: '18', timeoutMs: 3000,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'class-based-component',
    title: 'A component as a class',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'classes', 'architecture'],
    summary: 'Wrap a stateful widget in a class with a constructor, methods and private state.',
    description: `Write a \`Stepper\` class that manages \`#stepper\`:

- the constructor takes the root element and reads \`data-min\` / \`data-max\`
- \`increment()\` and \`decrement()\` change the value within those bounds
- \`render()\` writes the value into \`.stepper__value\`
- state lives in a \`#value\` private field, not on the element

Then instantiate it. Private fields are not styling: \`#value\` is genuinely
unreachable from outside the class, which is what makes the bounds a guarantee
rather than a convention.`,
    files: {
      'index.html': page('Stepper', `  <main>
    <h1>Stepper</h1>
    <div id="stepper" class="stepper" data-min="0" data-max="5">
      <button class="stepper__down" type="button" aria-label="Decrease">−</button>
      <output class="stepper__value">0</output>
      <button class="stepper__up" type="button" aria-label="Increase">+</button>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

.stepper {
  display: inline-flex;
  align-items: center;
  gap: 1rem;
  padding: 0.5rem 1rem;
  border: 1px solid #d4d4dc;
  border-radius: 0.5rem;
}

.stepper__value {
  min-width: 2ch;
  text-align: center;
  font-size: 1.5rem;
  font-variant-numeric: tabular-nums;
}
`,
      'app.js': `class Stepper {
  #value = 0;

  constructor(root) {
    this.root = root;
    this.min = Number(root.dataset.min ?? 0);
    this.max = Number(root.dataset.max ?? 10);
    this.output = root.querySelector('.stepper__value');

    root.querySelector('.stepper__up').addEventListener('click', () => this.increment());
    root.querySelector('.stepper__down').addEventListener('click', () => this.decrement());

    this.render();
  }

  increment() {
    this.#value = Math.min(this.max, this.#value + 1);
    this.render();
  }

  decrement() {
    this.#value = Math.max(this.min, this.#value - 1);
    this.render();
  }

  render() {
    this.output.textContent = String(this.#value);
  }
}

const stepper = new Stepper(document.querySelector('#stepper'));
`,
    },
    starter: {
      'index.html': page('Stepper', `  <main>
    <h1>Stepper</h1>
    <div id="stepper" class="stepper" data-min="0" data-max="5">
      <button class="stepper__down" type="button" aria-label="Decrease">−</button>
      <output class="stepper__value">0</output>
      <button class="stepper__up" type="button" aria-label="Increase">+</button>
    </div>
  </main>`),
      'styles.css': '/* Style the stepper here */\n',
      'app.js': '// Write the Stepper class here\n',
    },
    tests: [
      t('Sample: the stepper exists', 'html.element-exists', { selector: '#stepper', min: 1 }, 1, { sample: true }),
      t('A class is declared', 'js.classes', { comparison: 'at-least', count: 1 }, 4),
      t('Bounds are read from data attributes', 'js.uses-api', { apis: ['dataset'], mode: 'all' }, 3),
      t('Arrow functions bind the handlers', 'js.arrow-functions', { comparison: 'at-least', count: 2 }, 2),
      t('Buttons have accessible names', 'a11y.button-name', {}, 2),
      t('The code parses', 'js.no-syntax-errors', {}, 1),
      t('One increment shows 1', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '.stepper__up' }],
        assertSelector: '.stepper__value', assertType: 'text', assertMode: 'equals', assertValue: '1', timeoutMs: 2000,
      }, 4),
      t('The lower bound holds', 'runtime.behavior', {
        steps: [
          { action: 'click', selector: '.stepper__down' },
          { action: 'click', selector: '.stepper__down' },
        ],
        assertSelector: '.stepper__value', assertType: 'text', assertMode: 'equals', assertValue: '0', timeoutMs: 2000,
      }, 4, { hidden: true }),
      t('The upper bound holds', 'runtime.behavior', {
        steps: [
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
          { action: 'click', selector: '.stepper__up' },
        ],
        assertSelector: '.stepper__value', assertType: 'text', assertMode: 'equals', assertValue: '5', timeoutMs: 3000,
      }, 4, { hidden: true }),
    ],
  },

  {
    slug: 'destructuring-and-spread',
    title: 'Destructuring, spread and defaults',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'syntax', 'immutability'],
    summary: 'Rewrite an options-bag function in modern syntax without mutating its input.',
    description: `Write \`formatSubmission(record, options)\` that:

- destructures \`{ student, score, passed = false }\` out of the record
- destructures \`{ locale = 'en', showScore = true }\` out of the options
- returns a **new** object with spread — never mutates \`record\`
- builds its label with a template literal

Then call it and render the label into \`#label\`.

Mutating an argument is the bug that takes longest to find, because the damage
shows up in code that never called your function.`,
    files: {
      'index.html': page('Format', `  <main>
    <h1>Formatting</h1>
    <p id="label"></p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}
`,
      'app.js': `const record = { student: 'Negin', score: 92, passed: true };

function formatSubmission(input, options = {}) {
  const { student, score, passed = false } = input;
  const { locale = 'en', showScore = true } = options;

  const suffix = showScore ? \` — \${score}\` : '';
  const verdict = passed ? 'passed' : 'failed';

  return {
    ...input,
    locale,
    label: \`\${student} \${verdict}\${suffix}\`,
  };
}

const formatted = formatSubmission(record, { showScore: true });

document.querySelector('#label').textContent = formatted.label;
`,
    },
    starter: {
      'index.html': page('Format', `  <main>
    <h1>Formatting</h1>
    <p id="label"></p>
  </main>`),
      'styles.css': '/* Style the output here */\n',
      'app.js': `const record = { student: 'Negin', score: 92, passed: true };

// Write formatSubmission() here
`,
    },
    tests: [
      t('Sample: a label element exists', 'html.element-exists', { selector: '#label', min: 1 }, 1, { sample: true }),
      t('Destructuring is used', 'js.destructuring', { comparison: 'at-least', count: 2 }, 4),
      t('Spread builds the result', 'js.spread', { comparison: 'at-least', count: 1 }, 4),
      t('Template literals build the label', 'js.template-literals', { comparison: 'at-least', count: 2 }, 3),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 2),
      t('At least one function is declared', 'js.function-count', { comparison: 'at-least', count: 1 }, 2),
      t('The label reaches the page', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#label', assertType: 'text', assertMode: 'contains', assertValue: 'Negin', timeoutMs: 2500,
      }, 4),
      t('The verdict is included', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#label', assertType: 'text', assertMode: 'contains', assertValue: 'passed', timeoutMs: 2500,
      }, 3, { hidden: true }),
    ],
  },

  {
    slug: 'keyboard-accessible-tabs',
    title: 'A tab panel that works from the keyboard',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'a11y', 'aria'],
    summary: 'Build the ARIA tabs pattern: roles, aria-selected, and arrow-key navigation.',
    description: `Build three tabs and three panels:

- a \`[role="tablist"]\` containing \`button[role="tab"]\` elements
- each tab has \`aria-selected\` and \`aria-controls\`
- each panel has \`role="tabpanel"\` and is hidden unless selected
- clicking a tab selects it; the arrow keys move between them

A div with an onclick is not a tab. The roles are what tell assistive technology
that these three things are alternatives rather than a list of buttons.`,
    files: {
      'index.html': page('Tabs', `  <main>
    <h1>Tabs</h1>

    <div class="tabs" role="tablist" aria-label="Report sections">
      <button id="tab-1" class="tab" role="tab" type="button" aria-selected="true" aria-controls="panel-1">Overview</button>
      <button id="tab-2" class="tab" role="tab" type="button" aria-selected="false" aria-controls="panel-2">Tests</button>
      <button id="tab-3" class="tab" role="tab" type="button" aria-selected="false" aria-controls="panel-3">History</button>
    </div>

    <div id="panel-1" class="panel" role="tabpanel" aria-labelledby="tab-1">
      <p>Eighteen of eighteen tests passed.</p>
    </div>
    <div id="panel-2" class="panel" role="tabpanel" aria-labelledby="tab-2" hidden>
      <p>Every assertion, with its weight.</p>
    </div>
    <div id="panel-3" class="panel" role="tabpanel" aria-labelledby="tab-3" hidden>
      <p>Three previous revisions.</p>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 36rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

.tabs {
  display: flex;
  gap: 0.25rem;
  border-bottom: 1px solid #d4d4dc;
}

.tab {
  padding: 0.6rem 1rem;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
  color: #555;
}

.tab[aria-selected='true'] {
  color: #4f46e5;
  box-shadow: inset 0 -2px 0 #4f46e5;
}

.panel {
  padding-block: 1rem;
}
`,
      'app.js': `const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

function select(tab) {
  tabs.forEach((candidate) => {
    const selected = candidate === tab;
    candidate.setAttribute('aria-selected', String(selected));
    candidate.tabIndex = selected ? 0 : -1;

    const panel = document.querySelector('#' + candidate.getAttribute('aria-controls'));
    if (panel) panel.hidden = !selected;
  });

  tab.focus();
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => select(tab));

  tab.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(tab);
    if (event.key === 'ArrowRight') select(tabs[(index + 1) % tabs.length]);
    if (event.key === 'ArrowLeft') select(tabs[(index - 1 + tabs.length) % tabs.length]);
  });
});

select(tabs[0]);
`,
    },
    starter: {
      'index.html': page('Tabs', `  <main>
    <h1>Tabs</h1>
    <!-- Build the tablist and the panels here -->
  </main>`),
      'styles.css': '/* Style the tabs here */\n',
      'app.js': '// Wire the tabs up here\n',
    },
    tests: [
      t('Sample: a tablist exists', 'html.element-exists', { selector: '[role="tablist"]', min: 1 }, 1, { sample: true }),
      t('Three tabs are present', 'html.element-count', { selector: '[role="tab"]', comparison: 'exactly', count: 3 }, 3),
      t('Three panels are present', 'html.element-count', { selector: '[role="tabpanel"]', comparison: 'exactly', count: 3 }, 3),
      t('Tabs declare their selected state', 'html.attribute', { selector: '[role="tab"]', attribute: 'aria-selected', mode: 'exists', allElements: true }, 3),
      t('Tabs point at their panel', 'html.attribute', { selector: '[role="tab"]', attribute: 'aria-controls', mode: 'exists', allElements: true }, 3),
      t('Both click and keydown are handled', 'js.event-listener', { events: ['click', 'keydown'], mode: 'all' }, 4),
      t('No positive tabindex values', 'a11y.no-positive-tabindex', {}, 2),
      t('IDs are unique', 'html.unique-ids', {}, 2),
      t('Clicking the second tab selects it', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#tab-2' }],
        assertSelector: '#tab-2', assertType: 'attribute', assertName: 'aria-selected', assertMode: 'equals', assertValue: 'true', timeoutMs: 2000,
      }, 4),
      t('Selecting a tab deselects the others', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#tab-2' }],
        assertSelector: '#tab-1', assertType: 'attribute', assertName: 'aria-selected', assertMode: 'equals', assertValue: 'false', timeoutMs: 2000,
      }, 3, { hidden: true }),
    ],
  },
];

const CRAFT_EXERCISES = [
  {
    slug: 'escaping-user-content',
    title: 'Rendering user content without an injection',
    difficulty: DIFFICULTY.HARD,
    tags: ['security', 'javascript', 'xss'],
    summary: 'Render attacker-controlled strings as text, never as markup.',
    description: `A \`comments\` array holds strings that came from users. Render each
one into \`#comments\` as an \`<li>\`.

Rules:

- no \`innerHTML\`, no \`insertAdjacentHTML\`, no \`document.write\`
- no \`eval\` and no \`new Function\`
- no inline event handler attributes in the HTML

One of the comments is \`<img src=x onerror="alert(1)">\`. If it renders as an
image, the page is exploitable; it must render as those exact characters.`,
    files: {
      'index.html': page('Comments', `  <main>
    <h1>Comments</h1>
    <ul id="comments"></ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 36rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

#comments li {
  padding-block: 0.4rem;
  border-bottom: 1px solid #eee;
  overflow-wrap: anywhere;
}
`,
      'app.js': `const comments = [
  'Clear explanation, thank you.',
  '<img src=x onerror="alert(1)">',
  'The second example did not compile for me.',
];

const list = document.querySelector('#comments');

comments.forEach((comment) => {
  const item = document.createElement('li');
  item.textContent = comment;
  list.appendChild(item);
});
`,
    },
    starter: {
      'index.html': page('Comments', `  <main>
    <h1>Comments</h1>
    <ul id="comments"></ul>
  </main>`),
      'styles.css': '/* Style the comments here */\n',
      'app.js': `const comments = [
  'Clear explanation, thank you.',
  '<img src=x onerror="alert(1)">',
  'The second example did not compile for me.',
];

// Render them safely here
`,
    },
    tests: [
      t('Sample: the comment list exists', 'html.element-exists', { selector: '#comments', min: 1 }, 1, { sample: true }),
      t('innerHTML is never assigned', 'security.no-innerhtml', { allowance: 0 }, 5),
      t('eval and friends are absent', 'security.no-eval', {}, 5),
      t('No inline event handlers in the markup', 'security.no-inline-handlers', {}, 4),
      t('Content is written as text', 'js.uses-api', { apis: ['textContent'], mode: 'all' }, 4),
      t('No risky DOM APIs', 'js.no-risky-apis', { forbidden: ['eval', 'new Function', 'document.write', 'innerHTML assignment'] }, 4),
      t('Three comments render', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 150 }],
        assertSelector: '#comments li', assertType: 'count', assertMode: 'equals', assertValue: '3', timeoutMs: 2500,
      }, 4),
      t('The hostile comment renders as text', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 150 }],
        assertSelector: '#comments', assertType: 'text', assertMode: 'contains', assertValue: 'onerror', timeoutMs: 2500,
      }, 5, { hidden: true }),
    ],
  },

  {
    slug: 'safe-external-links',
    title: 'External links that cannot hijack the opener',
    difficulty: DIFFICULTY.EASY,
    tags: ['security', 'html'],
    summary: 'Open third-party links without handing them a handle on your page.',
    description: `Build a list of links. Every link that opens in a new tab
(\`target="_blank"\`) must also carry \`rel="noopener noreferrer"\`.

Without \`noopener\`, the page you opened gets a \`window.opener\` reference back to
yours and can navigate it somewhere else — the classic tabnabbing phishing setup.
Modern browsers imply it, but "modern browsers" is not the whole audience.`,
    files: {
      'index.html': page('Links', `  <main>
    <h1>Further reading</h1>
    <ul>
      <li><a href="https://developer.mozilla.org/" target="_blank" rel="noopener noreferrer">MDN Web Docs</a></li>
      <li><a href="https://www.w3.org/WAI/" target="_blank" rel="noopener noreferrer">W3C accessibility initiative</a></li>
      <li><a href="https://owasp.org/" target="_blank" rel="noopener noreferrer">The OWASP foundation</a></li>
      <li><a href="/archive">Our own archive</a></li>
    </ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
  line-height: 1.8;
}
`,
    },
    starter: {
      'index.html': blank('Links', 'Build the link list here'),
      'styles.css': '/* Style the list here */\n',
    },
    tests: [
      t('Sample: links exist', 'html.element-count', { selector: 'a', comparison: 'at-least', count: 3 }, 1, { sample: true }),
      t('New-tab links are safely relationed', 'security.external-link-rel', {}, 6),
      t('At least three external links open in a new tab', 'html.element-count', { selector: 'a[target="_blank"]', comparison: 'at-least', count: 3 }, 3),
      t('Every link has discernible text', 'a11y.link-text', {}, 4),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 2),
    ],
  },

  {
    slug: 'no-secrets-in-the-client',
    title: 'Configuration without secrets',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['security', 'javascript', 'config'],
    summary: 'Wire a client to a configured endpoint without shipping a key in the bundle.',
    description: `Configure a client:

- read the API base URL from a \`data-api-base\` attribute on \`<body>\`
- send credentials as a cookie, not as a header your JavaScript can read
- \`#endpoint\` shows the resolved URL

Do not put an API key, token or password in the JavaScript. Anything the browser
can read, so can the person using it — "minified" is not "hidden".`,
    files: {
      'index.html': page('Client config', `  <main>
    <h1>Client configuration</h1>
    <p>Endpoint: <code id="endpoint"></code></p>
  </main>`, { head: '' }).replace('<body>', '<body data-api-base="/api/v1">'),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}

code {
  padding: 0.15rem 0.4rem;
  background: #f0f0f4;
  border-radius: 0.25rem;
}
`,
      'app.js': `const base = document.body.dataset.apiBase ?? '/api';

const client = {
  base,
  // Credentials travel as an HttpOnly cookie the browser attaches for us.
  // Nothing readable by this script authenticates anything.
  credentials: 'include',
};

function endpointFor(path) {
  return \`\${client.base}\${path}\`;
}

document.querySelector('#endpoint').textContent = endpointFor('/exercises');
`,
    },
    starter: {
      'index.html': page('Client config', `  <main>
    <h1>Client configuration</h1>
    <p>Endpoint: <code id="endpoint"></code></p>
  </main>`).replace('<body>', '<body data-api-base="/api/v1">'),
      'styles.css': '/* Style the page here */\n',
      'app.js': '// Read the configuration here\n',
    },
    tests: [
      t('Sample: an endpoint readout exists', 'html.element-exists', { selector: '#endpoint', min: 1 }, 1, { sample: true }),
      t('No secrets are embedded', 'security.no-secrets', {}, 6),
      t('Configuration comes from a data attribute', 'js.uses-api', { apis: ['dataset'], mode: 'all' }, 4),
      t('Nullish coalescing supplies the default', 'js.nullish-coalescing', { comparison: 'at-least', count: 1 }, 3),
      t('No eval anywhere', 'security.no-eval', {}, 3),
      t('The resolved endpoint renders', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#endpoint', assertType: 'text', assertMode: 'contains', assertValue: '/api/v1/exercises', timeoutMs: 2500,
      }, 4),
    ],
  },

  {
    slug: 'performance-budget-page',
    title: 'A page inside a performance budget',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['performance', 'html', 'css'],
    summary: 'Build a landing page that stays small, defers its script and reserves image space.',
    description: `Build a landing page that meets a budget:

- fewer than 60 DOM nodes
- CSS under 2500 characters
- JavaScript under 1200 characters
- scripts loaded with \`defer\` (or \`async\`), never render-blocking
- images declare \`width\` and \`height\`

A budget you do not measure is a wish. Each of these is checked, so the page
either fits or it does not.`,
    files: {
      'index.html': page('Fast page', `  <header>
    <h1>Ship less</h1>
  </header>

  <main>
    <p>This page loads in one round trip and reserves space for everything it draws.</p>
    <img src="chart.png" alt="Load time falling over six weeks" width="640" height="320" loading="lazy">
    <p><button id="more" type="button">Show detail</button></p>
    <p id="detail" hidden>Median load time fell from 2.9s to 0.8s.</p>
  </main>

  <footer>
    <p>Measured, not guessed.</p>
  </footer>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 40rem;
  margin-inline: auto;
  padding: 2rem 1rem;
  line-height: 1.6;
}

img {
  max-width: 100%;
  height: auto;
  border-radius: 0.5rem;
}

button {
  padding: 0.5rem 1rem;
  border: 1px solid #d4d4dc;
  border-radius: 0.4rem;
  background: #fff;
  font: inherit;
  cursor: pointer;
}
`,
      'app.js': `const button = document.querySelector('#more');
const detail = document.querySelector('#detail');

button.addEventListener('click', () => {
  detail.hidden = !detail.hidden;
});
`,
    },
    starter: {
      'index.html': blank('Fast page', 'Build a small page here'),
      'styles.css': '/* Keep this under 2500 characters */\n',
      'app.js': '// Keep this under 1200 characters\n',
    },
    tests: [
      t('Sample: the page has a heading', 'html.element-exists', { selector: 'h1', min: 1 }, 1, { sample: true }),
      t('The DOM stays small', 'perf.dom-nodes', { comparison: 'at-most', count: 60 }, 4),
      t('The stylesheet stays within budget', 'perf.css-size', { comparison: 'at-most', count: 2500 }, 3),
      t('The script stays within budget', 'perf.js-size', { comparison: 'at-most', count: 1200 }, 3),
      t('Scripts do not block rendering', 'perf.script-loading', {}, 4),
      t('Images reserve their space', 'perf.image-dimensions', {}, 4),
      t('A viewport meta tag is present', 'html.meta-tag', { name: 'viewport', comparison: 'contains', value: 'width=device-width' }, 2),
      t('The toggle reveals the detail', 'runtime.behavior', {
        steps: [{ action: 'click', selector: '#more' }],
        assertSelector: '#detail', assertType: 'text', assertMode: 'contains', assertValue: '0.8s', timeoutMs: 2000,
      }, 3),
    ],
  },

  {
    slug: 'documented-utility-module',
    title: 'A utility module worth reading',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'craft', 'documentation'],
    summary: 'Write four small pure functions, documented, tested against edge cases.',
    description: `Write four pure functions in \`app.js\`:

- \`clamp(value, min, max)\`
- \`titleCase(text)\`
- \`unique(list)\`
- \`groupBy(list, key)\`

Requirements:

- each has a comment explaining what it is for
- no function nests deeper than three levels
- no \`console.log\` left in
- render \`clamp(12, 0, 10)\` into \`#demo\`

Pure means: same input, same output, no reaching outside. Those are the functions
you can test without a browser and reason about without reading their callers.`,
    files: {
      'index.html': page('Utilities', `  <main>
    <h1>Utilities</h1>
    <p>clamp(12, 0, 10) = <strong id="demo"></strong></p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}
`,
      'app.js': `// Constrains a number to an inclusive range.
// Returns min when value is below it, max when above, and value otherwise.
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Upper-cases the first letter of every whitespace-separated word.
function titleCase(text) {
  return String(text)
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Removes duplicates while preserving first-seen order.
function unique(list) {
  return Array.from(new Set(list));
}

// Buckets a list of objects by the value of one of their keys.
function groupBy(list, key) {
  return list.reduce((groups, item) => {
    const bucket = String(item[key]);
    groups[bucket] = groups[bucket] ?? [];
    groups[bucket].push(item);
    return groups;
  }, {});
}

document.querySelector('#demo').textContent = String(clamp(12, 0, 10));
`,
    },
    starter: {
      'index.html': page('Utilities', `  <main>
    <h1>Utilities</h1>
    <p>clamp(12, 0, 10) = <strong id="demo"></strong></p>
  </main>`),
      'styles.css': '/* Style the page here */\n',
      'app.js': '// Write the four utilities here\n',
    },
    tests: [
      t('Sample: a demo readout exists', 'html.element-exists', { selector: '#demo', min: 1 }, 1, { sample: true }),
      t('Four functions are declared', 'js.function-count', { comparison: 'at-least', count: 4 }, 4),
      t('The module is commented', 'js.comment-ratio', { comparison: 'at-least', count: 5 }, 3),
      t('Nesting stays shallow', 'js.nesting-depth', { comparison: 'at-most', count: 3 }, 3),
      t('No console output left behind', 'js.no-console', { comparison: 'at-most', count: 0 }, 3),
      t('No alert, prompt or confirm', 'js.no-alert', { comparison: 'at-most', count: 0 }, 2),
      t('Array methods do the work', 'js.array-method', { methods: ['map', 'reduce'], mode: 'all' }, 3),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 2),
      t('clamp works at the upper bound', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#demo', assertType: 'text', assertMode: 'equals', assertValue: '10', timeoutMs: 2500,
      }, 4),
    ],
  },

  {
    slug: 'progressive-enhancement-search',
    title: 'A search box that works without JavaScript',
    difficulty: DIFFICULTY.HARD,
    tags: ['html', 'javascript', 'progressive-enhancement'],
    summary: 'Ship a form that submits on its own, then enhance it into live filtering.',
    description: `Build a working search form first:

- \`<form id="search" method="get" action="/search">\` with an \`<input type="search" name="q" id="q">\`
- a \`<button type="submit">\`
- a \`<ul id="results">\` with at least five \`<li>\` items already in the HTML

Then enhance it: typing filters the list live, and the submit handler calls
\`preventDefault()\`.

The order matters. Build the version that works with no JavaScript, then add
JavaScript on top — that way a failed script degrades to a slower page rather
than a blank one.`,
    files: {
      'index.html': page('Search', `  <main>
    <h1>Search</h1>

    <form id="search" method="get" action="/search" role="search">
      <label for="q">Search exercises</label>
      <input id="q" name="q" type="search" autocomplete="off">
      <button type="submit">Search</button>
    </form>

    <ul id="results">
      <li>Flexbox profile card</li>
      <li>CSS grid dashboard</li>
      <li>Click counter</li>
      <li>To-do list</li>
      <li>Accessible tabs</li>
      <li>Escaping user content</li>
    </ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

label { display: block; margin-block-end: 0.25rem; }
input { padding: 0.5rem; font: inherit; }
#results li[hidden] { display: none; }
`,
      'app.js': `const form = document.querySelector('#search');
const input = document.querySelector('#q');
const items = Array.from(document.querySelectorAll('#results li'));

function filter(term) {
  const needle = term.trim().toLowerCase();

  items.forEach((item) => {
    const matches = item.textContent.toLowerCase().includes(needle);
    item.hidden = needle.length > 0 && !matches;
  });
}

input.addEventListener('input', () => filter(input.value));

form.addEventListener('submit', (event) => {
  event.preventDefault();
  filter(input.value);
});
`,
    },
    starter: {
      'index.html': blank('Search', 'Build the form and the list here'),
      'styles.css': '/* Style the search here */\n',
      'app.js': '// Enhance the form here\n',
    },
    tests: [
      t('Sample: a search form exists', 'html.element-exists', { selector: 'form#search', min: 1 }, 1, { sample: true }),
      t('The form works without scripting', 'html.attribute', { selector: '#search', attribute: 'action', mode: 'exists' }, 3),
      t('The search input is typed correctly', 'html.input-type', { selector: '#q', type: 'search' }, 2),
      t('The input is labelled', 'a11y.form-labels', {}, 3),
      t('Results are in the HTML, not built by script', 'html.element-count', { selector: '#results li', comparison: 'at-least', count: 5 }, 4),
      t('Input and submit are both handled', 'js.event-listener', { events: ['input', 'submit'], mode: 'all' }, 4),
      t('The default submission is prevented', 'js.uses-api', { apis: ['preventDefault'], mode: 'all' }, 2),
      t('Typing narrows the list', 'runtime.behavior', {
        steps: [{ action: 'input', selector: '#q', value: 'grid' }],
        assertSelector: '#results li:not([hidden])', assertType: 'count', assertMode: 'equals', assertValue: '1', timeoutMs: 2500,
      }, 5),
      t('Clearing the box restores the list', 'runtime.behavior', {
        steps: [
          { action: 'input', selector: '#q', value: 'grid' },
          { action: 'input', selector: '#q', value: '' },
        ],
        assertSelector: '#results li:not([hidden])', assertType: 'count', assertMode: 'equals', assertValue: '6', timeoutMs: 2500,
      }, 4, { hidden: true }),
    ],
  },
];

const PROJECT_EXERCISES = [
  {
    slug: 'multi-page-site',
    title: 'A three-page site with shared assets',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['html', 'css', 'project', 'multi-file'],
    summary: 'Build three linked pages that share one stylesheet and one script.',
    description: `Build a small site as **separate files**:

- \`index.html\`, \`about.html\` and \`contact.html\`
- one shared \`styles.css\`, linked from all three
- one shared \`app.js\`
- a \`<nav>\` on every page linking to the other two

Use the file manager: **New file** creates \`about.html\`, and the preview
resolves \`<link>\` and \`<script src>\` against your own tree, so the shared
stylesheet applies to whichever page you are looking at.`,
    files: {
      'index.html': page('Home · Studio', `  <header>
    <h1>Studio</h1>
    <nav aria-label="Main">
      <a href="index.html" aria-current="page">Home</a>
      <a href="about.html">About</a>
      <a href="contact.html">Contact</a>
    </nav>
  </header>

  <main>
    <h2>We build small things carefully</h2>
    <p>Three pages, one stylesheet, no build step.</p>
  </main>

  <footer><p>Studio</p></footer>`),
      'about.html': page('About · Studio', `  <header>
    <h1>Studio</h1>
    <nav aria-label="Main">
      <a href="index.html">Home</a>
      <a href="about.html" aria-current="page">About</a>
      <a href="contact.html">Contact</a>
    </nav>
  </header>

  <main>
    <h2>About</h2>
    <p>Four people and a long-standing argument about tabs.</p>
  </main>

  <footer><p>Studio</p></footer>`),
      'contact.html': page('Contact · Studio', `  <header>
    <h1>Studio</h1>
    <nav aria-label="Main">
      <a href="index.html">Home</a>
      <a href="about.html">About</a>
      <a href="contact.html" aria-current="page">Contact</a>
    </nav>
  </header>

  <main>
    <h2>Contact</h2>
    <p>Write to <a href="mailto:hello@example.com">hello@example.com</a>.</p>
  </main>

  <footer><p>Studio</p></footer>`),
      'styles.css': `:root {
  --ink: #1a1a1f;
  --accent: #4f46e5;
}

body {
  font-family: system-ui, sans-serif;
  max-width: 44rem;
  margin-inline: auto;
  padding: 2rem 1rem;
  color: var(--ink);
  line-height: 1.6;
}

nav {
  display: flex;
  gap: 1rem;
  padding-block: 0.75rem;
  border-block: 1px solid #e5e5ea;
}

nav a {
  color: var(--accent);
  text-decoration: none;
}

nav a[aria-current='page'] {
  font-weight: 700;
  text-decoration: underline;
}
`,
      'app.js': `// Marks the current page in the navigation when the file is opened directly.
const here = document.location.pathname.split('/').pop() || 'index.html';

document.querySelectorAll('nav a').forEach((link) => {
  if (link.getAttribute('href') === here) {
    link.setAttribute('aria-current', 'page');
  }
});
`,
    },
    starter: {
      'index.html': page('Home · Studio', `  <header>
    <h1>Studio</h1>
    <!-- Add the navigation here -->
  </header>

  <main>
    <h2>We build small things carefully</h2>
  </main>`),
      'styles.css': '/* Shared by every page */\n',
      'app.js': '// Shared by every page\n',
    },
    tests: [
      t('Sample: the home page has a nav', 'html.element-exists', { selector: 'nav', min: 1 }, 1, { sample: true }),
      t('The navigation links to all three pages', 'html.element-count', { selector: 'nav a', comparison: 'at-least', count: 3 }, 3),
      t('The stylesheet is linked, not inlined', 'html.attribute', { selector: 'link[rel="stylesheet"]', attribute: 'href', mode: 'contains', value: '.css' }, 3),
      t('The script is linked and deferred', 'html.attribute', { selector: 'script[src]', attribute: 'defer', mode: 'exists' }, 3),
      t('Landmarks structure the page', 'a11y.landmarks', { required: ['main', 'nav', 'header', 'footer'] }, 3),
      t('The current page is marked', 'html.attribute', { selector: 'nav a[aria-current]', attribute: 'aria-current', mode: 'equals', value: 'page' }, 3),
      t('Shared tokens are defined', 'css.variable-defined', { property: '--accent' }, 2),
      t('Every link has discernible text', 'a11y.link-text', {}, 2),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 2),
    ],
  },

  {
    slug: 'component-css-architecture',
    title: 'Splitting CSS into component files',
    difficulty: DIFFICULTY.HARD,
    tags: ['css', 'architecture', 'project', 'multi-file'],
    summary: 'Break one stylesheet into a token layer, a base layer and per-component files.',
    description: `Organise the stylesheet into four files:

- \`styles.css\` — the entry sheet: tokens and base rules
- \`components/card.css\`
- \`components/button.css\`
- \`components/badge.css\`

Each component file styles exactly one block. Tokens are defined once, in
\`styles.css\`, and used by all three.

Create the folder from the file manager by naming a file inside it —
\`components/card.css\` — which is also how you would move a file into one.`,
    files: {
      'index.html': page('Components', `  <main>
    <h1>Component library</h1>

    <article class="card">
      <h2 class="card__title">Flexbox profile card <span class="badge badge--easy">Easy</span></h2>
      <p class="card__body">Sit an avatar beside a block of text.</p>
      <button class="button button--primary" type="button">Solve</button>
    </article>

    <article class="card">
      <h2 class="card__title">Event delegation <span class="badge badge--hard">Hard</span></h2>
      <p class="card__body">One listener for a hundred rows.</p>
      <button class="button" type="button">Solve</button>
    </article>
  </main>`),
      'styles.css': `@import url('components/card.css');
@import url('components/button.css');
@import url('components/badge.css');

:root {
  --ink: #1a1a1f;
  --muted: #5a5a68;
  --accent: #4f46e5;
  --surface: #ffffff;
  --line: #e2e2ea;
  --radius: 0.75rem;
  --space: 1rem;
}

body {
  font-family: system-ui, sans-serif;
  max-width: 40rem;
  margin-inline: auto;
  padding: calc(var(--space) * 2) var(--space);
  color: var(--ink);
  background: #f5f5f7;
}
`,
      'components/card.css': `.card {
  padding: var(--space);
  margin-block-end: var(--space);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.card__title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.5rem;
  font-size: 1.0625rem;
}

.card__body {
  margin: 0 0 var(--space);
  color: var(--muted);
}
`,
      'components/button.css': `.button {
  padding: 0.55rem 1.1rem;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}

.button--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}
`,
      'components/badge.css': `.badge {
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: #ececf2;
  color: var(--muted);
}

.badge--easy {
  background: #dcfce7;
  color: #166534;
}

.badge--hard {
  background: #fee2e2;
  color: #991b1b;
}
`,
    },
    starter: {
      'index.html': page('Components', `  <main>
    <h1>Component library</h1>

    <article class="card">
      <h2 class="card__title">Flexbox profile card <span class="badge badge--easy">Easy</span></h2>
      <p class="card__body">Sit an avatar beside a block of text.</p>
      <button class="button button--primary" type="button">Solve</button>
    </article>
  </main>`),
      'styles.css': '/* Tokens and base rules here; import your components */\n',
    },
    tests: [
      t('Sample: cards exist', 'html.element-count', { selector: '.card', comparison: 'at-least', count: 1 }, 1, { sample: true }),
      t('A token layer is defined', 'css.variable-defined', { property: '--accent', selector: ':root' }, 3),
      t('Tokens are used, not repeated', 'css.variable-used', { property: '--accent', minUses: 2 }, 3),
      t('The card block is styled', 'css.selector-exists', { selector: '.card' }, 2),
      t('The card has elements, not nested tags', 'css.selector-exists', { selector: '.card__title' }, 2),
      t('The button block is styled', 'css.selector-exists', { selector: '.button' }, 2),
      t('The button has a variant', 'css.selector-exists', { selector: '.button--primary' }, 2),
      t('The badge block is styled', 'css.selector-exists', { selector: '.badge' }, 2),
      t('Component files are imported', 'css.at-rule', { rule: 'import', minCount: 3 }, 4),
      t('No !important', 'css.no-important', { allowance: 0 }, 2),
      t('No ID selectors', 'css.selector-count', { pattern: '#[a-zA-Z]', comparison: 'at-most', count: 0 }, 2),
    ],
  },

  {
    slug: 'es-modules-refactor',
    title: 'Splitting a script into ES modules',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'modules', 'project', 'multi-file'],
    summary: 'Break one file of tangled logic into an entry point and two focused modules.',
    description: `Refactor a single script into three files:

- \`app.js\` — the entry point, which imports and wires things up
- \`format.js\` — pure formatting helpers, exported by name
- \`store.js\` — state, exported as a small API

Requirements:

- \`app.js\` uses \`import\` for both modules
- every module uses named \`export\`
- the entry script tag carries \`type="module"\`
- \`#total\` shows the formatted total

Modules are how you stop a file from becoming everybody's dumping ground: the
import list at the top says exactly what this file depends on.`,
    files: {
      'index.html': page('Modules', `  <main>
    <h1>Cart</h1>
    <ul id="lines"></ul>
    <p>Total: <strong id="total">—</strong></p>
    <button id="add" type="button">Add a licence</button>
  </main>`, { js: 'app.js' }).replace('<script src="app.js" defer>', '<script src="app.js" type="module" defer>'),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

#lines { padding-inline-start: 1.25rem; }
`,
      'format.js': `// Formatting helpers. Pure: no DOM, no state, no imports.

export function currency(amount) {
  return \`$\${amount.toFixed(2)}\`;
}

export function pluralise(count, singular, plural) {
  return count === 1 ? singular : plural;
}
`,
      'store.js': `// The cart's state, behind a small API so nothing else mutates the array.

const lines = [
  { label: 'Department licence', price: 29 },
];

export function all() {
  return [...lines];
}

export function add(line) {
  lines.push(line);
  return all();
}

export function total() {
  return lines.reduce((sum, line) => sum + line.price, 0);
}
`,
      'app.js': `import { currency, pluralise } from './format.js';
import { all, add, total } from './store.js';

const list = document.querySelector('#lines');
const totalOutput = document.querySelector('#total');
const button = document.querySelector('#add');

function render() {
  list.textContent = '';

  all().forEach((line) => {
    const item = document.createElement('li');
    item.textContent = \`\${line.label} — \${currency(line.price)}\`;
    list.appendChild(item);
  });

  const count = all().length;
  totalOutput.textContent = \`\${currency(total())} (\${count} \${pluralise(count, 'item', 'items')})\`;
}

button.addEventListener('click', () => {
  add({ label: 'Extra seat', price: 9 });
  render();
});

render();
`,
    },
    starter: {
      'index.html': page('Modules', `  <main>
    <h1>Cart</h1>
    <ul id="lines"></ul>
    <p>Total: <strong id="total">—</strong></p>
    <button id="add" type="button">Add a licence</button>
  </main>`).replace('<script src="app.js" defer>', '<script src="app.js" type="module" defer>'),
      'styles.css': '/* Style the cart here */\n',
      'app.js': '// Import from ./format.js and ./store.js, then render\n',
    },
    tests: [
      t('Sample: a total readout exists', 'html.element-exists', { selector: '#total', min: 1 }, 1, { sample: true }),
      t('Module syntax is used', 'js.modules', { comparison: 'at-least', count: 4 }, 5),
      t('The entry script is a module', 'html.attribute', { selector: 'script[src]', attribute: 'type', mode: 'equals', value: 'module' }, 4),
      t('Template literals build the rows', 'js.template-literals', { comparison: 'at-least', count: 2 }, 2),
      t('Spread avoids handing out the array', 'js.spread', { comparison: 'at-least', count: 1 }, 3),
      t('Array methods do the arithmetic', 'js.array-method', { methods: ['reduce', 'forEach'], mode: 'all' }, 3),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 2),
      t('Comparisons are strict', 'js.strict-equality', { comparison: 'at-least', count: 1 }, 2),
      t('The code parses', 'js.no-syntax-errors', {}, 1),
    ],
  },
];

const EXTRA_EXERCISES = [
  {
    slug: 'logical-properties-rtl',
    title: 'A layout that flips for right-to-left',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['css', 'i18n', 'rtl'],
    summary: 'Write the same stylesheet for English and Persian using logical properties.',
    description: `Style a notice card that works in both directions.

Requirements:

- use \`margin-inline\`, \`padding-inline\`, \`inset-inline-start\` and
  \`border-inline-start\` — not \`left\`/\`right\` equivalents
- \`text-align: start\`, never \`left\`
- the document declares \`lang\` and \`dir\`

\`margin-left\` is a physical direction. \`margin-inline-start\` is "the side text
begins on", which is the left in English and the right in Persian — one rule, two
languages, no \`[dir="rtl"]\` overrides.`,
    files: {
      'index.html': page('Notice', `  <main>
    <h1>Notices</h1>

    <div class="notice">
      <p class="notice__title">Deadline moved</p>
      <p>The assignment is now due on Friday.</p>
    </div>

    <div class="notice notice--warning">
      <p class="notice__title">Judge maintenance</p>
      <p>Worker restarts are scheduled for tonight.</p>
    </div>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 36rem;
  margin-inline: auto;
  padding-block: 2rem;
  padding-inline: 1rem;
  text-align: start;
}

.notice {
  position: relative;
  margin-block-end: 1rem;
  padding-inline: 1rem;
  padding-block: 0.75rem;
  border-inline-start: 4px solid #4f46e5;
  border-radius: 0.5rem;
  background: #f5f5fb;
  text-align: start;
}

.notice__title {
  margin-block: 0 0.25rem;
  font-weight: 700;
}

.notice--warning {
  border-inline-start-color: #d97706;
  background: #fdf6ec;
}
`,
    },
    starter: {
      'index.html': blank('Notice', 'Build two notice cards here'),
      'styles.css': '/* Use logical properties only */\n',
    },
    tests: [
      t('Sample: a notice exists', 'html.element-exists', { selector: '.notice', min: 1 }, 1, { sample: true }),
      t('Inline padding is logical', 'css.declaration', { selector: '.notice', property: 'padding-inline', mode: 'exists' }, 3),
      t('The accent border is logical', 'css.declaration', { selector: '.notice', property: 'border-inline-start', mode: 'exists' }, 3),
      t('Alignment is logical', 'css.declaration', { selector: '.notice', property: 'text-align', mode: 'equals', value: 'start' }, 3),
      t('No physical margin-left or margin-right', 'css.pattern', { pattern: 'margin-(left|right)\\s*:', flags: 'i', expect: 'absent' }, 4),
      t('No physical padding-left or padding-right', 'css.pattern', { pattern: 'padding-(left|right)\\s*:', flags: 'i', expect: 'absent' }, 4),
      t('The document declares its language', 'a11y.document-language', { expected: '', requireDir: false }, 3),
      t('A variant is defined', 'css.selector-exists', { selector: '.notice--warning' }, 2),
    ],
  },

  {
    slug: 'regex-input-validation',
    title: 'Validating input with regular expressions',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['javascript', 'regex', 'forms'],
    summary: 'Check a student number, a phone number and a postcode without a library.',
    description: `Write three validators in \`app.js\`:

- \`isStudentId(value)\` — exactly 8 digits
- \`isPhone(value)\` — \`09\` followed by 9 digits
- \`isPostcode(value)\` — 10 digits, optionally split by a single dash

Anchor every pattern with \`^\` and \`$\`. An unanchored \`/\\d{8}/\` matches
\`"nonsense12345678nonsense"\`, which is how validators end up accepting anything
with the right substring in it.

Render the verdict for \`'40012001'\` into \`#verdict\`.`,
    files: {
      'index.html': page('Validation', `  <main>
    <h1>Validation</h1>
    <p>40012001 is <strong id="verdict"></strong></p>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  padding: 2rem;
}
`,
      'app.js': `// Exactly eight digits, start to finish.
const STUDENT_ID = /^\\d{8}$/;

// An Iranian mobile number: 09 then nine more digits.
const PHONE = /^09\\d{9}$/;

// Ten digits, optionally split once by a dash.
const POSTCODE = /^\\d{5}-?\\d{5}$/;

function isStudentId(value) {
  return STUDENT_ID.test(String(value).trim());
}

function isPhone(value) {
  return PHONE.test(String(value).trim());
}

function isPostcode(value) {
  return POSTCODE.test(String(value).trim());
}

document.querySelector('#verdict').textContent = isStudentId('40012001') ? 'valid' : 'invalid';
`,
    },
    starter: {
      'index.html': page('Validation', `  <main>
    <h1>Validation</h1>
    <p>40012001 is <strong id="verdict"></strong></p>
  </main>`),
      'styles.css': '/* Style the page here */\n',
      'app.js': '// Write the three validators here\n',
    },
    tests: [
      t('Sample: a verdict element exists', 'html.element-exists', { selector: '#verdict', min: 1 }, 1, { sample: true }),
      t('Regular expressions are used', 'js.regex-usage', { comparison: 'at-least', count: 3 }, 4),
      t('Three validators are declared', 'js.function-count', { comparison: 'at-least', count: 3 }, 3),
      t('Patterns are anchored at the start', 'js.pattern', { pattern: '/\\^', flags: 'g', scope: 'source', expect: 'present', minCount: 3 }, 4),
      t('Patterns are anchored at the end', 'js.pattern', { pattern: '\\$/', flags: 'g', scope: 'source', expect: 'present', minCount: 3 }, 4),
      t('The module is commented', 'js.comment-ratio', { comparison: 'at-least', count: 8 }, 2),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 2),
      t('A valid student number is accepted', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 120 }],
        assertSelector: '#verdict', assertType: 'text', assertMode: 'equals', assertValue: 'valid', timeoutMs: 2500,
      }, 4),
    ],
  },

  {
    slug: 'accessible-media-player',
    title: 'Video with captions and controls',
    difficulty: DIFFICULTY.MEDIUM,
    tags: ['html', 'a11y', 'media'],
    summary: 'Embed a video that is usable without sound, without sight and without a mouse.',
    description: `Embed a lecture recording:

- a \`<video>\` with \`controls\`, \`preload="metadata"\` and a \`poster\`
- a \`<track kind="captions" srclang="en" label="English" default>\`
- a \`<source>\` element rather than a bare \`src\`
- a transcript in a \`<details>\` below it

Captions are not only for deaf viewers. They are how the lecture is usable on a
train, in a shared office, and by anybody searching the page for a phrase.`,
    files: {
      'index.html': page('Lecture', `  <main>
    <h1>Lecture 4 — the cascade</h1>

    <video controls preload="metadata" poster="poster.jpg" width="640" height="360">
      <source src="lecture-4.mp4" type="video/mp4">
      <track kind="captions" src="lecture-4.en.vtt" srclang="en" label="English" default>
      <p>Your browser cannot play this video. <a href="lecture-4.mp4">Download it instead.</a></p>
    </video>

    <details>
      <summary>Transcript</summary>
      <p>The cascade decides which declaration wins when two rules set the same
        property on the same element. Origin comes first, then specificity, then
        source order.</p>
    </details>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 44rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}

video {
  width: 100%;
  height: auto;
  border-radius: 0.5rem;
  background: #000;
}

details {
  margin-block-start: 1rem;
}
`,
    },
    starter: {
      'index.html': blank('Lecture', 'Embed the video here'),
      'styles.css': '/* Style the player here */\n',
    },
    tests: [
      t('Sample: a video element exists', 'html.element-exists', { selector: 'video', min: 1 }, 1, { sample: true }),
      t('The player exposes controls', 'html.attribute', { selector: 'video', attribute: 'controls', mode: 'exists' }, 3),
      t('Captions are provided', 'html.element-exists', { selector: 'video track[kind="captions"]', min: 1 }, 5),
      t('The caption track is on by default', 'html.attribute', { selector: 'track[kind="captions"]', attribute: 'default', mode: 'exists' }, 3),
      t('The source is declared with a type', 'html.attribute', { selector: 'video source', attribute: 'type', mode: 'contains', value: 'video/' }, 3),
      t('Only metadata is preloaded', 'html.attribute', { selector: 'video', attribute: 'preload', mode: 'equals', value: 'metadata' }, 2),
      t('A poster reserves the frame', 'html.attribute', { selector: 'video', attribute: 'poster', mode: 'exists' }, 2),
      t('A transcript is offered', 'html.element-exists', { selector: 'details summary', min: 1 }, 3),
      t('The document is well formed', 'html.document-structure', { requires: VALID_DOCUMENT }, 1),
    ],
  },

  {
    slug: 'debugging-a-broken-page',
    title: 'Debugging a page that half works',
    difficulty: DIFFICULTY.HARD,
    tags: ['javascript', 'debugging', 'craft'],
    summary: 'Find and fix four planted bugs: a typo, an off-by-one, a stale reference and a leak.',
    description: `The starter runs without crashing and is wrong in four ways:

1. a selector that does not match anything
2. an off-by-one in the loop bound
3. a reference captured before the element exists
4. an interval that is never cleared

Fix all four. When the page is correct, \`#total\` reads \`15\`, \`#rows\` has five
rows, and \`#status\` reads \`done\`.

The interval is the interesting one. Nothing visibly breaks — it just keeps
running, holding its closure alive, forever. Leaks do not announce themselves.`,
    files: {
      'index.html': page('Debugging', `  <main>
    <h1>Debugging</h1>
    <p>Total: <strong id="total">0</strong></p>
    <p>Status: <span id="status">idle</span></p>
    <ul id="rows"></ul>
  </main>`),
      'styles.css': `body {
  font-family: system-ui, sans-serif;
  max-width: 32rem;
  margin-inline: auto;
  padding: 2rem 1rem;
}
`,
      'app.js': `const values = [1, 2, 3, 4, 5];

const totalOutput = document.querySelector('#total');
const status = document.querySelector('#status');
const rows = document.querySelector('#rows');

let total = 0;

for (let index = 0; index < values.length; index += 1) {
  total += values[index];

  const row = document.createElement('li');
  row.textContent = String(values[index]);
  rows.appendChild(row);
}

totalOutput.textContent = String(total);

const ticker = setInterval(() => {
  status.textContent = 'done';
  clearInterval(ticker);
}, 30);
`,
    },
    starter: {
      'index.html': page('Debugging', `  <main>
    <h1>Debugging</h1>
    <p>Total: <strong id="total">0</strong></p>
    <p>Status: <span id="status">idle</span></p>
    <ul id="rows"></ul>
  </main>`),
      'styles.css': '/* Nothing to change here */\n',
      'app.js': `const values = [1, 2, 3, 4, 5];

const totalOutput = document.querySelector('#totals');
const status = document.querySelector('#status');
const rows = document.querySelector('#row-list');

let total = 0;

for (let index = 0; index <= values.length; index += 1) {
  total += values[index];

  const row = document.createElement('li');
  row.textContent = String(values[index]);
  rows.appendChild(row);
}

totalOutput.textContent = String(total);

setInterval(() => {
  status.textContent = 'done';
}, 30);
`,
    },
    tests: [
      t('Sample: a total readout exists', 'html.element-exists', { selector: '#total', min: 1 }, 1, { sample: true }),
      t('The interval is cleared', 'js.pattern', { pattern: 'clearInterval\\s*\\(', flags: 'g', scope: 'code', expect: 'present', minCount: 1 }, 5),
      t('Timers are used deliberately', 'js.timer-usage', { comparison: 'at-least', count: 1 }, 2),
      t('The loop bound is strict', 'js.pattern', { pattern: '<=\\s*values\\.length', flags: 'g', scope: 'code', expect: 'absent' }, 4),
      t('The code parses', 'js.no-syntax-errors', {}, 2),
      t('Bindings are const or let', 'js.no-var', { comparison: 'at-most', count: 0 }, 2),
      t('The total is right', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 200 }],
        assertSelector: '#total', assertType: 'text', assertMode: 'equals', assertValue: '15', timeoutMs: 3000,
      }, 5),
      t('Five rows render', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 200 }],
        assertSelector: '#rows li', assertType: 'count', assertMode: 'equals', assertValue: '5', timeoutMs: 3000,
      }, 5, { hidden: true }),
      t('The status settles', 'runtime.behavior', {
        steps: [{ action: 'wait', value: 300 }],
        assertSelector: '#status', assertType: 'text', assertMode: 'equals', assertValue: 'done', timeoutMs: 3000,
      }, 4, { hidden: true }),
      t('No errors are thrown', 'runtime.no-errors', { timeoutMs: 1500 }, 4, { hidden: true }),
    ],
  },
];

const EXERCISES = [
  ...HTML_EXERCISES,
  ...CSS_EXERCISES,
  ...JS_EXERCISES,
  ...CRAFT_EXERCISES,
  ...PROJECT_EXERCISES,
  ...EXTRA_EXERCISES,
];

function sourcesFromFiles(files) {
  const paths = Object.keys(files);

  const css = paths
    .filter((path) => path.endsWith('.css'))
    .sort((a, b) => (a === 'styles.css' ? -1 : 0) - (b === 'styles.css' ? -1 : 0) || a.localeCompare(b));

  const js = paths
    .filter((path) => path.endsWith('.js'))
    .sort((a, b) => (a === 'app.js' ? 1 : 0) - (b === 'app.js' ? 1 : 0) || a.localeCompare(b));

  const join = (list) => (list.length === 1
    ? files[list[0]]
    : list.map((path) => `/* ${path} */\n${files[path]}`).join('\n\n').trim());

  return {
    html: files['index.html'] || '',
    css: join(css),
    javascript: join(js),
  };
}

const toTree = (files) => Object.entries(files).map(([path, content]) => ({ path, content }));

module.exports = {
  EXERCISES,
  sourcesFromFiles,
  toTree,
};
