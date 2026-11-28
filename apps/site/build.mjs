// Builds the static marketing site, one real page per language (what Google indexes), into the folder given:
//   node --experimental-strip-types apps/site/build.mjs <out dir>
// Pages: / (fr), /en/, /ar/, /privacy, /terms, /en/privacy, /en/terms; plus sitemap.xml and robots.txt.
// The domain comes from SITE_URL (default https://cahio.com): canonical links, hreflang, sitemap and share cards use it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LANGS, LOCALE, META, PATH, T } from './i18n.mjs';
import { CONTACT_EMAIL, COMPANY, legalDoc } from '../mobile/src/lib/legal.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2];
if (!OUT) throw new Error('usage: build.mjs <out dir>');
const SITE = (process.env.SITE_URL || 'https://cahio.com').replace(/\/$/, '');
const TODAY = new Date().toISOString().slice(0, 10);
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.tarikars.kidscompanion';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s) => esc(s).replace(/"/g, '&quot;');
const write = (rel, text) => {
  const file = join(OUT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const template = readFileSync(join(HERE, 'index.html'), 'utf8');

/** The French text of every data-i18n element, read from the template (the source of the French version). */
const ELEMENT = /(<([a-z0-9]+)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g;
const FR = {};
for (const m of template.matchAll(ELEMENT)) FR[m[3]] ??= m[4];
const text = (lang, key) => (lang === 'fr' ? FR[key] : esc(T[lang]?.[key] ?? FR[key]));
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();

function alternates(paths) {
  return [
    ...LANGS.filter((l) => paths[l]).map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${paths[l]}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}${paths.fr}">`,
  ].join('\n');
}

function seoHead(lang, path, paths, title, description, jsonLd) {
  return [
    `<meta name="description" content="${attr(description)}">`,
    `<link rel="canonical" href="${SITE}${path}">`,
    alternates(paths),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Cahio">`,
    `<meta property="og:locale" content="${LOCALE[lang]}">`,
    `<meta property="og:url" content="${SITE}${path}">`,
    `<meta property="og:title" content="${attr(title)}">`,
    `<meta property="og:description" content="${attr(description)}">`,
    `<meta property="og:image" content="${SITE}/og.png">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${attr(title)}">`,
    `<meta name="twitter:description" content="${attr(description)}">`,
    `<meta name="twitter:image" content="${SITE}/og.png">`,
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function jsonLd(lang) {
  const t = (k) => plain(text(lang, k));
  const faq = [1, 2, 3, 4, 5].map((i) => ({
    '@type': 'Question',
    name: t(`faq.${i}.q`),
    acceptedAnswer: { '@type': 'Answer', text: t(`faq.${i}.a`) },
  }));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${SITE}/#org`, name: COMPANY, url: SITE, logo: `${SITE}/icon.png`, email: CONTACT_EMAIL },
      { '@type': 'WebSite', '@id': `${SITE}/#site`, name: 'Cahio', url: SITE, inLanguage: LANGS, publisher: { '@id': `${SITE}/#org` } },
      {
        '@type': 'SoftwareApplication',
        name: 'Cahio',
        url: `${SITE}${PATH[lang]}`,
        description: META[lang].description,
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Android, Android TV, Web',
        inLanguage: lang,
        image: `${SITE}/og.png`,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        installUrl: PLAY_URL,
        publisher: { '@id': `${SITE}/#org` },
      },
      { '@type': 'FAQPage', inLanguage: lang, mainEntity: faq },
    ],
  };
}

/** The home page in one language: texts replaced, links to the right language, SEO head. */
function home(lang) {
  let html = template.replace(ELEMENT, (_all, open, _tag, key, _inner, close) => `${open}${text(lang, key)}${close}`);
  html = html.replace('<html lang="fr" dir="ltr">', `<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">`);
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(META[lang].title)}</title>`);
  html = html.replace('<!--SEO-->', seoHead(lang, PATH[lang], PATH, META[lang].title, META[lang].description, jsonLd(lang)));
  html = html.replace(`data-lang="${lang}"`, `data-lang="${lang}" aria-current="page"`);
  html = html.replace('<a class="brand" href="/"', `<a class="brand" href="${PATH[lang]}"`);
  // Google Play: the official « Get it on Google Play » badge when its image is in apps/site/badges/ (one per language,
  // from Google's badge page, used unchanged as Google asks); otherwise the plain button stays.
  const badge = ['png', 'svg'].map((ext) => `badges/google-play-${lang}.${ext}`).find((f) => existsSync(join(HERE, f)));
  if (badge) {
    html = html.replace(
      /<!--PLAY-BADGE-->[\s\S]*?<!--\/PLAY-BADGE-->/,
      `<a class="play-badge" href="${PLAY_URL}" rel="noopener"><img src="/${badge}" alt="${attr(plain(text(lang, 'dl.play.btn')))}" height="80"></a>`,
    );
  }
  const legalBase = lang === 'en' ? '/en' : ''; // the Arabic site links to the French texts (no Arabic version yet)
  html = html
    .replace('href="/privacy"', `href="${legalBase}/privacy"`)
    .replace('href="/terms"', `href="${legalBase}/terms"`)
    .replace('href="/delete-account"', `href="${legalBase}/delete-account"`);
  return html;
}

/** Privacy policy or terms as a plain static page (same texts as in the app: apps/mobile/src/lib/legal.ts). */
function legalPage(kind, lang) {
  const doc = legalDoc(kind, lang);
  const base = lang === 'en' ? '/en' : '';
  const path = `${base}/${kind}`;
  const paths = { fr: `/${kind}`, en: `/en/${kind}` };
  const body = [
    `<a class="back" href="${PATH[lang]}">${esc(META[lang].back)}</a>`,
    `<h1>${esc(doc.title)}</h1>`,
    `<p class="soft small">${esc(doc.updated)}</p>`,
    `<p>${esc(doc.intro)}</p>`,
    ...doc.sections.map((s) => `<h2>${esc(s.h)}</h2>\n${s.p.map((p) => `<p>${esc(p)}</p>`).join('\n')}`),
  ].join('\n');
  return `<!doctype html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.title)} — Cahio</title>
<meta name="theme-color" content="#FFD23F">
${seoHead(lang, path, paths, `${doc.title} — Cahio`, `${doc.title} — Cahio (${COMPANY})`, null)}
<link rel="icon" href="/favicon.png">
<link rel="apple-touch-icon" href="/icon.png">
<link rel="stylesheet" href="/styles.css">
</head>
<body class="desk">
<main class="wrap"><article class="card lined legal">
${body}
</article></main>
</body>
</html>
`;
}

/** /delete-account: how a parent deletes the account and all data from the web (Google Play asks for this page). */
const DELETE = {
  fr: {
    title: 'Supprimer votre compte Cahio',
    intro: 'Vous pouvez supprimer votre compte Cahio et toutes les données de votre famille à tout moment, sans installer l’application.',
    steps: [
      'Ouvrez la page de suppression ci-dessous.',
      'Connectez-vous avec le compte parent (e-mail et mot de passe).',
      'Confirmez : le compte est supprimé tout de suite.',
    ],
    what: 'Ce qui est supprimé : le compte parent, les enfants, les photos des devoirs, ce que l’enfant a dit ou écrit, les messages de Silia, les bilans et les appareils reliés. Rien n’est gardé.',
    alt: 'Dans l’application : Réglages → Supprimer mon compte. Sans accès au compte, écrivez-nous à',
    button: 'Supprimer mon compte',
  },
  en: {
    title: 'Delete your Cahio account',
    intro: 'You can delete your Cahio account and all your family’s data at any time, without installing the app.',
    steps: ['Open the deletion page below.', 'Sign in with the parent account (email and password).', 'Confirm: the account is deleted right away.'],
    what: 'What is deleted: the parent account, the children, homework photos, what the child said or typed, Silia’s messages, summaries and linked devices. Nothing is kept.',
    alt: 'In the app: Settings → Delete my account. If you cannot access the account, write to us at',
    button: 'Delete my account',
  },
};
function deletePage(lang) {
  const d = DELETE[lang];
  const path = lang === 'en' ? '/en/delete-account' : '/delete-account';
  const body = [
    `<a class="back" href="${PATH[lang]}">${esc(META[lang].back)}</a>`,
    `<h1>${esc(d.title)}</h1>`,
    `<p>${esc(d.intro)}</p>`,
    `<ol>${d.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`,
    `<p><a class="chunky cy" href="/app/delete-account">${esc(d.button)}</a></p>`,
    `<p>${esc(d.what)}</p>`,
    `<p class="soft">${esc(d.alt)} <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>`,
  ].join('\n');
  return `<!doctype html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.title)}</title>
<meta name="theme-color" content="#FFD23F">
${seoHead(lang, path, { fr: '/delete-account', en: '/en/delete-account' }, d.title, d.intro, null)}
<link rel="icon" href="/favicon.png">
<link rel="stylesheet" href="/styles.css">
</head>
<body class="desk">
<main class="wrap"><article class="card lined legal">
${body}
</article></main>
</body>
</html>
`;
}

// pages
for (const lang of LANGS) write(`${PATH[lang].slice(1)}index.html`, home(lang));
for (const kind of ['privacy', 'terms']) {
  write(`${kind}/index.html`, legalPage(kind, 'fr'));
  write(`en/${kind}/index.html`, legalPage(kind, 'en'));
}
write('delete-account/index.html', deletePage('fr'));
write('en/delete-account/index.html', deletePage('en'));

// static files
for (const f of ['styles.css', 'main.js', 'silia.svg', 'icon.png', 'favicon.png', 'og.png', '_redirects', 'vercel.json']) {
  if (existsSync(join(HERE, f))) copyFileSync(join(HERE, f), join(OUT, f));
}

for (const lang of LANGS) {
  for (const ext of ['png', 'svg']) {
    const f = `badges/google-play-${lang}.${ext}`;
    if (existsSync(join(HERE, f))) {
      mkdirSync(join(OUT, 'badges'), { recursive: true });
      copyFileSync(join(HERE, f), join(OUT, f));
    }
  }
}

// sitemap (with the language versions of each page) and robots
const groups = [PATH, { fr: '/privacy', en: '/en/privacy' }, { fr: '/terms', en: '/en/terms' }, { fr: '/delete-account', en: '/en/delete-account' }];
const urls = groups.flatMap((g) =>
  Object.values(g).map(
    (p) => `  <url>
    <loc>${SITE}${p}</loc>
    <lastmod>${TODAY}</lastmod>
${Object.entries(g)
  .map(([l, q]) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${SITE}${q}"/>`)
  .join('\n')}
  </url>`,
  ),
);
write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`,
);
write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /app/\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`Site built in ${OUT} for ${SITE}`);
