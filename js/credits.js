// The credits page of the start screen (js/ui.js startCredits): who made Flightgame and the 3D models in it.
// The same names and licences as models/README.md and fly/cockpits/README.md: a new model goes into both.
// FlightGear's authors are those each aircraft's own files name (the sources of Flightradar24's models as its
// README lists them).
(function () {
  'use strict';
  window.FG = window.FG || {};

  const DEVS = ['Eric', 'Lian'];

  // [title, licence, licence's address, where from (text), its address, [[who, what]]]
  const GROUPS = [
    ['Airliners from FlightGear, by way of Flightradar24', 'GPLv2', 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
      'Flightradar24/fr24-3d-models', 'https://github.com/Flightradar24/fr24-3d-models', [
        ['Ampere K Hardraade', 'Airbus A318, A319, A320, A330'],
        ['Narendran Muraleedharan', 'Airbus A330, ATR 42, Embraer E-Jets'],
        ['Fabio Nicotra (Artix)', 'Airbus A330-200'],
        ['Liam Gathercole, Andino', 'Airbus A340-600'],
        ['Innis Cunningham, David Culp, Syd Adams, Michael Soitanen', 'Boeing 737'],
        ['Gijs de Rooy, Jonathan Redpath, Ivan Ngeow, Markus Bulik and others', 'Boeing 747-400'],
        ['John Williams, Grupo FGBr', 'Boeing 747-8'],
        ['John Williams, Juuso Tapaninen, Liam Gathercole, Skyop, Isais Prestes', 'Boeing 757'],
        ['Liam Gathercole, Isaias V. Prestes, Juuso Tapaninen, John Williams, Gabriel Hernandez', 'Boeing 767'],
        ['Justin Smithies, Syd Adams, Thorsten Brehm, Arminair, Hyde Yamakawa, Juigi Zollo, Jean-Yves Lebleu, Isaak Dieleman, Joshua Davidson, Sidi Liang, Yongfan Li', 'Boeing 777'],
        ['Joshua W, Jonathan Redpath', 'Boeing 787'],
        ['ACJZA, Joshua Davidson, Jonathan Redpath, D-ECHO, Pakistan-1, Gabriel Hernandez', 'Airbus A220 (CSeries)'],
        ['Ryan Miller', 'Bombardier CRJ'],
        ['Alex Park, Anders Gidenstam, Florian K, D-ECHO', 'Dash 8 Q400'],
        ['Malik Daniels, Jon, Eric, Victhor', 'ATR 42'],
        ['Emmanuel Baranger, StuartC, Peter Brendt, Israel Hernandez', 'BAe 146'],
      ]],
    ['More aircraft from FlightGear', 'GPLv2', 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
      'FGMEMBERS', 'https://github.com/FGMEMBERS', [
        ['Syd Adams, Christian Thiriot, Jonathan Schellhase', 'DHC-6 Twin Otter'],
        ['Emmanuel Baranger', 'Dornier 228'],
        ['Emmanuel Baranger, PAF Team', 'Douglas DC-3'],
        ['Detlef Faber', 'Junkers Ju 52'],
        ['Syd Adams', 'Beechcraft 1900D'],
        ['The FlightGear Concorde’s authors', 'Concorde'],
      ]],
    ['From Sketchfab', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/',
      'sketchfab.com, adapted for the game', 'https://sketchfab.com', [
        ['manilov.ap', 'DC-10, F-15, A350'],
        ['Dave Love (Tyler_Dave)', 'Airbus A321'],
        ['aidos.rakhimzhanov947', 'Airbus A320neo'],
        ['CarlosCG31', 'Airbus A340-300'],
        ['arya.g.winarto', 'Airbus A350-900'],
        ['Brout (davidbroutian)', 'Airbus A380'],
        ['davidolaleye1', 'A350 flight deck: seats, consoles and small parts'],
      ]],
    ['From Thingiverse', 'CC BY-SA', 'https://creativecommons.org/licenses/',
      'thingiverse.com, adapted for the game', 'https://www.thingiverse.com', [
        ['pershing1945', 'Saab 340'],
        ['Qwerty1998', 'Saab 2000'],
      ]],
    ['The A320 flight deck', 'GPLv2', 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
      'legoboyvdlp/A320-family', 'https://github.com/legoboyvdlp/A320-family', [
        ['Josh Davidson, Jonathan Redpath, merspieler, Matthew Maring, Thorsten Herrmann, Semir Gebran and others', 'Cockpit of the A320, A330 and A340'],
      ]],
  ];

  const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;

  function html() {
    return `<div class="st-label">Developers</div>
      <ul class="cr-devs">${DEVS.map((n) => `<li>${n}</li>`).join('')}</ul>
      <h2>3D models</h2>
      <p class="muted">Thank you to everyone who made them and shared them.</p>
      ${GROUPS.map(([title, lic, licUrl, from, fromUrl, people]) => `<div class="st-label">${title}</div>
        <p class="muted cr-from">${link(fromUrl, from)} · ${link(licUrl, lic)}</p>
        <ul class="cr-list">${people.map(([who, what]) => `<li><b>${who}</b><span>${what}</span></li>`).join('')}</ul>`).join('')}`;
  }

  FG.credits = { html };
})();
