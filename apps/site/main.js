// Cahio site: the year in the footer. (Languages are separate pages: /, /en/, /ar/, written by build.mjs.)
const year = document.getElementById('year');
if (year) year.textContent = String(new Date().getFullYear());
