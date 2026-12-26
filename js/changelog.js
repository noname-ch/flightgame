// The changelog page of the start screen (js/ui.js startChangelog): what is new, the newest first.
// A new entry goes at the top of ENTRIES: { date, title, text: [paragraphs], sign (optional) }.
(function () {
  'use strict';
  window.FG = window.FG || {};

  const ENTRIES = [
    {
      date: '26 December 2026',
      title: 'Hello!',
      text: [
        'Welcome to Flightgame, and thank you for playing.',
        'This is a beta version: the game is still being built, so some things may be unfinished or not work as they should.',
        'From now on you will find everything that is new right here.',
        'Have a good flight!',
      ],
      sign: 'Eric and Lian',
    },
  ];

  const html = () => ENTRIES.map((e) => `<article class="cl-entry">
      <div class="muted">${e.date}</div>
      <h2>${e.title}</h2>
      ${e.text.map((p) => `<p>${p}</p>`).join('')}
      ${e.sign ? `<p class="cl-sign">${e.sign}</p>` : ''}
    </article>`).join('');

  FG.changelog = { html };
})();
