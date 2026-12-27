/* soiree — collaborative event budget and task planner.
 *
 * Vanilla JS, no framework, no build-time transpile. The server injects
 * runtime configuration as a JSON data block in the document; nothing here is
 * specific to any one event.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'soiree.v1';

  /* ------------------------------------------------------------------
   * THEME
   * ------------------------------------------------------------------
   * Both palettes are in the stylesheet already and :root[data-theme] is the
   * hook that picks one. Until now nothing set it.
   *
   * A preference of the device, not a fact about the event, so it is the one
   * thing here that deliberately does not travel: not in `state`, not in the
   * export, not over the API. One person reading in the dark must not darken
   * the ledger for everybody else. Hence a key of its own — and only once
   * somebody has chosen: "follow the system" is the default and is stored by
   * storing nothing, so a planner nobody has themed keeps exactly the one key
   * it documents.
   *
   * Applied as the first thing this file does, so the page is painted once
   * rather than repainted. A frame of the OS theme still gets through before
   * this script runs; closing that needs an inline <script> in the head, which
   * the CSP forbids on purpose.
   * ------------------------------------------------------------------ */
  var THEME_KEY = 'soiree.theme';
  var THEMES = ['system', 'light', 'dark'];

  function readTheme() {
    try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (e) { return 'system'; }
  }
  function paintTheme(mode) {
    if (mode === 'light' || mode === 'dark') document.documentElement.setAttribute('data-theme', mode);
    else document.documentElement.removeAttribute('data-theme');
  }
  paintTheme(readTheme());

  /* ------------------------------------------------------------------
   * DESIGN SWITCH (Modern default, Classic opt-in)
   * ------------------------------------------------------------------
   * Mirrors THEME above: a device-local visual preference, never written into
   * the shared plan. "modern" is the default and is stored by storing nothing
   * (removing the key), so localStorage keeps only its documented keys unless
   * the reader explicitly switches back to "classic".
   * ------------------------------------------------------------------ */
  var DESIGN_KEY = 'soiree.design';
  var DESIGNS = ['modern', 'classic'];

  function readDesign() {
    try { return localStorage.getItem(DESIGN_KEY) === 'classic' ? 'classic' : 'modern'; } catch (e) { return 'modern'; }
  }
  function paintDesign(mode) {
    var m = mode === 'classic' ? 'classic' : 'modern';
    document.documentElement.setAttribute('data-design', m);
  }
  paintDesign(readDesign());

  /* ------------------------------------------------------------------
   * CONFIGURATION
   * ------------------------------------------------------------------
   * Injected by the server from SOIREE_* environment variables. Read from a
   * <script type="application/json"> data block, which a strict script-src
   * CSP permits because it is never executed. Inlining it costs no extra
   * round trip, which matters when the origin is far away.
   * ------------------------------------------------------------------ */
  var CONFIG = (function () {
    var fallback = {
      eventName: 'A Celebration',
      tagline: '',
      eventDate: '',
      currency: 'EUR',
      locale: 'en-US',
      secondaryCurrency: '',
      secondaryLocale: 'en-US',
      ceiling: 0,
      demoData: false,
      // Read if the server ever sends it. Nothing in the Go config emits this
      // key today, so the interface language falls back to the locale below —
      // which already carries the language tag an operator has configured.
      language: ''
    };
    try {
      var el = document.getElementById('soiree-config');
      if (!el) return fallback;
      var parsed = JSON.parse(el.textContent);
      for (var k in fallback) {
        if (!(k in parsed) || parsed[k] === null) parsed[k] = fallback[k];
      }
      return parsed;
    } catch (e) {
      return fallback;
    }
  })();

  /* The event is on a calendar day, in a place. Both are in the configured
   * string as it was written - "2030-06-12T00:00:00+09:00" is the 12th, at
   * nine hours ahead of UTC - and neither survives `new Date()`, which keeps
   * the instant and forgets the rest. Read as an instant, that evening is
   * 15:00 UTC on the 11th, and a page that formats the instant announces the
   * 11th to everybody, wherever they are.
   *
   * So the day is taken from the text, and "today" is reckoned at the event's
   * own offset rather than the viewer's: the date and the days to go are then
   * the same on every screen, and the count turns over when the day turns
   * over where the event is.
   */
  function eventDay(text) {
    var raw = String(text || '').trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/.exec(raw);
    if (!m) return null;
    var day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (isNaN(day)) return null;
    var offset = 0;
    if (m[4] && m[4] !== 'Z') {
      offset = (Number(m[4].slice(1, 3)) * 60 + Number(m[4].slice(4, 6))) * (m[4].charAt(0) === '-' ? -1 : 1);
    }
    return { day: day, offsetMinutes: offset };
  }
  var EVENT = eventDay(CONFIG.eventDate);
  var EVENT_DATE = EVENT ? new Date(EVENT.day) : null;

  /* ------------------------------------------------------------------
   * WHOSE EVENING THIS IS
   * ------------------------------------------------------------------
   * The shell is served to anybody who has the URL, so a deployment can keep
   * the event's name, tagline and date out of it, by turning
   * SOIREE_PUBLIC_EVENT_DETAILS off, and send them on the session instead:
   * the first answer that knows who is asking, and one the page was waiting
   * for anyway, so nothing costs a round trip. Everywhere else the shell
   * still says, the session carries no event, and none of this moves.
   *
   * What the shell arrived with is kept, because putting it back is what
   * signing out has to do: on such a deployment that is the neutral title
   * again, and on every other it is the event's own name, which a sign-out
   * must not wipe off the masthead.
   *
   * The name and the tagline are read off the page rather than out of the
   * block, because the block is the half the deployment emptied and the
   * masthead is where the neutral name it was rendered with is written down.
   * Taking them from the block would leave a signed-out page blank where a
   * fresh load of the same URL says "soiree". They are the same string
   * everywhere else, which is why nothing moves there.
   * ------------------------------------------------------------------ */
  function shellText(id) {
    var el = document.getElementById(id);
    return el ? el.textContent : '';
  }

  var SHELL_EVENT = {
    title: document.title,
    name: shellText('eventName'),
    tagline: shellText('eventTagline'),
    date: CONFIG.eventDate
  };

  /* What the session last told this page, and null where the page itself
   * said. Kept beside the plan in localStorage, because the plan is painted
   * from that copy before anything is asked: without it every repeat visit
   * would flash a blank masthead with no countdown, and worse, isPast()
   * is false while the date is missing, so a settled planner would be offered
   * as editable for as long as the answer took, or for ever if it never
   * arrived because this browser is offline. */
  var eventDetails = null;

  /* Take the details, or put back what the shell was rendered with. Answers
   * whether anything moved, so a caller can leave the page alone when nothing
   * did, which is every deployment whose shell names its event. */
  function useEventDetails(ev) {
    var name = ev ? String(ev.name || '') : SHELL_EVENT.name;
    var tagline = ev ? String(ev.tagline || '') : SHELL_EVENT.tagline;
    var date = ev ? String(ev.date || '') : SHELL_EVENT.date;
    if (name === CONFIG.eventName && tagline === CONFIG.tagline && date === CONFIG.eventDate) return false;

    eventDetails = ev || null;
    CONFIG.eventName = name;
    CONFIG.tagline = tagline;
    CONFIG.eventDate = date;
    EVENT = eventDay(date);
    EVENT_DATE = EVENT ? new Date(EVENT.day) : null;
    // The tab's own title is the one place the name shows with no element to
    // write through, and the shell's title is what a nameless page is called.
    document.title = name || SHELL_EVENT.title;
    setText('eventName', name);
    setText('eventTagline', tagline);
    // The line above "Sign in", which is how somebody following a link from a
    // mail knows which planner they have arrived at.
    setText('authEvent', name);
    return true;
  }

  /* ------------------------------------------------------------------
   * INTERFACE LANGUAGE
   * ------------------------------------------------------------------
   * One table, one lookup, no dependency. English is the fallback in both
   * directions: an unknown language falls back to it, and so does any single
   * key a translation has not reached yet — so a half-finished language ships
   * a mixed page rather than a page full of raw ids.
   *
   * Resolution order, first hit wins:
   *   1. ?lang= in the URL   — makes a link shareable in one language, and is
   *                            deliberately not persisted: it is a view of the
   *                            page, not a setting on the planner.
   *   2. the flag they chose — the switcher at the top of the page. Somebody's
   *                            own explicit choice, made on this device, so it
   *                            is kept on this device (LANG_KEY) and outranks
   *                            what their browser asks for: plenty of people
   *                            read a language their phone was never set to.
   *   3. the browser         — navigator.languages, in the person's own
   *                            order, first one there is a translation for. A
   *                            deployment has one locale and the people using
   *                            it do not have one language, and the setting
   *                            somebody made on their own device is the best
   *                            evidence there is of which one they read. It is
   *                            also theirs to change. Nothing about language
   *                            is stored against an account, for that reason:
   *                            an admin's guess made once, when inviting
   *                            somebody, is right for the one mail it was made
   *                            for and wrong to pin an interface to.
   *   4. config.language     — read if the server ever sends it.
   *   5. config.locale       — what an operator already configures, and it
   *                            carries the language tag: nl-NL -> nl.
   *   6. 'en'
   *
   * Currency and date formatting stay on config.locale throughout. Language is
   * what the interface is written in; locale is how numbers are spelled, and
   * an event priced in one country can be read by people in another.
   * ------------------------------------------------------------------ */
  var LANGS = ['en', 'nl', 'id'];

  var STRINGS = {
    en: {
      'nav.sections': 'Planner sections',
      'tab.overview': 'Overview',
      'tab.budget': 'Budget',
      'tab.tasks': 'Tasks',
      'tab.guests': 'Guests',
      'cd.togo': 'days to go',
      'cd.togo1': 'day to go',
      'cd.none': 'no date set',
      'cd.passed': 'the day has passed',
      'cd.closed': 'the ledger is closed',
      'fr.title': 'Nothing in the ledger yet',
      'fr.body': 'This planner holds one event’s money and jobs in one place: what each thing costs, who is covering it, what has been paid and what is still owed. Everything stays in this browser until you export it.',
      'fr.s1': 'Set the ceiling',
      'fr.n1': 'The number the total should not cross.',
      'fr.s2': 'Name who is paying',
      'fr.n2': 'Short callsigns you can tag each cost with.',
      'fr.b2': 'Add a sponsor',
      'fr.s3': 'Enter the first cost',
      'fr.n3': 'One line per quote, with what has been paid so far.',
      'fr.b3': 'Add a budget line',
      'f.committed': 'Committed',
      'f.buffer': 'With buffer',
      'f.paid': 'Paid',
      'f.outstanding': 'Outstanding',
      'f.overpaid': '{a} overpaid',
      'f.overpaidsub': '{a} paid above what those lines committed',
      'f.headroom': 'Headroom',
      'aria.money': 'Money at a glance',
      'aria.totals': 'Budget totals',
      'pr.title': 'Progress',
      'ov.money': 'Money',
      'ov.todo': 'To do',
      'ru.today': 'today',
      'ru.overdue': '{n} overdue',
      'ru.aria': 'What is due, from today to the day',
      'ru.many': '{n} tasks, {a} to {b}',
      'ru.sameday': '{n} tasks, {a}',
      'pr.ceiling': 'Committed against ceiling',
      'pr.paid': 'Paid against committed',
      'pr.tasks': 'Tasks done',
      'pr.tasksub': '{a} of {b} done',
      'pr.noceiling': 'No ceiling set — set one in the Budget tab.',
      'pr.of': '{a} of {b}',
      'pr.ceilsub': '{a} of {b}, leaving {c} after the buffer',
      'pr.quoted': '+{a}% on quoted',
      'pr.ofcommitted': '{a}% of committed',
      'w.title': 'Watch list',
      'w.note': 'things to keep an eye on',
      'w.empty': 'Nothing flagged yet.',
      'w.add': 'Add note',
      'w.ph': 'Something to keep an eye on…',
      'w.del': 'Remove note',
      'un.title': 'Up next',
      'un.empty': 'No open tasks — add some in the Tasks tab.',
      'un.untitled': '(untitled task)',
      'b.ceiling': 'Ceiling',
      'b.inflation': 'Inflation buffer (%)',
      'b.rate': 'Exchange rate',
      'b.rate2': 'Exchange rate ({a} per {b})',
      'sp.title': 'Sponsors',
      'sp.note': 'callsigns used in the “cost by” column',
      'sp.add': 'Add sponsor',
      'sp.code': 'Callsign',
      'sp.who': 'Who this is',
      'sp.del': 'Remove sponsor',
      'sp.confirmdel': 'Lines on this sponsor: {n}. They lose the attribution and the split changes. Remove the sponsor?',
      'sp.untitled': 'Untitled',
      'sp.unassigned': 'Unassigned',
      'sp.shared': '(shared)',
      'sp.none': 'No sponsors yet — add one above.',
      'sp.multi': 'Tick more than one for a shared cost.',
      'c.item': 'Item',
      'c.unit': 'Unit',
      'c.qty': 'Qty',
      'c.by': 'Cost by',
      'c.vendor': 'Vendor',
      'c.lockBy': 'Decide by',
      'c.details': 'Vendor and decide-by date',
      'c.lockhint': 'The date the decision has to be made, not the date the money moves.',
      'c.remarks': 'Remarks',
      'c.remove': 'Remove',
      'c.rowtools': 'Order and remove',
      't.totals': 'Totals',
      'b.empty': 'No budget lines yet. Add the first one below.',
      'b.nomatch': 'No lines match that search.',
      'b.search': 'Search lines',
      'b.shown': '{a} of {b} lines',
      'b.up': 'Move line up',
      'b.down': 'Move line down',
      'b.sortby': 'Sort by {a}',
      'b.sortaz': 'Sorted by {a}, A to Z',
      'b.sortza': 'Sorted by {a}, Z to A',
      'b.sortlow': 'Sorted by {a}, lowest first',
      'b.sorthigh': 'Sorted by {a}, highest first',
      'b.sortoff': 'Plan’s order',
      'b.sortofftip': 'Back to the order the plan is in, the one a line can be moved in',
      'b.add': 'Add budget line',
      'b.reset': 'Reset column & row sizes',
      'b.del': 'Remove budget line',
      'b.confirmdel': 'Files on this line: {n}. They go with it and cannot be recovered. Remove the line?',
      'b.confirmdelunknown': 'The files on this line cannot be counted until this browser has the planner from the server. Any there are go with it, for everyone, and cannot be recovered. Remove the line?',
      'b.gripcol': 'Drag to resize column',
      'b.griprow': 'Drag to resize row',
      'b.badnumber': 'That is not a figure this can read, so the plan still has the last one that was. Digits, with a point or a comma for the decimal.',
      'sp.toggle': 'Track who pays each line',
      'sl.title': 'Who’s covering what',
      'sl.even': 'Split shared lines evenly between their sponsors',
      'k.task': 'Task',
      'k.owner': 'Owner',
      'k.unassigned': 'Unassigned',
      'k.customOwner': '{a} (unlinked)',
      'k.due': 'Due date',
      'k.status': 'Status',
      'k.all': 'All',
      'k.notstarted': 'Not started',
      'k.inprogress': 'In progress',
      'k.done': 'Done',
      'k.late': 'late',
      'k.add': 'Add task',
      'k.empty': 'No tasks yet. Add the first one below.',
      'k.nofilter': 'No tasks with that status.',
      'k.del': 'Remove task',
      'k.confirmdel': 'Files on this task: {n}. They go with it and cannot be recovered. Remove the task?',
      'k.confirmdelunknown': 'The files on this task cannot be counted until this browser has the planner from the server. Any there are go with it, for everyone, and cannot be recovered. Remove the task?',
      'f.open': 'Files on this row: {n}',
      'f.title': 'Files',
      'f.none': 'No files yet.',
      'f.add': 'Add files',
      'f.limit': 'Up to {a} per file.',
      'f.wait': 'This row is still being saved. Try again in a moment.',
      'f.download': 'Download',
      'f.del': 'Remove {a}',
      'f.confirmdel': 'Remove {a}? This cannot be undone.',
      'f.sending': 'Uploading… {n}%',
      'f.checking': 'Checking…',
      'f.retry': 'Try again',
      'f.toolarge': 'Too large. The limit is {a}.',
      'f.empty': 'This file is empty.',
      'f.full': 'There is no room left for this file.',
      'f.readonly': 'You can view files, not add them.',
      'f.network': 'The upload did not get through. Check the connection.',
      'f.failed': 'The upload failed.',
      'f.delfailed': 'Could not remove the file.',
      'aria.filter': 'Filter tasks by status',
      'd.export': 'Export data (JSON)',
      'd.import': 'Import data…',
      'd.exported': 'Exported {a}',
      'd.exportfail': 'Could not export automatically — copy the JSON from the console instead.',
      'd.imported': 'Imported {a}',
      'd.notplanner': 'That file does not look like planner data.',
      'd.unreadable': 'Could not read that file.',
      'd.confirm': 'Replace everything currently in this planner with the imported data?',
      'd.shared': 'This changes the planner for everyone, not only in this browser.',
      'd.confirmcounts': 'Lines removed: {a}. Tasks removed: {b}.',
      'd.confirmfiles': 'Files attached to them: {n}, and those cannot be recovered.',
      'd.confirmcopy': 'A copy of the planner as it stands now is downloaded first.',
      'd.merged': 'Someone else was editing the same line. Both sets of changes have been kept.',
      'd.replaced': 'Someone else changed the same field at the same time. Yours replaced theirs.',
      'd.overtaken': 'Someone else had just changed the line you removed. It is gone.',
      'd.gone': 'Someone else removed the line you were editing. Your changes to it are gone with it.',
      'd.offline': 'Your changes are not reaching the server. Still trying — they are safe in this browser meanwhile.',
      'd.online': 'Back in touch with the server. Everything is saved.',
      'd.carried': 'Changes made in this browser that had not reached the server: {n}. They are going up now.',
      'd.emptied': 'Someone else emptied the planner. What this browser was still holding has gone with it, rather than being sent back up.',
      'd.refused': 'The server would not accept one of your changes. It is still here, but only in this browser — export the planner if it matters.',
      'd.session': 'Your session has ended. Sign in again — what you changed is safe in this browser and is sent as soon as you are back.',
      'd.nostorage': 'This browser is not keeping your changes. Export the planner before you close this tab.',
      'd.updated': 'A newer version of the planner is ready. Reload this page when it suits you.',
      'ar.closed': 'This event has passed. The planner is closed, and the figures below are the final reckoning.',
      'ar.reopen': 'Reopen for editing',
      'ar.open': 'Reopened for editing in this browser. Close it again once everything is settled.',
      'ar.close': 'Close it again here',
      'ar.settle': 'The final reckoning',
      'ar.settlenote': 'what each person took on, shared lines split evenly',
      'ar.paidsofar': 'paid {a}',
      'ar.stillopen': 'still open {a}',
      'ar.nothing': 'Nothing was recorded.',
      'th.title': 'Theme',
      'th.system': 'System',
      'th.light': 'Light',
      'th.dark': 'Dark',
      'ds.title': 'Design',
      'ds.modern': 'New',
      'ds.classic': 'Classic',
      'v2.overdue': '{n} overdue',
      'v2.daystogo': '{n}d to go',
      'v2.all': 'All',
      'v2.unpaid': 'Unpaid',
      'v2.partial': 'Partial',
      'v2.paid': 'Paid',
      'v2.open': 'Open',
      'v2.overdueonly': 'Overdue',
      'v2.grouped': 'Group by status',
      'v2.flat': 'Plan order',
      'v2.clear': 'Clear filters',
      'v2.markdone': 'Mark done',
      'v2.settings': 'Plan settings',
      'v2.sponsors': 'Sponsor',
      'v2.owners': 'Owner',
      'v2.status': 'Status',
      'v2.view': 'View',
      'v2.hidedone': 'Hide done',
      'v2.showdone': 'Show done ({n})',
      'v2.dayslate': '{n}d late',
      'v2.today': 'Today',
      'v2.indays': 'in {n}d',
      'v2.more': 'More actions',
      'n.offer': 'Want a reminder here when a deadline is near? One notification on this device, listing what is coming up.',
      'n.on': 'Turn on',
      'n.later': 'Not now',
      'n.done': 'Reminders are on for this device.',
      'n.no': 'Notifications are blocked for this site. Your browser’s site settings can undo that.',
      'n.why': 'Reminders are not on yet. “Your account” has the switch, and says what is in the way.'
    },
    nl: {
      'nav.sections': 'Onderdelen van de planner',
      'tab.overview': 'Overzicht',
      'tab.budget': 'Budget',
      'tab.tasks': 'Taken',
      'tab.guests': 'Gasten',
      'cd.togo': 'dagen te gaan',
      'cd.togo1': 'dag te gaan',
      'cd.none': 'geen datum ingesteld',
      'cd.passed': 'de dag is geweest',
      'cd.closed': 'het kasboek is gesloten',
      'fr.title': 'Nog niets in het kasboek',
      'fr.body': 'Deze planner houdt het geld en de klussen van één feest bij elkaar: wat alles kost, wie het betaalt, wat er al betaald is en wat er nog openstaat. Alles blijft in deze browser totdat je het exporteert.',
      'fr.s1': 'Stel het plafond in',
      'fr.n1': 'Het bedrag waar het totaal onder moet blijven.',
      'fr.s2': 'Noteer wie meebetaalt',
      'fr.n2': 'Korte roepnamen om elke post aan te hangen.',
      'fr.b2': 'Bijdrager toevoegen',
      'fr.s3': 'Voer de eerste post in',
      'fr.n3': 'Eén regel per offerte, met wat er tot nu toe betaald is.',
      'fr.b3': 'Post toevoegen',
      'f.committed': 'Vastgelegd',
      'f.buffer': 'Met buffer',
      'f.paid': 'Betaald',
      'f.outstanding': 'Openstaand',
      'f.overpaid': '{a} te veel betaald',
      'f.overpaidsub': '{a} meer betaald dan die regels vastlegden',
      'f.headroom': 'Ruimte over',
      'aria.money': 'Het geld in één oogopslag',
      'aria.totals': 'Budgettotalen',
      'pr.title': 'Voortgang',
      'ov.money': 'Geld',
      'ov.todo': 'Te doen',
      'ru.today': 'vandaag',
      'ru.overdue': '{n} te laat',
      'ru.aria': 'Wat er moet gebeuren, van vandaag tot de dag',
      'ru.many': '{n} taken, {a} tot {b}',
      'ru.sameday': '{n} taken, {a}',
      'pr.ceiling': 'Vastgelegd ten opzichte van het plafond',
      'pr.paid': 'Betaald ten opzichte van vastgelegd',
      'pr.tasks': 'Taken afgerond',
      'pr.tasksub': '{a} van {b} afgerond',
      'pr.noceiling': 'Geen plafond ingesteld — stel er een in bij Budget.',
      'pr.of': '{a} van {b}',
      'pr.ceilsub': '{a} van {b}, na de buffer blijft {c} over',
      'pr.quoted': '+{a}% op de offerte',
      'pr.ofcommitted': '{a}% van vastgelegd',
      'w.title': 'Aandachtspunten',
      'w.note': 'dingen om in de gaten te houden',
      'w.empty': 'Nog niets aangemerkt.',
      'w.add': 'Notitie toevoegen',
      'w.ph': 'Iets om in de gaten te houden…',
      'w.del': 'Notitie verwijderen',
      'un.title': 'Eerstvolgende taken',
      'un.empty': 'Geen openstaande taken — voeg ze toe bij Taken.',
      'un.untitled': '(taak zonder naam)',
      'b.ceiling': 'Plafond',
      'b.inflation': 'Inflatiebuffer (%)',
      'b.rate': 'Wisselkoers',
      'b.rate2': 'Wisselkoers ({a} per {b})',
      'sp.title': 'Bijdragers',
      'sp.note': 'roepnamen voor de kolom “rekening van”',
      'sp.add': 'Bijdrager toevoegen',
      'sp.code': 'Roepnaam',
      'sp.who': 'Wie dit is',
      'sp.del': 'Bijdrager verwijderen',
      'sp.confirmdel': 'Posten op naam van deze bijdrager: {n}. Die verliezen de toewijzing en de verdeling verandert. Bijdrager verwijderen?',
      'sp.untitled': 'Naamloos',
      'sp.unassigned': 'Niet toegewezen',
      'sp.shared': '(gedeeld)',
      'sp.none': 'Nog geen bijdragers — voeg er hierboven een toe.',
      'sp.multi': 'Vink er meer dan één aan voor een gedeelde post.',
      'c.item': 'Post',
      'c.unit': 'Stukprijs',
      'c.qty': 'Aantal',
      'c.by': 'Rekening van',
      'c.vendor': 'Leverancier',
      'c.lockBy': 'Beslissen voor',
      'c.details': 'Leverancier en beslisdatum',
      'c.lockhint': 'De datum waarop de knoop doorgehakt moet zijn, niet de datum waarop er betaald wordt.',
      'c.remarks': 'Opmerkingen',
      'c.remove': 'Verwijderen',
      'c.rowtools': 'Volgorde en verwijderen',
      't.totals': 'Totaal',
      'b.empty': 'Nog geen posten. Voeg hieronder de eerste toe.',
      'b.nomatch': 'Geen posten die daarop passen.',
      'b.search': 'Posten zoeken',
      'b.shown': '{a} van {b} posten',
      'b.up': 'Post omhoog',
      'b.down': 'Post omlaag',
      'b.sortby': 'Sorteren op {a}',
      'b.sortaz': 'Gesorteerd op {a}, A tot Z',
      'b.sortza': 'Gesorteerd op {a}, Z tot A',
      'b.sortlow': 'Gesorteerd op {a}, laagste eerst',
      'b.sorthigh': 'Gesorteerd op {a}, hoogste eerst',
      'b.sortoff': 'Volgorde van het plan',
      'b.sortofftip': 'Terug naar de volgorde van het plan, de volgorde waarin een post te verplaatsen is',
      'b.add': 'Post toevoegen',
      'b.reset': 'Kolom- en rijafmetingen herstellen',
      'b.del': 'Post verwijderen',
      'b.confirmdel': 'Bestanden bij deze post: {n}. Die gaan mee en zijn niet terug te halen. Post verwijderen?',
      'b.confirmdelunknown': 'De bestanden bij deze post zijn niet te tellen zolang deze browser de planner niet van de server heeft. Wat er staat gaat mee, voor iedereen, en is niet terug te halen. Post verwijderen?',
      'b.gripcol': 'Sleep om de kolom breder te maken',
      'b.griprow': 'Sleep om de rij hoger te maken',
      'b.badnumber': 'Dat is geen getal dat hier gelezen kan worden; de planner houdt het laatste dat dat wel was. Cijfers, met een punt of een komma als decimaalteken.',
      'sp.toggle': 'Bijhouden wie elke regel betaalt',
      'sl.title': 'Wie betaalt wat',
      'sl.even': 'Gedeelde posten gelijk verdelen over de bijdragers',
      'k.task': 'Taak',
      'k.owner': 'Wie',
      'k.unassigned': 'Niet toegewezen',
      'k.customOwner': '{a} (niet gekoppeld)',
      'k.due': 'Deadline',
      'k.status': 'Status',
      'k.all': 'Alles',
      'k.notstarted': 'Nog niet begonnen',
      'k.inprogress': 'Bezig',
      'k.done': 'Klaar',
      'k.late': 'te laat',
      'k.add': 'Taak toevoegen',
      'k.empty': 'Nog geen taken. Voeg hieronder de eerste toe.',
      'k.nofilter': 'Geen taken met die status.',
      'k.del': 'Taak verwijderen',
      'k.confirmdel': 'Bestanden bij deze taak: {n}. Die gaan mee en zijn niet terug te halen. Taak verwijderen?',
      'k.confirmdelunknown': 'De bestanden bij deze taak zijn niet te tellen zolang deze browser de planner niet van de server heeft. Wat er staat gaat mee, voor iedereen, en is niet terug te halen. Taak verwijderen?',
      'f.open': 'Bestanden bij deze regel: {n}',
      'f.title': 'Bestanden',
      'f.none': 'Nog geen bestanden.',
      'f.add': 'Bestanden toevoegen',
      'f.limit': 'Maximaal {a} per bestand.',
      'f.wait': 'Deze regel wordt nog opgeslagen. Probeer het zo nog eens.',
      'f.download': 'Downloaden',
      'f.del': '{a} verwijderen',
      'f.confirmdel': '{a} verwijderen? Dit kan niet ongedaan worden gemaakt.',
      'f.sending': 'Uploaden… {n}%',
      'f.checking': 'Controleren…',
      'f.retry': 'Opnieuw proberen',
      'f.toolarge': 'Te groot. De limiet is {a}.',
      'f.empty': 'Dit bestand is leeg.',
      'f.full': 'Er is geen ruimte meer voor dit bestand.',
      'f.readonly': 'Je kunt bestanden bekijken, niet toevoegen.',
      'f.network': 'De upload is niet aangekomen. Controleer de verbinding.',
      'f.failed': 'De upload is mislukt.',
      'f.delfailed': 'Het bestand kon niet worden verwijderd.',
      'aria.filter': 'Taken filteren op status',
      'd.export': 'Gegevens exporteren (JSON)',
      'd.import': 'Gegevens importeren…',
      'd.exported': '{a} geëxporteerd',
      'd.exportfail': 'Automatisch exporteren lukte niet — kopieer de JSON uit de console.',
      'd.imported': '{a} geïmporteerd',
      'd.notplanner': 'Dat bestand lijkt geen plannergegevens te bevatten.',
      'd.unreadable': 'Dat bestand kon niet gelezen worden.',
      'd.confirm': 'Alles wat nu in deze planner staat vervangen door de geïmporteerde gegevens?',
      'd.shared': 'Dit verandert de planner voor iedereen, niet alleen in deze browser.',
      'd.confirmcounts': 'Posten die verdwijnen: {a}. Taken die verdwijnen: {b}.',
      'd.confirmfiles': 'Bestanden die eraan hangen: {n}, en die zijn niet terug te halen.',
      'd.confirmcopy': 'Er wordt eerst een kopie van de huidige planner gedownload.',
      'd.merged': 'Iemand anders bewerkte dezelfde regel. Beide wijzigingen zijn bewaard.',
      'd.replaced': 'Iemand anders wijzigde hetzelfde veld op hetzelfde moment. Jouw waarde heeft die van hen vervangen.',
      'd.overtaken': 'Iemand anders had de regel die je verwijderde net gewijzigd. Hij is nu weg.',
      'd.gone': 'Iemand anders heeft de regel die jij aan het bewerken was verwijderd. Jouw wijzigingen daaraan zijn ermee weg.',
      'd.offline': 'Je wijzigingen bereiken de server niet. Er wordt opnieuw geprobeerd — ondertussen staan ze veilig in deze browser.',
      'd.online': 'Weer verbinding met de server. Alles is opgeslagen.',
      'd.carried': 'Wijzigingen in deze browser die de server niet hadden bereikt: {n}. Ze worden nu verstuurd.',
      'd.emptied': 'Iemand anders heeft de planner leeggemaakt. Wat deze browser nog had, is daarmee ook weg in plaats van opnieuw verstuurd.',
      'd.refused': 'De server accepteerde een van je wijzigingen niet. Hij staat er nog wel, maar alleen in deze browser — exporteer de planner als het belangrijk is.',
      'd.session': 'Je sessie is verlopen. Meld je opnieuw aan — je wijzigingen staan veilig in deze browser en worden verstuurd zodra je terug bent.',
      'd.nostorage': 'Deze browser bewaart je wijzigingen niet. Exporteer de planner voordat je dit tabblad sluit.',
      'd.updated': 'Er is een nieuwere versie van de planner klaar. Herlaad deze pagina wanneer het je uitkomt.',
      'ar.closed': 'Dit feest is geweest. De planner is gesloten; de cijfers hieronder zijn de eindafrekening.',
      'ar.reopen': 'Heropenen om te bewerken',
      'ar.open': 'Weer opengesteld in deze browser. Sluit hem weer zodra alles is afgerekend.',
      'ar.close': 'Hier weer sluiten',
      'ar.settle': 'De eindafrekening',
      'ar.settlenote': 'wat ieder op zich nam, gedeelde regels gelijk verdeeld',
      'ar.paidsofar': 'betaald {a}',
      'ar.stillopen': 'nog open {a}',
      'ar.nothing': 'Er is niets vastgelegd.',
      'th.title': 'Thema',
      'th.system': 'Systeem',
      'th.light': 'Licht',
      'th.dark': 'Donker',
      'ds.title': 'Ontwerp',
      'ds.modern': 'Nieuw',
      'ds.classic': 'Klassiek',
      'v2.overdue': '{n} te laat',
      'v2.daystogo': 'nog {n}d',
      'v2.all': 'Alles',
      'v2.unpaid': 'Onbetaald',
      'v2.partial': 'Deels betaald',
      'v2.paid': 'Betaald',
      'v2.open': 'Open',
      'v2.overdueonly': 'Te laat',
      'v2.grouped': 'Groepeer op status',
      'v2.flat': 'Volgorde van plan',
      'v2.clear': 'Filters wissen',
      'v2.markdone': 'Afronden',
      'v2.settings': 'Planinstellingen',
      'v2.sponsors': 'Sponsor',
      'v2.owners': 'Eigenaar',
      'v2.status': 'Status',
      'v2.view': 'Weergave',
      'v2.hidedone': 'Afgerond verbergen',
      'v2.showdone': 'Toon afgerond ({n})',
      'v2.dayslate': '{n}d te laat',
      'v2.today': 'Vandaag',
      'v2.indays': 'over {n}d',
      'v2.more': 'Meer acties',
      'n.offer': 'Hier een seintje krijgen als een deadline nadert? Eén melding op dit apparaat, met wat eraan komt.',
      'n.on': 'Aanzetten',
      'n.later': 'Nu niet',
      'n.done': 'Herinneringen staan aan op dit apparaat.',
      'n.no': 'Meldingen zijn geblokkeerd voor deze site. Dat kun je terugdraaien bij de site-instellingen van je browser.',
      'n.why': 'Herinneringen staan nog niet aan. Bij “Je account” vind je de schakelaar, en wat er in de weg zit.'
    },
    id: {
      'nav.sections': 'Bagian perencana',
      'tab.overview': 'Ringkasan',
      'tab.budget': 'Anggaran',
      'tab.tasks': 'Tugas',
      'tab.guests': 'Tamu',
      'cd.togo': 'hari lagi',
      'cd.togo1': 'hari lagi',
      'cd.none': 'tanggal belum diatur',
      'cd.passed': 'harinya sudah lewat',
      'cd.closed': 'buku kas sudah ditutup',
      'fr.title': 'Buku kas masih kosong',
      'fr.body': 'Perencana ini menyatukan uang dan pekerjaan untuk satu acara: berapa biaya setiap hal, siapa yang menanggungnya, apa yang sudah dibayar dan apa yang masih tersisa. Semuanya tersimpan di browser ini sampai kamu mengekspornya.',
      'fr.s1': 'Tentukan batas anggaran',
      'fr.n1': 'Angka yang tidak boleh dilewati oleh total.',
      'fr.s2': 'Catat siapa yang ikut membayar',
      'fr.n2': 'Nama panggilan singkat untuk menandai setiap biaya.',
      'fr.b2': 'Tambah penyumbang',
      'fr.s3': 'Masukkan biaya pertama',
      'fr.n3': 'Satu baris per penawaran, dengan jumlah yang sudah dibayar.',
      'fr.b3': 'Tambah baris anggaran',
      'f.committed': 'Total biaya',
      'f.buffer': 'Dengan cadangan',
      'f.paid': 'Dibayar',
      'f.outstanding': 'Sisa bayar',
      'f.overpaid': '{a} lebih bayar',
      'f.overpaidsub': '{a} dibayar melebihi yang ditetapkan baris itu',
      'f.headroom': 'Sisa anggaran',
      'aria.money': 'Ringkasan uang',
      'aria.totals': 'Total anggaran',
      'pr.title': 'Kemajuan',
      'ov.money': 'Uang',
      'ov.todo': 'Yang harus dikerjakan',
      'ru.today': 'hari ini',
      'ru.overdue': '{n} terlambat',
      'ru.aria': 'Yang jatuh tempo, dari hari ini sampai harinya',
      'ru.many': '{n} tugas, {a} sampai {b}',
      'ru.sameday': '{n} tugas, {a}',
      'pr.ceiling': 'Total biaya terhadap batas anggaran',
      'pr.paid': 'Dibayar terhadap total biaya',
      'pr.tasks': 'Tugas selesai',
      'pr.tasksub': '{a} dari {b} selesai',
      'pr.noceiling': 'Batas anggaran belum diatur — atur di tab Anggaran.',
      'pr.of': '{a} dari {b}',
      'pr.ceilsub': '{a} dari {b}, tersisa {c} setelah cadangan',
      'pr.quoted': '+{a}% dari penawaran',
      'pr.ofcommitted': '{a}% dari total biaya',
      'w.title': 'Perlu diperhatikan',
      'w.note': 'hal yang perlu diawasi',
      'w.empty': 'Belum ada catatan.',
      'w.add': 'Tambah catatan',
      'w.ph': 'Sesuatu yang perlu diawasi…',
      'w.del': 'Hapus catatan',
      'un.title': 'Berikutnya',
      'un.empty': 'Tidak ada tugas terbuka — tambahkan di tab Tugas.',
      'un.untitled': '(tugas tanpa nama)',
      'b.ceiling': 'Batas anggaran',
      'b.inflation': 'Cadangan inflasi (%)',
      'b.rate': 'Kurs',
      'b.rate2': 'Kurs ({a} per {b})',
      'sp.title': 'Penyumbang',
      'sp.note': 'nama panggilan untuk kolom “ditanggung”',
      'sp.add': 'Tambah penyumbang',
      'sp.code': 'Nama panggilan',
      'sp.who': 'Siapa ini',
      'sp.del': 'Hapus penyumbang',
      'sp.confirmdel': 'Baris atas nama penyumbang ini: {n}. Semuanya kehilangan penanggungnya dan pembagiannya berubah. Hapus penyumbang?',
      'sp.untitled': 'Tanpa nama',
      'sp.unassigned': 'Belum ditentukan',
      'sp.shared': '(patungan)',
      'sp.none': 'Belum ada penyumbang — tambahkan di atas.',
      'sp.multi': 'Centang lebih dari satu untuk biaya patungan.',
      'c.unit': 'Harga satuan',
      'c.qty': 'Jumlah',
      'c.by': 'Ditanggung',
      'c.vendor': 'Vendor',
      'c.lockBy': 'Putuskan sebelum',
      'c.details': 'Vendor dan tanggal keputusan',
      'c.lockhint': 'Tanggal keputusan harus diambil, bukan tanggal uangnya keluar.',
      'c.remarks': 'Catatan',
      'c.remove': 'Hapus',
      'c.rowtools': 'Urutan dan hapus',
      't.totals': 'Total',
      'b.empty': 'Belum ada baris anggaran. Tambahkan yang pertama di bawah.',
      'b.nomatch': 'Tidak ada baris yang cocok dengan pencarian itu.',
      'b.search': 'Cari baris',
      'b.shown': '{a} dari {b} baris',
      'b.up': 'Naikkan baris',
      'b.down': 'Turunkan baris',
      'b.sortby': 'Urutkan menurut {a}',
      'b.sortaz': 'Diurutkan menurut {a}, A ke Z',
      'b.sortza': 'Diurutkan menurut {a}, Z ke A',
      'b.sortlow': 'Diurutkan menurut {a}, terkecil dulu',
      'b.sorthigh': 'Diurutkan menurut {a}, terbesar dulu',
      'b.sortoff': 'Urutan rencana',
      'b.sortofftip': 'Kembali ke urutan rencana, urutan tempat baris bisa dipindahkan',
      'b.add': 'Tambah baris anggaran',
      'b.reset': 'Atur ulang ukuran kolom & baris',
      'b.del': 'Hapus baris anggaran',
      'b.confirmdel': 'Berkas di baris ini: {n}. Semuanya ikut terhapus dan tidak bisa dikembalikan. Hapus baris ini?',
      'b.confirmdelunknown': 'Berkas di baris ini belum bisa dihitung selama browser ini belum mengambil perencana dari server. Yang ada ikut terhapus, untuk semua orang, dan tidak bisa dikembalikan. Hapus baris ini?',
      'b.gripcol': 'Seret untuk mengubah lebar kolom',
      'b.griprow': 'Seret untuk mengubah tinggi baris',
      'b.badnumber': 'Angka itu tidak bisa dibaca, jadi perencana masih memakai angka terakhir yang bisa dibaca. Gunakan angka, dengan titik atau koma sebagai tanda desimal.',
      'sp.toggle': 'Catat siapa yang membayar',
      'sl.title': 'Siapa menanggung apa',
      'sl.even': 'Bagi rata biaya patungan di antara penyumbangnya',
      'k.task': 'Tugas',
      'k.owner': 'Siapa',
      'k.unassigned': 'Belum ditugaskan',
      'k.customOwner': '{a} (tidak terhubung)',
      'k.due': 'Tenggat',
      'k.status': 'Status',
      'k.all': 'Semua',
      'k.notstarted': 'Belum mulai',
      'k.inprogress': 'Sedang dikerjakan',
      'k.done': 'Selesai',
      'k.late': 'terlambat',
      'k.add': 'Tambah tugas',
      'k.empty': 'Belum ada tugas. Tambahkan yang pertama di bawah.',
      'k.nofilter': 'Tidak ada tugas dengan status itu.',
      'k.del': 'Hapus tugas',
      'k.confirmdel': 'Berkas di tugas ini: {n}. Semuanya ikut terhapus dan tidak bisa dikembalikan. Hapus tugas ini?',
      'k.confirmdelunknown': 'Berkas di tugas ini belum bisa dihitung selama browser ini belum mengambil perencana dari server. Yang ada ikut terhapus, untuk semua orang, dan tidak bisa dikembalikan. Hapus tugas ini?',
      'f.open': 'Berkas di baris ini: {n}',
      'f.title': 'Berkas',
      'f.none': 'Belum ada berkas.',
      'f.add': 'Tambah berkas',
      'f.limit': 'Maksimal {a} per berkas.',
      'f.wait': 'Baris ini masih disimpan. Coba lagi sebentar.',
      'f.download': 'Unduh',
      'f.del': 'Hapus {a}',
      'f.confirmdel': 'Hapus {a}? Ini tidak bisa dibatalkan.',
      'f.sending': 'Mengunggah… {n}%',
      'f.checking': 'Memeriksa…',
      'f.retry': 'Coba lagi',
      'f.toolarge': 'Terlalu besar. Batasnya {a}.',
      'f.empty': 'Berkas ini kosong.',
      'f.full': 'Tidak ada ruang lagi untuk berkas ini.',
      'f.readonly': 'Anda dapat melihat berkas, tidak menambahkannya.',
      'f.network': 'Unggahan tidak sampai. Periksa koneksi.',
      'f.failed': 'Unggahan gagal.',
      'f.delfailed': 'Berkas tidak dapat dihapus.',
      'aria.filter': 'Saring tugas menurut status',
      'd.export': 'Ekspor data (JSON)',
      'd.import': 'Impor data…',
      'd.exported': '{a} diekspor',
      'd.exportfail': 'Ekspor otomatis gagal — salin JSON dari konsol.',
      'd.imported': '{a} diimpor',
      'd.notplanner': 'Berkas itu sepertinya bukan data perencana.',
      'd.unreadable': 'Berkas itu tidak bisa dibaca.',
      'd.confirm': 'Ganti semua isi perencana ini dengan data yang diimpor?',
      'd.shared': 'Ini mengubah perencana untuk semua orang, bukan hanya di browser ini.',
      'd.confirmcounts': 'Baris yang dihapus: {a}. Tugas yang dihapus: {b}.',
      'd.confirmfiles': 'Berkas yang menempel padanya: {n}, dan itu tidak bisa dikembalikan.',
      'd.confirmcopy': 'Salinan perencana yang sekarang diunduh lebih dulu.',
      'd.merged': 'Orang lain sedang mengubah baris yang sama. Kedua perubahan tetap tersimpan.',
      'd.replaced': 'Orang lain mengubah bidang yang sama pada saat bersamaan. Nilaimu menggantikan nilai mereka.',
      'd.overtaken': 'Orang lain baru saja mengubah baris yang kamu hapus. Baris itu sudah hilang.',
      'd.gone': 'Orang lain menghapus baris yang sedang kamu ubah. Perubahanmu pada baris itu ikut hilang.',
      'd.offline': 'Perubahanmu belum sampai ke server. Masih dicoba lagi — sementara ini aman tersimpan di browser.',
      'd.online': 'Terhubung lagi dengan server. Semuanya tersimpan.',
      'd.carried': 'Perubahan di browser ini yang belum sampai ke server: {n}. Semuanya dikirim sekarang.',
      'd.emptied': 'Orang lain mengosongkan perencana ini. Apa yang masih ada di browser ini ikut hilang, bukan dikirim ulang.',
      'd.refused': 'Server menolak salah satu perubahanmu. Perubahan itu masih ada, tetapi hanya di browser ini — ekspor perencana kalau ini penting.',
      'd.session': 'Sesimu sudah berakhir. Masuk lagi — perubahanmu aman tersimpan di browser ini dan dikirim begitu kamu kembali.',
      'd.nostorage': 'Browser ini tidak menyimpan perubahanmu. Ekspor perencana sebelum kamu menutup tab ini.',
      'd.updated': 'Versi perencana yang lebih baru sudah siap. Muat ulang halaman ini saat kamu sempat.',
      'ar.closed': 'Acara ini sudah lewat. Perencana ditutup dan angka di bawah adalah perhitungan akhir.',
      'ar.reopen': 'Buka lagi untuk diubah',
      'ar.open': 'Dibuka lagi untuk diubah di browser ini. Tutup lagi setelah semuanya beres.',
      'ar.close': 'Tutup lagi di sini',
      'ar.settle': 'Perhitungan akhir',
      'ar.settlenote': 'berapa yang ditanggung tiap orang, biaya patungan dibagi rata',
      'ar.paidsofar': 'dibayar {a}',
      'ar.stillopen': 'masih terbuka {a}',
      'ar.nothing': 'Tidak ada yang tercatat.',
      'th.title': 'Tema',
      'th.system': 'Sistem',
      'th.light': 'Terang',
      'th.dark': 'Gelap',
      'ds.title': 'Tampilan',
      'ds.modern': 'Baru',
      'ds.classic': 'Klasik',
      'v2.overdue': '{n} terlambat',
      'v2.daystogo': '{n} hari lagi',
      'v2.all': 'Semua',
      'v2.unpaid': 'Belum bayar',
      'v2.partial': 'Sebagian',
      'v2.paid': 'Lunas',
      'v2.open': 'Terbuka',
      'v2.overdueonly': 'Terlambat',
      'v2.grouped': 'Kelompokkan status',
      'v2.flat': 'Urutan rencana',
      'v2.clear': 'Hapus filter',
      'v2.markdone': 'Selesai',
      'v2.settings': 'Pengaturan rencana',
      'v2.sponsors': 'Sponsor',
      'v2.owners': 'Penanggung jawab',
      'v2.status': 'Status',
      'v2.view': 'Tampilan',
      'v2.hidedone': 'Sembunyikan selesai',
      'v2.showdone': 'Tampilkan selesai ({n})',
      'v2.dayslate': 'terlambat {n}h',
      'v2.today': 'Hari ini',
      'v2.indays': '{n}h lagi',
      'v2.more': 'Aksi lain',
      'n.offer': 'Mau diingatkan di sini kalau tenggat sudah dekat? Satu notifikasi di perangkat ini, berisi apa yang akan datang.',
      'n.on': 'Nyalakan',
      'n.later': 'Nanti saja',
      'n.done': 'Pengingat aktif di perangkat ini.',
      'n.no': 'Notifikasi diblokir untuk situs ini. Kamu bisa membatalkannya di pengaturan situs browser.',
      'n.why': 'Pengingat belum aktif. Di “Akunmu” ada tombolnya, dan penjelasan apa yang menghalangi.'
    }
  };

  var ENABLED_LANGS = (function () {
    if (!Array.isArray(CONFIG.languages) || !CONFIG.languages.length) return LANGS.slice();
    var out = [];
    for (var i = 0; i < CONFIG.languages.length; i += 1) {
      var raw = String(CONFIG.languages[i] || '').toLowerCase().replace(/_/g, '-').split('-')[0];
      if (LANGS.indexOf(raw) !== -1 && out.indexOf(raw) === -1) out.push(raw);
    }
    return out.length ? out : LANGS.slice();
  })();

  function pickLang(v) {
    var tag = String(v || '').toLowerCase().replace(/_/g, '-').split('-')[0];
    return ENABLED_LANGS.indexOf(tag) !== -1 ? tag : '';
  }

  // What the deployment speaks, with nobody's preference applied.
  var LANG_DEFAULT = pickLang(CONFIG.language) || pickLang(CONFIG.locale) || ENABLED_LANGS[0] || 'en';

  // A language in the URL is somebody's explicit choice for this view, and
  // nothing an account says overrides it.
  var LANG_FROM_URL = (function () {
    var q = '';
    try {
      q = (location.search.match(/[?&]lang=([^&]*)/) || [])[1] || '';
      q = decodeURIComponent(q);
    } catch (e) { q = ''; }
    return pickLang(q);
  })();

  // The first language the browser asks for that this page is written in.
  // `languages` is the person's whole ordered list; `language` is only its
  // head, and somebody whose list is German, then Dutch, should get Dutch.
  var LANG_FROM_BROWSER = (function () {
    var list = [];
    try {
      list = (navigator.languages && navigator.languages.length)
        ? navigator.languages : [navigator.language];
    } catch (e) { list = []; }
    for (var i = 0; i < list.length; i += 1) {
      var tag = pickLang(list[i]);
      if (tag) return tag;
    }
    return '';
  })();

  // The third and last thing this page keeps in localStorage, beside the
  // planner and the theme: the language somebody picked from the switcher.
  // Theirs, on their device — nothing about language is stored on an account.
  var LANG_KEY = 'soiree.lang';

  var LANG = LANG_FROM_URL || (function () {
    try { return pickLang(localStorage.getItem(LANG_KEY)); } catch (e) { return ''; }
  })() || LANG_FROM_BROWSER || LANG_DEFAULT;

  // Things that say something once, when they are built, and have to be told
  // to say it again: see chooseLanguage().
  var languageHooks = [];

  // Drives screen-reader pronunciation and hyphenation, so it has to be the
  // language the page is actually written in rather than the one the server
  // guessed at template time.
  document.documentElement.lang = LANG;

  function t(key, vars) {
    var s = (STRINGS[LANG] || {})[key];
    if (s === undefined) s = STRINGS.en[key];
    if (s === undefined) return key;
    if (!vars) return s;
    return s.replace(/\{(\w)\}/g, function (m, k) {
      return k in vars ? vars[k] : m;
    });
  }

  /* Static markup carries its own key, so index.html stays readable English
   * and the table stays the single place a translator works. */
  function applyStrings() {
    function each(sel, fn) {
      Array.prototype.forEach.call(document.querySelectorAll(sel), fn);
    }
    each('[data-i18n]', function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    each('[data-i18n-aria]', function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    each('[data-i18n-label]', function (el) {
      el.setAttribute('data-label', t(el.getAttribute('data-i18n-label')));
    });
  }

  function uid(prefix) {
    return prefix + Math.random().toString(36).slice(2, 9);
  }

  // Every figure on the page is written through here, so a panel can drop an
  // element without the render path having to know about it.
  function setText(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  // Unit is the widest heading once translated — "Stukprijs (EUR)", "Harga
  // satuan (EUR)" — and a header that ellipses away its currency code is a
  // header that has stopped saying what the column holds. The width comes off
  // remarks, which wraps rather than truncating. Total unchanged.
  // They add up to 1240, which is the page (--page in styles.css, 1280) less
  // its gutters: the whole table, Remarks and the remove button included, is on
  // screen at once on a desktop. Widen one without narrowing another and the
  // last columns go back to being reachable only by scrolling sideways. That
  // is also why the vendor and the decide-by date are behind a button in the
  // first cell rather than in columns of their own: two more of these, paid
  // for out of Remarks and the money, cost a five-word remark three lines and
  // clipped a five-figure amount.
  // Paid holds as much as the two computed money columns do. It used to be
  // the narrowest of the four, which was right while it held bare digits and
  // wrong the moment it held the currency as well: in a currency whose
  // ordinary figures run to eight digits, "Rp 12.500.000" in a column sized
  // for "12500000" is cut at a point where it still reads as a figure, and
  // "Rp 12.500" is a thousandth of what the line costs. The width comes off
  // Cost by, which holds one short label and had it to give; not off Remarks,
  // which needs every pixel it has to keep a five-word remark on one line,
  // and not off the item, which is the thing an entry is scanned for.
  var DEFAULT_COL_WIDTHS = [230, 140, 70, 135, 130, 135, 115, 245, 40];

  function emptyState() {
    return {
      ceiling: Number(CONFIG.ceiling) || 0,
      inflationPct: 0,
      fxRate: 0,
      splitEvenly: false,
      sponsorsEnabled: true,
      // Set once, by hand, from the archive banner. It has no column behind
      // it, so in database mode it is a fact about this browser and not about
      // the event: the lock is a guard against editing the record by
      // accident, and lifting it here lifts it here alone. The banner says as
      // much, because a button labelled as though it closed the ledger for
      // everybody would be the interface promising what the data does not do.
      reopened: false,
      colWidths: DEFAULT_COL_WIDTHS.slice(),
      rowHeights: {},
      sponsors: [],
      budgetItems: [],
      tasks: [],
      notes: []
    };
  }

  // Obviously-synthetic sample data, only when explicitly switched on. Exists
  // so a fresh instance and the screenshots have something to show.
  function demoState() {
    var s = emptyState();
    var ada = uid('s'), grace = uid('s'), linus = uid('s');
    s.inflationPct = 4;
    s.ceiling = s.ceiling || 10000;
    s.sponsors = [
      { id: ada, code: 'Rose', name: 'Ada' },
      { id: grace, code: 'Ivy', name: 'Grace' },
      { id: linus, code: 'Fern', name: 'Linus' }
    ];
    s.budgetItems = [
      { id: uid('b'), item: 'Venue deposit', unit: 2500, qty: 1, paid: 500, sponsors: [ada], note: 'Balance due one month before' },
      { id: uid('b'), item: 'Catering', unit: 45, qty: 40, paid: 0, sponsors: [ada, grace], note: 'Per head, shared cost' },
      { id: uid('b'), item: 'Flowers', unit: 300, qty: 1, paid: 300, sponsors: [grace], note: '' },
      { id: uid('b'), item: 'Photographer', unit: 900, qty: 1, paid: 0, sponsors: [linus], note: 'Four hours' },
      { id: uid('b'), item: 'Printed invitations', unit: 4, qty: 40, paid: 160, sponsors: [], note: 'Unassigned so far' }
    ];
    s.tasks = [
      { id: uid('t'), name: 'Confirm final guest count', owner: 'Ada', due: '', status: 'in-progress' },
      { id: uid('t'), name: 'Send invitations', owner: 'Grace', due: '', status: 'not-started' },
      { id: uid('t'), name: 'Book the photographer', owner: 'Linus', due: '', status: 'done' }
    ];
    s.notes = [
      { id: uid('n'), text: 'Venue balance is due a month out — do not let this slip.' }
    ];
    return s;
  }

  /* ------------------------------------------------------------------
   * MONEY ARITHMETIC
   * ------------------------------------------------------------------
   * The page works in major units as plain numbers, because that is what a
   * typed field gives back (parseAmount). Arithmetic does not: every sum below
   * accumulates whole minor units as integers and converts once at the end.
   * Adding major-unit floats drifts — 45.33 × 40 is 1813.1999999999998 — and a
   * budget is the one place a cent per line is not acceptable. It also rides
   * into the export, which is the copy people keep.
   *
   * MINOR_UNIT_EXPONENT mirrors internal/store/money.go and must stay
   * mirrored. It is NOT ISO 4217 and it is not what Intl reports: IDR is
   * treated as zero-decimal here, because the sen has not circulated in
   * decades and no Indonesian price carries one. Intl says 2. Deriving the
   * exponent from Intl would therefore disagree with the server on precisely
   * the currency this is deployed with, and every figure would be out by a
   * factor of a hundred the moment it crossed the wire.
   * ------------------------------------------------------------------ */
  var MINOR_UNIT_EXPONENT = {
    IDR: 0, // see above — deliberately not the ISO 4217 value

    // Zero-decimal per ISO 4217.
    BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0,
    KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0,
    VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,

    // Three-decimal per ISO 4217.
    BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,

    // Four-decimal per ISO 4217.
    CLF: 4
  };

  var MONEY_EXP = (function () {
    var code = String(CONFIG.currency || 'EUR').trim().toUpperCase();
    // hasOwnProperty rather than a truthiness test: an exponent of 0 is the
    // interesting case, and `||` would send every zero-decimal currency back
    // to the two-decimal default.
    return Object.prototype.hasOwnProperty.call(MINOR_UNIT_EXPONENT, code)
      ? MINOR_UNIT_EXPONENT[code]
      : 2;
  })();
  var MINOR = Math.pow(10, MONEY_EXP);

  function toMinor(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.round(v * MINOR);
  }
  function toMajor(minor) { return minor / MINOR; }

  /* Money on the wire is a decimal string in *major* units with exactly the
   * currency's number of places — "250.50", "750000". A JSON number is a 400,
   * and so is a string with more places than the currency has.
   *
   * Formatted from the integer rather than with String(n) or toFixed on the
   * float: String(45.33 * 1) is "45.330000000000005", which is rejected, and
   * toFixed would round a value that had already drifted. These digits came
   * out of an integer and go back into one, which is the whole point of
   * counting in minor units in the first place. Mirrors store.FormatMajor. */
  function formatMinor(minor) {
    if (MONEY_EXP === 0) return String(minor);
    var sign = minor < 0 ? '-' : '';
    var mag = Math.abs(minor);
    var frac = String(mag % MINOR);
    while (frac.length < MONEY_EXP) frac = '0' + frac;
    return sign + String(Math.floor(mag / MINOR)) + '.' + frac;
  }

  /* The other direction, and exact for the same reason: the digits go into an
   * integer before anything divides. Mirrors store.ParseMajor, except that a
   * value this cannot read is 0 rather than an error — the server is the one
   * that gets to refuse, and a figure that fails to arrive must not take the
   * page down with it. */
  function readMajor(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var str = String(v == null ? '' : v).trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(str)) return 0;
    var neg = str.charAt(0) === '-';
    if (neg || str.charAt(0) === '+') str = str.slice(1);
    var parts = str.split('.');
    var frac = (parts[1] || '').slice(0, MONEY_EXP);
    while (frac.length < MONEY_EXP) frac += '0';
    var minor = Number(parts[0] + frac);
    return toMajor(neg ? -minor : minor);
  }

  /* ---------- What somebody typed ----------
   * Every field that takes a figure used to be an <input type="number">,
   * which reads what was typed by the language of the browser's own menus,
   * not the page's and not the plan's. On an English-menu browser "45,50"
   * arrives as 4550, and on any browser at all "1.500.000" arrives as 1.5:
   * silently, with the field still showing what was typed and nothing marked
   * wrong. Both languages this page is written in group thousands with a
   * point, so the figure most people here type is the one that was read
   * wrong.
   *
   * So the text is read here instead, by shape wherever shape decides it: a
   * separator that repeats is grouping, the last of two different ones is the
   * decimal mark, and a currency with no decimals has no decimal mark to
   * find. `places` is what the field can carry (the currency's exponent,
   * three for a quantity, six for a rate), and it settles most of the rest:
   * "45,50" against two places is a decimal, and "12.7777" against three is a
   * decimal with one place too many, which is the column's business rather
   * than this one's.
   *
   * What is left over is one figure that is genuinely both: a lone separator
   * with exactly three digits behind it, where "1.500" is fifteen hundred to
   * a reader who groups with points and one and a half to a reader who does
   * not. That tie goes to the way the plan's own locale writes numbers, which
   * is configured once, is how every figure on the page is already spelled,
   * and is the same for everyone reading it. None of which is true of the
   * browser's menus.
   *
   * Answers null for text it cannot read, which is not 0: the caller keeps
   * the figure it had rather than storing a zero nobody typed.
   */
  var decimalMark = '';
  function localeDecimalMark() {
    // On first use rather than beside LOC, which is assigned further down
    // with the formatters: this belongs with the other readers.
    if (!decimalMark) {
      var m = null;
      try { m = (1.5).toLocaleString(LOC).match(/[.,]/); } catch (e) { m = null; }
      decimalMark = m ? m[0] : '.';
    }
    return decimalMark;
  }

  // Grouped the way a grouped figure is: a first group of one to three
  // digits, and every group after it of exactly three.
  function groupedWell(s, sep) {
    var parts = s.split(sep);
    if (!/^\d{1,3}$/.test(parts[0])) return false;
    for (var i = 1; i < parts.length; i += 1) {
      if (!/^\d{3}$/.test(parts[i])) return false;
    }
    return true;
  }

  function parseAmount(text, places) {
    // A space groups thousands in several countries and rides in with a
    // paste; the apostrophe does the same job in Switzerland.
    var s = String(text == null ? '' : text).replace(/[\s  '’]/g, '');
    if (s === '') return 0;
    var neg = s.charAt(0) === '-';
    if (neg || s.charAt(0) === '+') s = s.slice(1);
    if (!/^[\d.,]*\d[\d.,]*$/.test(s)) return null;

    var dots = s.split('.').length - 1;
    var commas = s.split(',').length - 1;
    var mark = '';                    // '' meaning every separator groups
    if (dots && commas) {
      mark = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    } else if (dots + commas === 1) {
      var sep = dots ? '.' : ',';
      var after = s.length - s.indexOf(sep) - 1;
      if (after === 0) mark = sep;    // half-typed, and it decides nothing
      else if (places === 0) mark = '';
      else if (after <= places) mark = sep;
      else if (after === 3 && groupedWell(s, sep)) mark = localeDecimalMark() === sep ? sep : '';
      else mark = sep;
    }

    var whole = mark ? s.slice(0, s.lastIndexOf(mark)) : s;
    var frac = mark ? s.slice(s.lastIndexOf(mark) + 1) : '';
    var group = mark ? (mark === '.' ? ',' : '.') : (dots ? '.' : ',');
    if (whole.indexOf(group) !== -1 && !groupedWell(whole, group)) return null;
    var digits = whole.split(group).join('');
    if (!/^\d*$/.test(digits) || !/^\d*$/.test(frac)) return null;
    var n = Number((digits || '0') + (frac ? '.' + frac : ''));
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }

  /* ------------------------------------------------------------------
   * PERSISTENCE ADAPTER
   * ------------------------------------------------------------------
   * Every read and write of planner data goes through Store. Nothing else in
   * this file touches localStorage. To move onto a shared backend, replace
   * the three methods below and leave the rest of the file alone.
   *
   *   Store.read()       -> what was saved, or null if nothing was yet
   *   Store.write(state) -> persist the whole state; false if it was refused
   *   Store.keep()       -> persist it again, because the merge base moved
   *
   * save() is debounced, so the write path is already async-shaped: that is
   * what lets the shared backend below hang off Store.write without touching
   * any of the ~28 call sites that mutate state.
   *
   * Two modes, decided once at startup by asking the origin whether it has a
   * database (see connect()):
   *
   *   no API — localStorage is the planner. One browser, one copy, no network
   *            after the probe. A self-hoster without Postgres, and `docker
   *            run` with no arguments, both land here and both work.
   *   API    — the server is the planner. localStorage stays as the cached
   *            copy that paints before the plan arrives, plus the handful of
   *            fields that have no column behind them.
   *
   * localStorage is written synchronously in both modes and first in both
   * modes. pagehide has no time to wait on a promise, and the whole point of
   * a deferred write is that the round trip is not on the interaction path.
   *
   * With an API there is a second thing worth keeping: the shadow, the version
   * of every row the server last confirmed. It goes under the same key and in
   * the same setItem as the state, never beside it under a key of its own —
   * two writes are two moments, and a state paired on the next load with a
   * base another tab wrote differs from it in ways neither of them edited.
   * ------------------------------------------------------------------ */
  // Whether the last write got through. A browser that refuses site data for
  // the origin throws on every setItem, and with no database that write is the
  // planner: swallowing it left the page looking saved and keeping nothing.
  // See reportStorage().
  var storageOk = true;

  var Store = {
    key: STORAGE_KEY,
    read: function () {
      try {
        var raw = localStorage.getItem(this.key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    },
    write: function (s) {
      var kept = this.put(s);
      // A no-op until the probe has found an API, so the local-only
      // deployment never touches the network again after it.
      Sync.push();
      return kept;
    },
    // The base moved with nobody typing: a write was confirmed, or a plan was
    // merged. Kept at once rather than at the next save, because the state and
    // the base have to be a pair — a page that came back holding a row the
    // base does not know would post it a second time, and a base holding a row
    // the state does not would delete it.
    keep: function () {
      if (shadow) this.put(state);
    },
    put: function (s) {
      // The base travels with the state or not at all: with no database there
      // is no base, and a bare state is also what every save before this one
      // looks like, which Store.read has to go on accepting.
      var value = s;
      if (shadow) {
        value = { state: s, shadow: shadow, idMap: idMap, createKeys: createKeys, createBodies: createBodies };
        // Only where the page was not told whose evening this is, so every
        // other deployment goes on writing exactly the value it always has.
        // They are as much the plan as anything in it and go the same way:
        // this key is what Store.clear() takes away on a sign-out.
        if (eventDetails) value.event = eventDetails;
      }
      try {
        localStorage.setItem(this.key, JSON.stringify(value));
        storageOk = true;
      } catch (e) {
        storageOk = false;
      }
      return storageOk;
    },
    clear: function () {
      try { localStorage.removeItem(this.key); } catch (e) { /* storage unavailable */ }
    }
  };

  var state;
  // Whether this browser arrived holding a planner somebody actually built,
  // as opposed to a blank one or generated demo data. It is the difference
  // between "this is a cached copy of the server's plan" and "this is the only
  // copy in existence", and adopt() has to know which it is looking at.
  var hadSavedCopy = false;
  // The merge base the last page left behind, the ids it had adopted by then,
  // and the names and bodies it had given the creates it had not sent. All
  // four are installed further down, where the shadow they belong to is
  // declared; what matters here is that they are taken out of the same value
  // as the state, so they cannot be from different moments.
  var savedBase = null;
  var savedIdMap = null;
  var savedCreateKeys = null;
  var savedCreateBodies = null;
  try {
    var saved = Store.read();
    hadSavedCopy = saved !== null;
    if (saved && saved.state && saved.shadow) {
      savedBase = saved.shadow;
      savedIdMap = saved.idMap;
      savedCreateKeys = saved.createKeys;
      savedCreateBodies = saved.createBodies;
      // Before the first render, which is the whole reason they are kept:
      // the page paints this copy and only then asks anybody anything. See
      // useEventDetails.
      if (saved.event) useEventDetails(saved.event);
      saved = saved.state;
    }
    state = saved || (CONFIG.demoData ? demoState() : emptyState());
  } catch (e) {
    state = emptyState();
  }

  /* Where a budget line sits, for a row saved before the order was a field of
   * its own, which is every line any browser is holding as this release
   * arrives and every line in a file exported by one.
   *
   * The base is asked first and the list second, and it matters which: the
   * base holds the number the server gave the row, and numbering a row the
   * server put at 7 by where it sits in a list two deletions shorter is a move
   * of somebody else's line, made by a page nobody has touched. A row the base
   * has never heard of has only where it sits, which is also the order it was
   * drawn in and therefore the right answer for it.
   */
  function positionFor(id, at) {
    var known = savedBase && savedBase.budgetItems ? savedBase.budgetItems[id] : null;
    return known && known.row && typeof known.row.position === 'number' ? known.row.position : at;
  }

  /* Normalise anything missing or malformed, whether from an older save or a
   * hand-edited import. A function rather than the run-once block this used to
   * be, because the import is the other way in and had grown a shorter repair
   * of its own beside it. The two had drifted, and the drift was not cosmetic:
   * a row with no id is drawn like every other row and skipped by everything
   * that syncs, so an imported one reaches nobody and is replaced by the
   * server's plan at the next load. One rule, one place, both ways in.
   */
  function normalise(s) {
    var base = emptyState();
    if (!Array.isArray(s.budgetItems)) s.budgetItems = [];
    if (!Array.isArray(s.tasks)) s.tasks = [];
    if (!Array.isArray(s.sponsors)) s.sponsors = [];
    if (!Array.isArray(s.notes)) s.notes = [];
    if (typeof s.ceiling !== 'number') s.ceiling = base.ceiling;
    if (typeof s.inflationPct !== 'number') s.inflationPct = 0;
    // `eurRate` is what this field was called before the currency became a
    // setting. No released build has ever written it, so it is here for a file
    // kept by hand from a copy that predates the name.
    if (typeof s.fxRate !== 'number') s.fxRate = Number(s.eurRate) || 0;
    if (typeof s.splitEvenly !== 'boolean') s.splitEvenly = false;
    if (typeof s.sponsorsEnabled !== 'boolean') s.sponsorsEnabled = true;
    if (typeof s.reopened !== 'boolean') s.reopened = false;
    if (!Array.isArray(s.colWidths) || s.colWidths.length !== DEFAULT_COL_WIDTHS.length) {
      s.colWidths = DEFAULT_COL_WIDTHS.slice();
    } else if (s.colWidths.join() === '230,140,70,135,110,135,135,245,40') {
      // The defaults up to 1.3.0, which nobody chose: a planner carrying them
      // to the character has never had a column edge dragged. Paid is wider
      // now because it holds the currency, and a planner that kept the old
      // figure would show a cut one instead. Anybody who moved even one edge
      // keeps all nine, which is why this is an exact match rather than a
      // column-by-column one.
      s.colWidths = DEFAULT_COL_WIDTHS.slice();
    }
    if (!s.rowHeights || typeof s.rowHeights !== 'object') s.rowHeights = {};
    // Sponsors first: the attribution filter below keeps the ids they have by
    // then, and one minted after it would have every line stripped off it.
    s.sponsors.forEach(function (sp) { if (!sp.id) sp.id = uid('s'); });
    s.tasks.forEach(function (k) {
      if (!k.id) k.id = uid('t');
      if (typeof k.ownerUserId !== 'string') k.ownerUserId = k.ownerUserId ? String(k.ownerUserId) : '';
    });
    s.budgetItems.forEach(function (i, at) {
      if (!i.id) i.id = uid('b');
      if (typeof i.position !== 'number') i.position = positionFor(i.id, at);
      if (!Array.isArray(i.sponsors)) i.sponsors = [];
      i.sponsors = i.sponsors.filter(function (id) {
        return s.sponsors.some(function (sp) { return sp.id === id; });
      });
    });
    s.notes.forEach(function (n) { if (!n.id) n.id = uid('n'); });
    return s;
  }

  state = normalise(state);

  // The planner exactly as this page found it, before anybody touched it. When
  // the plan arrives late — after a sign-in, on a tab reopened a week on — this
  // is the only record of what the copy on screen looked like before the edits
  // made to it, which is what tells an edit apart from a copy that is merely
  // old. See adopt().
  var loaded = JSON.parse(JSON.stringify(state));

  /* ==================================================================
   * THE SHARED BACKEND
   * ==================================================================
   * Everything from here to "Saving" is the API half of Store. It is inert
   * until connect() finds a database, and it never reshapes `state` — the
   * page renders from the same object either way, which is what keeps the
   * export, the import and every render path mode-agnostic.
   *
   * The model is a shadow: a private copy of every row as the server last
   * confirmed it. A write is the difference between `state` and the shadow,
   * which is how 28 mutation sites that say nothing about what they changed
   * still turn into per-field PATCHes carrying a revision. It also makes the
   * retry free — a write that fails simply does not advance the shadow, so
   * the next pass computes the same difference again.
   * ================================================================== */

  var API_BASE = '/api/v1';

  var apiMode = false;     // the origin answered /plan: there is a database
  var dirty = false;       // something was edited before the plan arrived
  var shadow = null;       // rows as the server last confirmed them (restored below)
  var idMap = {};          // this browser's optimistic ids -> the server's uuids
  var createKeys = {};     // and the uuid each unsent create names itself by
  // The row each unsent create posted the first time, which is the row the
  // server holds if that POST committed and its answer was lost. Kept apart
  // from `state`, which is the row as it stands now: the difference between
  // the two is exactly what somebody typed while the answer was not arriving,
  // and sendCreate needs both to tell it from somebody else's write.
  var createBodies = {};
  var blocked = {};        // writes the server refused, parked until they change
  // Which refusal the parked writes are under, for the notice that stands
  // while any of them do. The last one wins: the message is about a browser
  // holding work the server will not take, not about one particular row.
  var parkedNote = 'd.refused';

  // Backoff for a write that got no answer. Doubling from a second, capped,
  // because the common cause is a tunnel or a train and neither is helped by
  // hammering.
  var RETRY_BASE_MS = 1000;
  var RETRY_MAX_MS = 30000;
  // One failed write is a blip. Two in a row is worth telling somebody about,
  // because from here on their edits exist in one browser only.
  var FAILURES_BEFORE_NOTICE = 2;
  // A ceiling on reconcile-and-retry rounds inside one attempt. The three-way
  // merge below terminates on its own, so reaching this means somebody else is
  // rewriting the same rows about as fast as we are. It books a retry rather
  // than reporting success: stopping with work still queued and saying nothing
  // is exactly the silent loss the retry exists to prevent.
  var MAX_PASSES = 8;

  /* ---------- Fields ----------
   * Each field knows three things: how to compare it (canon), how to put it on
   * the wire, and how to read one off it. Comparison is on the canonical form
   * rather than the raw value so that 45.3 and "45.30" are the same money and
   * two sponsor lists in different orders are the same attribution.
   */
  function textField(name) {
    return {
      name: name,
      canon: function (r) { return String(r[name] == null ? '' : r[name]); },
      wire: function (r) { return String(r[name] == null ? '' : r[name]); },
      read: function (v) { return v == null ? '' : String(v); },
      copy: function (v) { return v; }
    };
  }
  function moneyField(name) {
    return {
      name: name,
      canon: function (r) { return toMinor(r[name]); },
      wire: function (r) { return formatMinor(toMinor(r[name])); },
      read: function (v) { return readMajor(v); },
      copy: function (v) { return v; }
    };
  }
  function numberField(name) {
    return {
      name: name,
      canon: function (r) { return Number(r[name]) || 0; },
      wire: function (r) { return Number(r[name]) || 0; },
      read: function (v) { return Number(v) || 0; },
      copy: function (v) { return v; }
    };
  }
  /* A quantity, held to the column that stores it.
   *
   * `numeric(12,3)` keeps three decimals, and the server refuses a fourth
   * rather than rounding it away: a figure it rounded would come back as one
   * this page never sent, and the difference between them is one no further
   * write can close. That refusal parks the whole row until something in it
   * changes, so a third of a case divided out by hand (0.3333) costs the
   * line its create and everything typed on it, not merely the decimal.
   *
   * So the rounding happens here instead, the way money's does: canon, wire
   * and the cell that writes the figure all hold the same rounded value, and
   * the difference converges rather than going again on every pass.
   */
  var QTY_SCALE = 1000;
  var QTY_LIMIT = 999999999.999;
  function toQty(v) {
    var n = Number(v) || 0;
    if (n > QTY_LIMIT) n = QTY_LIMIT;
    if (n < -QTY_LIMIT) n = -QTY_LIMIT;
    // Exact over the whole range: under the bound above, n * 1000 is below
    // 2^53, so the product of a quantity the column can hold is the integer
    // itself. The two settings rates are bounded the same way and are not:
    // maxFxRate times its scale is past 2^53, which is why the server counts
    // their decimals instead of multiplying.
    return Math.round(n * QTY_SCALE) / QTY_SCALE;
  }
  function qtyField(name) {
    return {
      name: name,
      canon: function (r) { return toQty(r[name]); },
      wire: function (r) { return toQty(r[name]); },
      read: function (v) { return toQty(v); },
      copy: function (v) { return v; }
    };
  }
  function boolField(name) {
    return {
      name: name,
      canon: function (r) { return !!r[name]; },
      wire: function (r) { return !!r[name]; },
      read: function (v) { return !!v; },
      copy: function (v) { return v; }
    };
  }
  // A plain calendar date, never an instant: the column is a `date` and the
  // API wants "2030-01-15". An empty field goes as null rather than "", which
  // is not a date and is a 400.
  function dateField(name) {
    return {
      name: name,
      canon: function (r) { return r[name] || ''; },
      wire: function (r) { return r[name] || null; },
      read: function (v) { return v == null ? '' : String(v); },
      copy: function (v) { return v; }
    };
  }
  // A nullable foreign-key UUID, stored as '' in local state and null on the wire.
  function nullableIdField(name) {
    return {
      name: name,
      canon: function (r) { return r[name] || ''; },
      wire: function (r) { return r[name] || null; },
      read: function (v) { return v == null ? '' : String(v); },
      copy: function (v) { return v; }
    };
  }

  // A list of ids, order-insensitive, read through the optimistic-id map so a
  // row still holding a local sponsor id compares equal to the shadow entry
  // that already holds the server's uuid for it.
  function idsField(name) {
    function ids(v) { return (v || []).map(mapId); }
    return {
      name: name,
      canon: function (r) { return ids(r[name]).sort().join(','); },
      wire: function (r) { return ids(r[name]); },
      read: function (v) { return Array.isArray(v) ? v.slice() : []; },
      copy: function (v) { return (v || []).slice(); },
      // The one conflict a per-field merge can settle without discarding
      // either side. A list of ids is a set, not a value: theirs, plus what
      // was ticked here, less what was unticked here. Two people each naming
      // a payer for one line is what the picker is for, and neither of them
      // untagged the other's name.
      merge: function (base, mine, theirs) {
        var was = ids(base), now = ids(mine);
        var out = ids(theirs);
        now.forEach(function (id) {
          if (was.indexOf(id) === -1 && out.indexOf(id) === -1) out.push(id);
        });
        return out.filter(function (id) { return now.indexOf(id) !== -1 || was.indexOf(id) === -1; });
      }
    };
  }

  function mapId(id) {
    return Object.prototype.hasOwnProperty.call(idMap, id) ? idMap[id] : id;
  }

  /* ---------- Collections ----------
   * The order matters and is the send order: a budget line tagged with a
   * sponsor that was added in the same debounce window has to reach a server
   * that already knows that sponsor, or the attribution is a foreign key
   * violation and the whole line is a 400.
   *
   * `phases` and `programme` are in the plan and are not here. This page has
   * no interface for either, and a client must not delete rows it cannot draw.
   *
   * `entity` is the third name each of these has: the table, which is the word
   * the change feed speaks. Written down beside the other two rather than
   * derived, because `budget_items` -> `budget-items` -> `budgetItems` is three
   * spellings of one thing and a rule that converts between them is a rule to
   * get wrong.
   */
  var COLLECTIONS = [
    {
      key: 'sponsors', route: 'sponsors', entity: 'sponsors', container: 'sponsorGrid',
      fields: [textField('code'), textField('name')],
      render: function () { renderSponsors(); renderBudgetTable(); renderSplit(); }
    },
    {
      key: 'budgetItems', route: 'budget-items', entity: 'budget_items', container: 'budgetBody',
      // `position` is a field here and nowhere else, because this is the one
      // table with an interface for it. A field is all it takes: moving a line
      // is then a patch of one number that merges, carries a revision and
      // reaches the next person exactly as a price does.
      fields: [
        textField('item'), moneyField('unit'), qtyField('qty'),
        moneyField('paid'), textField('note'), idsField('sponsors'),
        textField('vendor'), dateField('lockBy'), numberField('position')
      ],
      render: function () { renderBudgetTable(); renderBudgetTotals(); renderOverview(); }
    },
    {
      key: 'tasks', route: 'tasks', entity: 'tasks', container: 'tasksBody',
      fields: [textField('name'), textField('owner'), nullableIdField('ownerUserId'), dateField('due'), textField('status')],
      render: function () { renderTasksTable(); renderOverview(); }
    },
    {
      key: 'notes', route: 'notes', entity: 'notes', container: 'watchList',
      fields: [textField('text')],
      render: function () { renderNotes(); }
    }
  ];

  /* The plan-wide knobs. A singleton: one row behind a boolean primary key,
   * so there is no id in its URL, nothing to POST and nothing to DELETE. The
   * fields sit at the top of `state` rather than in a row of their own, which
   * is why this descriptor is not in the list above — everything else about
   * it, revision included, is the same. */
  var SETTINGS = {
    key: 'settings', route: 'settings', entity: 'settings', singleton: true, container: 'panel-budget',
    fields: [
      moneyField('ceiling'), numberField('inflationPct'),
      numberField('fxRate'), boolField('splitEvenly'), boolField('sponsorsEnabled')
    ],
    render: function () {
      renderSettingsInputs();
      applySponsorsVisibility();
      applyColWidths();
      renderBudgetTotals();
      renderOverview();
      emitV2Rendered('budget');
    }
  };

  // Table name -> the descriptor that draws it, for reading the change feed.
  var BY_ENTITY = { settings: SETTINGS };
  COLLECTIONS.forEach(function (c) { BY_ENTITY[c.entity] = c; });

  function fieldNamed(coll, name) {
    for (var i = 0; i < coll.fields.length; i++) {
      if (coll.fields[i].name === name) return coll.fields[i];
    }
    return null;
  }

  function findRow(list, id) {
    for (var i = 0; i < (list || []).length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  // Removal by identity rather than by index. A remote change can add or take
  // away rows above this one, and a rebuild of the table is held off while
  // somebody is typing in it — so the position a row had when its controls were
  // drawn is not the position it has when one of them is pressed.
  function dropRow(list, row) {
    var i = list.indexOf(row);
    if (i !== -1) list.splice(i, 1);
  }

  /* The order the server reads a collection in, which is `position, id`.
   *
   * The page has to sort for itself after a merge: a row somebody else added
   * arrives on the end of the list whatever its number says, and a row
   * somebody else moved is a number that changed under a list that did not.
   * The tie-break is the server's own rather than array order, because two
   * rows can hold the same position (the column has no unique constraint, and
   * a row created through the API without one sits at 0), and two browsers
   * drawing that pair in different orders is two people reading a different
   * ledger.
   *
   * Answers whether anything actually moved, so that a merge which changed no
   * order does not rebuild a table somebody is reading.
   */
  function sortByPosition(list) {
    var was = list.slice();
    list.sort(function (a, b) {
      var d = (Number(a.position) || 0) - (Number(b.position) || 0);
      if (d) return d;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return was.some(function (r, at) { return r !== list[at]; });
  }

  /* ---------- Wire <-> page ---------- */

  function rowFromWire(coll, w) {
    var row = {};
    if (w && w.id) row.id = w.id;
    if (w && typeof w.position === 'number') row.position = w.position;
    coll.fields.forEach(function (f) { row[f.name] = f.read(w ? w[f.name] : null); });
    return row;
  }

  function cloneRow(coll, row) {
    var out = { id: row.id, position: row.position };
    coll.fields.forEach(function (f) { out[f.name] = f.copy(row[f.name]); });
    return out;
  }

  /* Every row in the plan becomes a row on the page, including the child rows
   * of a broken-down quote. This page has no notion of a parent and a
   * breakdown, so a plan that holds rows with a parentId — which only a
   * client writing to the API directly can create — reads its headline
   * figures high, because the parent and its children are both counted.
   *
   * cmd/soiree-import does not produce that. It folds a breakdown's amounts
   * into the parent, summarises the rows in the parent's note, and nests them
   * under a `children` key that the import below never reads.
   *
   * Do not fix the first case by filtering parentId out here. The shadow
   * would still hold those rows, so the very next difference would be a DELETE
   * for every child in the breakdown, and they would be destroyed by the act
   * of looking at them. Teaching the page about parents is the fix, and it is
   * a change to the page rather than to this function. */
  function stateFromPlan(plan) {
    var s = emptyState();
    var wire = plan.settings || {};
    SETTINGS.fields.forEach(function (f) { s[f.name] = f.read(wire[f.name]); });
    COLLECTIONS.forEach(function (c) {
      s[c.key] = (plan[c.key] || []).map(function (w) { return rowFromWire(c, w); });
    });
    return s;
  }

  function shadowFromPlan(plan) {
    var wire = plan.settings || {};
    var sh = { settings: { row: rowFromWire(SETTINGS, wire), revision: Number(wire.revision) || 0 } };
    COLLECTIONS.forEach(function (c) {
      var byId = {};
      (plan[c.key] || []).forEach(function (w) {
        if (!w || !w.id) return;
        byId[w.id] = { row: rowFromWire(c, w), revision: Number(w.revision) || 0 };
      });
      sh[c.key] = byId;
    });
    return sh;
  }

  // A server id is a uuid; one minted here is a letter and seven characters of
  // base 36 (see uid), until adoptServerId() renames it when the create is
  // answered.
  var SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // The stand-in shadow adopt() merges against. The revisions are never read:
  // applyPlan() replaces every entry with the plan's own before it returns.
  function shadowFromLoaded() {
    var sh = { settings: { row: loaded, revision: 0 } };
    COLLECTIONS.forEach(function (c) {
      var byId = {};
      (loaded[c.key] || []).forEach(function (r) {
        if (r && r.id && SERVER_ID.test(r.id)) byId[r.id] = { row: cloneRow(c, r), revision: 0 };
      });
      sh[c.key] = byId;
    });
    return sh;
  }

  /* The real one, as the last page left it.
   *
   * A base that outlives the page is the whole of what tells an unsent edit
   * apart from a copy that is merely old. Without one `dirty` is false on the
   * next load, adopt() replaces the cached copy with the plan, and whatever
   * had not reached the server goes with it — after a status line that said it
   * was safe in this browser.
   *
   * Taken whole or not at all. A collection missing from it would read as
   * "somebody else added every row in that collection", which is a worse
   * answer than falling back to the copy as it was loaded.
   */
  function baseFromStored(v) {
    if (!v || !v.settings || !v.settings.row) return null;
    var whole = COLLECTIONS.every(function (c) {
      return v[c.key] && typeof v[c.key] === 'object';
    });
    return whole ? v : null;
  }

  // Installed before anything can save, so that a keystroke landing before the
  // plan does writes the base back out rather than dropping it.
  shadow = baseFromStored(savedBase);
  if (shadow && savedIdMap) idMap = savedIdMap;
  if (shadow && savedCreateKeys) createKeys = savedCreateKeys;
  if (shadow && savedCreateBodies) createBodies = savedCreateBodies;

  // The server's answer to a write is the row as it now stands, so it is also
  // the new agreed version. Stored as its own object: a shadow that shared
  // references with `state` would diff to nothing forever, because every edit
  // site mutates its row in place.
  function shadowPut(coll, wireRow) {
    var entry = { row: rowFromWire(coll, wireRow), revision: Number(wireRow.revision) || 0 };
    if (coll.singleton) shadow.settings = entry;
    else shadow[coll.key][wireRow.id] = entry;
    // With the state it belongs to, at the moment they agree. A create that
    // landed is the case that cannot wait for the next keystroke: the row is
    // now in both under the server's id, and a page that came back holding
    // only the state would post it all over again.
    Store.keep();
  }

  function shadowEntry(coll, id) {
    return coll.singleton ? shadow.settings : shadow[coll.key][id];
  }

  function liveRow(coll, id) {
    return coll.singleton ? state : findRow(state[coll.key], id);
  }

  /* ---------- The difference ---------- */

  function changedFields(coll, row, base) {
    var out = [];
    coll.fields.forEach(function (f) {
      if (f.canon(row) !== f.canon(base)) out.push(f.name);
    });
    return out;
  }

  function opKey(op) { return op.coll.key + ':' + op.id + ':' + op.kind; }

  // What a refused write looked like, so that repeating it is recognisable and
  // changing it afterwards is too.
  function opSignature(op) {
    if (op.kind === 'delete') return 'delete';
    var row = liveRow(op.coll, op.id);
    if (!row) return 'gone';
    return op.coll.fields.map(function (f) { return String(f.canon(row)); }).join('');
  }

  // Every difference between the page and the shadow, parked or not. Split
  // out from planOps because the two answers below are the same list read
  // under opposite tests, and a park that is not one of these differences is
  // a write nothing can make again.
  function pendingOps() {
    var creates = [], updates = [], deletes = [];

    COLLECTIONS.forEach(function (c) {
      var present = {};
      (state[c.key] || []).forEach(function (row) {
        if (!row || !row.id) return;
        present[row.id] = true;
        var known = shadow[c.key][row.id];
        if (!known) {
          creates.push({ kind: 'create', coll: c, id: row.id });
          return;
        }
        var changed = changedFields(c, row, known.row);
        if (changed.length) updates.push({ kind: 'update', coll: c, id: row.id, fields: changed });
      });
      // A row the shadow has and the page does not was removed here. There is
      // no third possibility: adopt() guarantees the page starts holding every
      // row the server had, so "absent" can only mean "deleted", never "not
      // fetched yet".
      Object.keys(shadow[c.key]).forEach(function (id) {
        if (!present[id]) deletes.push({ kind: 'delete', coll: c, id: id });
      });
    });

    var settings = changedFields(SETTINGS, state, shadow.settings.row);
    if (settings.length) {
      updates.push({ kind: 'update', coll: SETTINGS, id: null, fields: settings });
    }

    return creates.concat(updates).concat(deletes);
  }

  function planOps() {
    return pendingOps().filter(function (op) {
      return blocked[opKey(op)] !== opSignature(op);
    });
  }

  // POST does not allocate one, and an omitted position is 0 — which puts
  // every new row at the top of the list, in the order they were typed.
  function nextPosition(coll) {
    var max = -1;
    Object.keys(shadow[coll.key]).forEach(function (id) {
      var p = shadow[coll.key][id].row.position;
      if (typeof p === 'number' && p > max) max = p;
    });
    return max + 1;
  }

  /* ---------- Requests ----------
   * Never rejects: a refusal and an unreachable origin are both answers this
   * has to act on, and only one of them is worth retrying. status 0 is "no
   * answer at all".
   */
  function api(method, path, body) {
    var init = {
      method: method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      // Only while the page is going away, where a normal request is killed
      // with the document and the last edit before a tab closes never lands.
      // Read per request rather than latched, so a page that comes back does
      // not keep spending the keepalive budget.
      keepalive: document.visibilityState === 'hidden'
    };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(API_BASE + path, init).then(function (res) {
      if (res.status === 204) return { status: 204, body: null };
      return res.text().then(function (txt) {
        var parsed = null;
        try { parsed = txt ? JSON.parse(txt) : null; } catch (e) { parsed = null; }
        return { status: res.status, body: parsed };
      });
    }, function () {
      return { status: 0, body: null };
    });
  }

  /* ---------- Writes ---------- */

  /* A create names the row it is creating, with a uuid of this browser's own.
   *
   * Nothing here can tell an answer that never arrived from a request that
   * never went, so a POST whose answer is lost on the way back is sent again.
   * Unnamed, the second one is a second budget line to the server, and the
   * same cost is then in every total twice with nothing saying so. Named, the
   * repeat is recognised and answered with the row already stored.
   *
   * Not the row's own id, which stays the one uid() minted. The shape of an id
   * is read in two places as "the server has this row": the stand-in shadow a
   * dirty reload merges against, and the gate on attaching a file to a line. A
   * uuid on a row that has never been sent would make that reload read it as a
   * row somebody else deleted and drop it, which turns a duplicate anybody can
   * see into work nobody can get back.
   */
  function createKeyFor(id) {
    if (createKeys[id]) return createKeys[id];
    createKeys[id] = uuidV4();
    // Kept before the request goes rather than after its answer, because the
    // answer is the thing that may not come: the retry that needs this name
    // may be on the other side of a reload.
    Store.keep();
    return createKeys[id];
  }

  // A version 4 uuid. getRandomValues rather than crypto.randomUUID(), which
  // exists only in a secure context and this page is served over plain http on
  // a LAN as well; Math.random for a browser with neither, since a name only
  // has to be unlikely to meet another row in one plan.
  function uuidV4() {
    var bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var out = '';
    for (var j = 0; j < 16; j++) {
      out += (bytes[j] + 0x100).toString(16).slice(1);
      if (j === 3 || j === 5 || j === 7 || j === 9) out += '-';
    }
    return out;
  }

  function sendCreate(op) {
    var c = op.coll;
    var row = liveRow(c, op.id);
    // Added and removed again inside one debounce window: it never existed on
    // the server, so there is nothing to create and nothing to delete either.
    if (!row) {
      delete createKeys[op.id];
      delete createBodies[op.id];
      return Promise.resolve(true);
    }

    // The row as it stands now, and that is what goes on the wire every time.
    // Freezing it would be the shorter way to the base kept below, and it
    // would strand every create the server refuses: planOps lets a parked
    // write go again once the row changes (opSignature), and a body that
    // could not change would carry the refused values up again for ever.
    var body = {};
    c.fields.forEach(function (f) { body[f.name] = f.wire(row); });
    // A collection that draws its own order carries `position` as a field, so
    // the row's own number is already in the body above and asking for one
    // here would put the row somewhere else than where it was added. The rest
    // have no interface for it and need the end of the list.
    if (!fieldNamed(c, 'position')) body.position = nextPosition(c);
    body.id = createKeyFor(op.id);

    // The row as it was posted the first time, kept because a retry's body
    // cannot stand in for it: anything typed since is already in that one.
    var posted = createBodies[op.id];
    if (!posted) {
      posted = createBodies[op.id] = body;
      // Kept before the request goes, for the reason createKeyFor keeps the
      // name: the retry that needs it may be on the other side of a reload.
      Store.keep();
    }

    return api('POST', '/' + c.route, body).then(function (res) {
      // 200 is this same create answered a second time: the first attempt
      // committed and its answer was lost, so what comes back is the row as
      // stored rather than a second one.
      //
      // Whether the row as stored is still the row this browser posted is its
      // revision. At 1 nobody has written it since, so the answer and the
      // first POST say the same thing, and anything typed here since is a
      // difference from both that goes up as the next pass's patch.
      //
      // Above 1 somebody else wrote the line while the answer was not
      // arriving, and taking their row as the agreed version is what makes
      // that difference dangerous: this browser's copy, untouched since it was
      // typed, becomes a difference against the revision that now stands, so
      // the patch that follows puts the values of a row nobody has looked at
      // since over theirs and cannot 409. It is the one place the resync gate
      // cannot cover, because this is the write pass. So their row is
      // reconciled against the row as posted, the way a 409 is: a field only
      // they changed stays theirs, a field changed here since goes again, and
      // they are told rather than quietly overwritten.
      if ((res.status === 201 || res.status === 200) && res.body && res.body.id) {
        adoptServerId(c, op.id, res.body.id);
        delete createKeys[op.id];
        delete createBodies[op.id];
        if (res.status === 200 && (Number(res.body.revision) || 0) > 1) {
          // The version both edits started from is the row as it was posted
          // the first time, since that is the one the server stored, so that
          // is what the merge is given as the agreed one. Not this attempt's
          // body: a correction typed while the answer was not arriving is in
          // that one already, and the merge would read it as nobody's change
          // and put the committed value back over it. Its revision is never
          // read: reconcile replaces it with the one that came back.
          shadow[c.key][res.body.id] = { row: rowFromWire(c, posted), revision: 0 };
          reconcile({ kind: 'update', coll: c, id: res.body.id, fields: [] }, res.body);
          // What shadowPut keeps for a create that landed, and for the same
          // reason: the row is in the state and the shadow under the server's
          // id, and a page that came back holding only the state would post it
          // all over again.
          Store.keep();
        } else {
          shadowPut(c, res.body);
        }
        return true;
      }
      return writeFailed(op, res);
    });
  }

  function sendUpdate(op) {
    var c = op.coll;
    var row = liveRow(c, op.id);
    var known = shadowEntry(c, op.id);
    if (!row || !known) return Promise.resolve(true);

    // Only the fields that actually differ, plus the revision they were read
    // at. Sending the whole row would overwrite every column somebody else
    // touched, which is the behaviour the revision exists to prevent.
    var body = { revision: known.revision };
    op.fields.forEach(function (name) {
      var f = fieldNamed(c, name);
      if (f) body[name] = f.wire(row);
    });

    var path = c.singleton ? '/' + c.route : '/' + c.route + '/' + op.id;
    return api('PATCH', path, body).then(function (res) {
      if (res.status === 200 && res.body) { shadowPut(c, res.body); return true; }
      return writeFailed(op, res);
    });
  }

  function sendDelete(op) {
    var c = op.coll;
    var known = shadowEntry(c, op.id);
    if (!known) return Promise.resolve(true);

    // The revision travels as a query parameter here rather than in a body,
    // which is the API's choice and not a detail worth papering over.
    return api('DELETE', '/' + c.route + '/' + op.id + '?revision=' + known.revision).then(function (res) {
      // Already gone is the outcome that was asked for.
      if (res.status === 204 || res.status === 404) {
        delete shadow[c.key][op.id];
        // The other half of the pair kept by shadowPut: gone from both, so a
        // page that came back cannot read it as a row somebody else added.
        Store.keep();
        return true;
      }
      if (res.status === 409 && res.body && res.body.current) {
        // Somebody edited the row this browser is removing. The removal is
        // still what its user asked for, so it goes again against the revision
        // that now stands — but they are told, because the edit that got
        // overtaken was not theirs. The retry is the next pass, not a
        // recursive call, so a row being edited continuously cannot spin here.
        known.revision = Number(res.body.current.revision) || known.revision;
        known.row = rowFromWire(c, res.body.current);
        flash(t('d.overtaken'));
        return true;
      }
      return writeFailed(op, res);
    });
  }

  function sendOp(op) {
    if (op.kind === 'create') return sendCreate(op);
    if (op.kind === 'update') return sendUpdate(op);
    return sendDelete(op);
  }

  // false stops the pass and books a retry; true carries on.
  function writeFailed(op, res) {
    if (res.status === 409 && res.body && res.body.current) {
      reconcile(op, res.body.current);
      return true;
    }
    if (res.status === 401) {
      // Not a refusal of this row — a refusal of this browser. Parking the row
      // would be exactly wrong: nothing about the edit needs to change for it
      // to be accepted, only who is asking, and a parked row stays parked
      // until it is edited again. So the pass stops, the shadow does not
      // advance, and the same difference goes up after the next sign-in.
      sessionLost();
      return false;
    }
    if (res.status >= 400 && res.status < 500) {
      // The server understood and said no. Sending the identical body again
      // would only produce the identical refusal, so this row is parked until
      // it changes. The edit is not lost — it is in `state`, on the screen and
      // in localStorage — and the person is told it has not left the browser.
      //
      // A 404 is the one answer that is not about the edit at all: somebody
      // else removed the line. The park still earns its place, because it
      // stops the identical write going again in the moment before the plan is
      // next read; but that read takes the row off this screen too, and there
      // is nowhere left to keep the work once the row it belongs to has no
      // server side. So the flash says the changes went with the line rather
      // than promising a copy the next read will drop.
      blocked[opKey(op)] = opSignature(op);
      parkedNote = res.status === 404 ? 'd.gone' : 'd.refused';
      flash(t(parkedNote), true);
      return true;
    }
    return false;
  }

  /* ---------- Conflicts ----------
   * A 409 means somebody else wrote this row between the revision we read and
   * the write we sent. Reconciling is a three-way merge against the shadow,
   * which is the version *both* edits started from:
   *
   *   field unchanged here  -> theirs is simply newer. Take it, on screen too.
   *   field changed here    -> keep ours. It goes again on the next pass.
   *   both changed it       -> a list of ids is a set and keeps both; anything
   *                            else keeps ours, and the person is told that
   *                            theirs is the value that went, rather than
   *                            being told both were kept.
   *
   * Either way the shadow becomes their row, so the retry carries only the
   * fields this person actually changed and the merge terminates — when there
   * is nothing left that differs, the next pass produces no write at all.
   *
   * What this must never do is what the obvious version does: set the shadow
   * to `current` and re-diff. `state` still holds the *old* value of the field
   * they changed, so the re-diff would send it back and quietly undo them.
   */
  function reconcile(op, current) {
    var c = op.coll;
    var row = liveRow(c, op.id);
    var known = shadowEntry(c, op.id);
    if (!row || !known) return;

    var base = known.row;
    var landed = rowFromWire(c, current);
    var tookTheirs = false;
    var replaced = false;

    c.fields.forEach(function (f) {
      var mine = f.canon(row);
      var agreed = f.canon(base);
      var theirs = f.canon(landed);
      if (mine === agreed) {
        if (theirs === mine) return;            // nobody changed it
        row[f.name] = f.copy(landed[f.name]);
        tookTheirs = true;
        return;
      }
      if (theirs === agreed || theirs === mine) return;  // edited here: ours wins, and goes again
      if (!f.merge) { replaced = true; return; }
      row[f.name] = f.merge(base[f.name], row[f.name], landed[f.name]);
      tookTheirs = true;
    });

    known.row = landed;
    known.revision = Number(current.revision) || known.revision;

    flash(t(replaced ? 'd.replaced' : 'd.merged'));
    if (tookTheirs) scheduleRefresh(c);
  }

  /* ---------- Optimistic ids ----------
   * The page makes an id the moment a row appears, because the row has to be
   * addressable before any round trip could have answered. The uuid the row is
   * stored under is the one the create named (see createKeyFor), and the page
   * learns it from the answer. Reconciling the two is a rename, everywhere the
   * old one was referred to — otherwise a budget line keeps pointing at a
   * sponsor id that only ever existed in this browser.
   */
  function adoptServerId(coll, localId, serverId) {
    if (!serverId || localId === serverId) return;
    idMap[localId] = serverId;

    // The answer is not always the first thing to bring the row here. A plan
    // read between the create committing and its answer arriving carries it
    // under the very id the create named, and applyPlan cannot tell that from
    // a row somebody else added, so it is already on the page. Renaming onto
    // it would leave one id held by two rows, and everything downstream reads
    // this list by id: the difference is computed from both and sent from
    // whichever comes first, so the other never comes to match and the pass
    // goes round again for as long as the page is open. The copy from the
    // plan is the row as it was when it committed, and the copy being renamed
    // carries whatever was typed since, so the plan's is the one to let go of
    // and the difference between them goes up as the patch that follows.
    var fromPlan = findRow(state[coll.key], serverId);
    if (fromPlan) dropRow(state[coll.key], fromPlan);

    var row = findRow(state[coll.key], localId);
    if (row) row.id = serverId;

    if (coll.key === 'budgetItems' && state.rowHeights &&
        Object.prototype.hasOwnProperty.call(state.rowHeights, localId)) {
      state.rowHeights[serverId] = state.rowHeights[localId];
      delete state.rowHeights[localId];
    }
    if (coll.key === 'sponsors') {
      state.budgetItems.forEach(function (i) {
        i.sponsors = (i.sponsors || []).map(mapId);
      });
    }

    // A row has left the page, so what it was drawn in is drawn again, once
    // the rename above has left the state agreeing with itself. The figures
    // belong to no caret and are always current, the way applyPlan has them;
    // the table waits for a caret that is inside it, which is what
    // scheduleRefresh is for.
    if (fromPlan) {
      scheduleRefresh(coll);
      renderBudgetTotals();
      renderOverview();
    }
  }

  /* ---------- Re-rendering from the network ----------
   * Rebuilding a table takes the caret with it. A reconcile that fires while
   * somebody is mid-word would move their cursor and detach the element they
   * are typing into, so a refresh of the table they are inside waits until
   * they are not.
   */
  var pendingRefresh = {};

  function scheduleRefresh(coll) {
    pendingRefresh[coll.key] = coll;
    applyRefresh();
  }

  function applyRefresh() {
    Object.keys(pendingRefresh).forEach(function (k) {
      var coll = pendingRefresh[k];
      var host = document.getElementById(coll.container);
      if (host && document.activeElement && host.contains(document.activeElement)) return;
      delete pendingRefresh[k];
      coll.render();
    });
  }

  // After the blur has settled, so activeElement is the element being moved to
  // rather than the one being left.
  document.addEventListener('focusout', function () { setTimeout(applyRefresh, 0); });

  /* ---------- The sync loop ----------
   * One pass at a time, strictly. That is what stops a row whose POST is in
   * flight from being posted a second time: the shadow only gains the row when
   * the 201 lands, and nothing else is computing a difference in the meantime.
   */
  var Sync = { queued: false, running: false, failures: 0, timer: null };

  // Bumped whenever a write pass begins or ends. It is how a plan fetched from
  // the live stream knows it was overtaken: a read that spans a pass may be
  // missing a row this browser has just created, or carrying a revision it has
  // just superseded, and merging either would undo work that did land.
  var passes = 0;

  Sync.push = function () {
    if (!apiMode) return;
    Sync.queued = true;
    Sync.run();
  };

  Sync.run = function () {
    if (!apiMode || sessionGone || Sync.running || Sync.timer || !Sync.queued) return;
    Sync.queued = false;
    Sync.running = true;
    passes++;
    drain(0).then(Sync.done, function () { Sync.done('retry'); });
  };

  Sync.done = function (outcome) {
    Sync.running = false;
    passes++;
    if (outcome === 'done') {
      if (Sync.failures >= FAILURES_BEFORE_NOTICE) flash(t('d.online'));
      Sync.failures = 0;
      // Everything that could be sent has been. A parked write is the one
      // thing that survives that: it is still on this screen and nowhere
      // else, and it will be until somebody changes the row. So it holds the
      // status line rather than being told once, in six seconds of small
      // grey text, and forgotten.
      setSticky(parkedKeys().length ? t(parkedNote) : '');
      if (Sync.queued) Sync.run();
      return;
    }

    // No session: there is nothing to wait out. A retry timer here would send
    // the same write into the same 401 every thirty seconds for as long as the
    // tab stays open, and a 401 is what the proxy's ban rule counts. The work
    // stays queued; signing in is what runs it.
    if (sessionGone) { Sync.queued = true; return; }

    // 'retry' and 'outrun' are different causes with the same consequence and
    // the same remedy, so they share a message: in both, edits this person has
    // made are not on the server, this browser is going to keep trying, and
    // nothing has been thrown away — the shadow did not advance, so the same
    // difference is still there to send when the wait is over.
    Sync.failures++;
    if (Sync.failures >= FAILURES_BEFORE_NOTICE) setSticky(t('d.offline'));
    Sync.queued = true;
    Sync.timer = setTimeout(function () {
      Sync.timer = null;
      Sync.run();
    }, Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, Sync.failures - 1)));
  };

  // One pass, then look again: a reconcile changes what there is to send, and
  // a delete that lost a race has a new revision to try.
  //
  //   'done'   — nothing left to send
  //   'retry'  — no answer from the origin
  //   'outrun' — still not settled after MAX_PASSES rounds of reconciling
  function drain(pass) {
    var ops = planOps();
    if (!ops.length) return Promise.resolve('done');
    if (pass >= MAX_PASSES) return Promise.resolve('outrun');
    return runOps(ops, 0).then(function (ok) {
      return ok ? drain(pass + 1) : 'retry';
    });
  }

  function runOps(ops, i) {
    if (i >= ops.length) return Promise.resolve(true);
    return sendOp(ops[i]).then(function (ok) {
      return ok ? runOps(ops, i + 1) : false;
    });
  }

  /* ---------- Finding the backend ----------
   * One request, once. A 404 is the answer for a deployment with no database
   * and it is final: those paths are never registered, so asking again would
   * only be a second 404. Anything else that is not an answer is asked again
   * for as long as the page is open, on the write loop's backoff. It used to be
   * four more tries and then silence, which left a page opened during an
   * outage, or from the service worker's cache with no network, a local-only
   * planner for the rest of its life: Sync.push() does nothing until a plan
   * has arrived, so every edit stayed in this browser and nothing said so.
   */
  // One at a time. Two things ask for a connection on an ordinary signed-in
  // load — the page starting, and auth.js reporting the session a moment later
  // — and the second arrives while the first is still in flight. Letting both
  // through fetched the whole plan twice on every load, which is the largest
  // request this page makes, to a server that may be 300 ms away. It was also
  // a race with a worse ending: both answers reach adopt(), the second resets
  // the shadow while the first one's POSTs are landing, and a planner being
  // carried up to an empty database is carried up twice.
  var connecting = false;
  // The wait before the next try, while there is one: what connectNow() cuts
  // short.
  var connectTimer = null;
  // The status line is saying the origin is away, and connect() put it there.
  var awayNotice = false;

  // Whether the copy this page painted from came from a server. A planner that
  // has only ever lived in this browser is told nothing about a server: with
  // no database there is none, and the 404 that would say so cannot arrive
  // while the origin is away.
  function loadedFromServer() {
    return COLLECTIONS.some(function (c) {
      return (loaded[c.key] || []).some(function (r) { return r && SERVER_ID.test(String(r.id)); });
    });
  }

  // For the two answers with no plan behind them, and so nothing left to be
  // out of touch with.
  function noLongerAway() {
    if (!awayNotice) return;
    awayNotice = false;
    setSticky('');
  }

  function connect(attempt) {
    if (typeof fetch !== 'function' || typeof Promise !== 'function') return;
    // A retry (attempt > 0) is the connection already in progress, not a
    // second one.
    if (attempt === 0) {
      // Still one at a time. But whoever asks while this one is waiting out a
      // backoff has just heard from the origin (auth.js, with a sign-in), so
      // the wait has nothing left to wait for.
      if (connecting) { connectNow(); return; }
      connecting = true;
    }
    api('GET', '/plan').then(function (res) {
      if (res.status === 200 && res.body) {
        connecting = false;
        announceAPI(true);
        // The notice is handed to the write loop rather than taken down here.
        // adopt() sends what was typed meanwhile, and Sync.done() is what
        // knows when "everything is saved" has become true. Until then the
        // changes still have not reached the server.
        if (awayNotice) Sync.failures = FAILURES_BEFORE_NOTICE;
        awayNotice = false;
        adopt(res.body);
        return;
      }
      // 404 is final: with no database those paths are never registered.
      // Reported here as well as on every write: this is the moment it becomes
      // true that nothing else is keeping the planner, and a person who typed
      // once and stopped would otherwise not be told until they typed again.
      if (res.status === 404) { connecting = false; noLongerAway(); announceAPI(false); reportStorage(); return; }
      // 401 is not "no API" — it is an API that wants a session. Falling back
      // to localStorage here would be the worst of both: edits would look
      // saved, live in this browser only, and never reach the plan everybody
      // else is reading. So hold, and connect for real once auth.js reports a
      // sign-in.
      if (res.status === 401) { connecting = false; noLongerAway(); announceAPI(true); return; }

      // No answer, or none that settles anything: a 5xx from a proxy with
      // nothing behind it, a captive portal's 200. Never the last try, and
      // `connecting` stays set so that a sign-in cannot start a second chain
      // beside this one. Said after the second failure in a row, as the write
      // loop does, because from here on edits exist in this browser only.
      awayNotice = attempt + 1 >= FAILURES_BEFORE_NOTICE && loadedFromServer();
      if (awayNotice) setSticky(t('d.offline'));
      connectTimer = setTimeout(function () {
        connectTimer = null;
        connect(attempt + 1);
      }, Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, attempt)));
    });
  }

  // Ask now instead of when the backoff comes round, and start the backoff
  // over. Only while a try is booked: with a request in flight the question is
  // already being asked, and with neither there is nothing to retry.
  function connectNow() {
    if (!connectTimer) return;
    clearTimeout(connectTimer);
    connectTimer = null;
    connect(1);
  }

  // The browser's own word that the network is back. It is a hint and not a
  // promise, which is why it only moves a try forward and never adds one.
  window.addEventListener('online', connectNow);

  /* Tell auth.js whether this deployment has an API at all.
   *
   * It has its own question to ask — whether anybody is signed in — and with
   * no database there is nobody to sign in as, so a second probe would be a
   * request whose answer is already known. Latched on window and announced as
   * an event, because auth.js may have finished loading either before or after
   * this resolves. */
  function announceAPI(available) {
    window.soiree = window.soiree || {};
    if (window.soiree.apiAvailable === available) return;
    window.soiree.apiAvailable = available;
    document.dispatchEvent(new CustomEvent('soiree:api', { detail: { available: available } }));
  }

  /* ---------- A session that ends while the page is open ----------
   * connect() above handles a 401 on the first request. This is every 401
   * after it: seven idle days, an admin disabling the account, a sign-out in
   * another tab. The page is mid-use when it happens, so three things are
   * already running that would each keep asking — the write loop, the resync
   * and the event stream — and each asks into the same refusal on a timer.
   *
   * That is not only wasted requests. The deployment this was written for has
   * a ban rule at the proxy that counts 401s per address, and one tab left
   * open over a week is enough of them to lock out a household.
   *
   * So: stop all three, say so, and keep every edit. Nothing here touches
   * `state` or the shadow, which is what makes signing back in free — the
   * difference is still there to send.
   */
  var sessionGone = false;

  // Stop asking. No event: this is also what an ordinary sign-out needs, and
  // auth.js already knows about that one because it caused it.
  function haltSync() {
    if (sessionGone) return false;
    sessionGone = true;
    closeLive();
    if (resyncTimer) { clearTimeout(resyncTimer); resyncTimer = null; }
    if (Sync.timer) { clearTimeout(Sync.timer); Sync.timer = null; }
    if (apiMode) setSticky(t('d.session'));
    return true;
  }

  // A request of ours was refused for want of a session. That is definitive —
  // the server has just said 401 to this browser's own cookie — so halt first,
  // and tell auth.js as a fact rather than as a question.
  function sessionLost() {
    if (haltSync()) doubtSession(true);
  }

  /* Ask auth.js to look again.
   *
   * It owns the question of who is signed in, and it answers on
   * `soiree:session` like any other change. Used directly by the one caller
   * that cannot know: an EventSource reports a refused connection as an error
   * with no status, so a closed stream may be a 401 or may be the subscriber
   * cap, and only one of those is a reason to stop.
   *
   * `definitive` is for the callers that do know. auth.js then acts on it at
   * once instead of asking the server to repeat itself. That second request
   * was a round trip nobody needed — 300 ms from the far side of the world —
   * and a second thing that could go missing: when it did, the status line
   * said "sign in again" and no sign-in screen ever opened. */
  function doubtSession(definitive) {
    document.dispatchEvent(new CustomEvent('soiree:session-check', {
      detail: { definitive: !!definitive }
    }));
  }

  /* ---------- Signing out ----------
   * The copy of the plan this browser keeps is what lets the page paint at
   * once and work offline. It is also a ledger of people's names against
   * money, in localStorage, on whatever computer somebody happened to use — so
   * signing out takes it away again.
   *
   * Only a sign-out somebody asked for. A session that merely ENDED leaves
   * everything where it is: that person is coming back, their unsent edits are
   * in that copy, and "what you changed is safe in this browser" is a promise
   * the sign-in screen has just made them.
   *
   * Which is also the hazard here, from the other side: signing out discards
   * whatever has not reached the server. So auth.js asks first, through
   * beforeSignOut() — the debounce is flushed, the write loop gets a few
   * seconds to finish, and what comes back is the number of changes that still
   * exist nowhere else. Anything above zero is put to the person as a
   * question rather than decided for them.
   */
  var forgotten = false;

  /* The writes the server refused and this browser has parked.
   *
   * Read from the same differences planOps filters, under exactly the test
   * planOps filters them by, because a key in `blocked` on its own says
   * nothing: the person does what the notice asks, the row changes, and the
   * write goes and is taken while the key it was parked under stays where it
   * is. What is parked is a write this page would still make and the server
   * has already refused in that form. A row edited since is not one, and
   * planOps counts it instead; a row gone from both the page and the shadow
   * produces no write at all, so nothing could ever clear its key and
   * counting it would speak of a change that exists nowhere.
   */
  function parkedKeys() {
    if (!apiMode || !shadow) return [];
    return pendingOps().filter(function (op) {
      return blocked[opKey(op)] === opSignature(op);
    }).map(opKey);
  }

  function unsentCount() {
    if (!apiMode || !shadow) return 0;
    // Waiting to be sent, plus refused by the server and parked: both are
    // edits that exist in this browser and nowhere else, and the two are the
    // halves this one list splits into.
    return pendingOps().length;
  }

  function beforeSignOut() {
    flushSave();
    if (!apiMode || sessionGone) return Promise.resolve(unsentCount());
    return new Promise(function (resolve) {
      var deadline = Date.now() + 4000;
      (function wait() {
        // Settled is either "nothing left to send" or "gave up for now": a
        // retry timer means the origin is not answering, and waiting out its
        // backoff would hold somebody at the door of a shared computer.
        var settled = !Sync.running && !saveTimer && (!Sync.queued || Sync.timer);
        if (settled || Date.now() > deadline) { resolve(unsentCount()); return; }
        setTimeout(wait, 100);
      })();
    });
  }

  function forgetPlan() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    Store.clear();

    // Column widths are how this person likes their table and say nothing
    // about anybody. Row heights are keyed by the ids of budget lines, so they
    // go with the lines.
    var widths = state.colWidths;
    state = emptyState();
    state.colWidths = widths;

    // Back to a page that has never met the server. The next sign-in then
    // takes connect() and adopt() — the plan as the server has it — rather
    // than a merge against a shadow of something this browser no longer holds.
    shadow = null;
    apiMode = false;
    dirty = false;
    hadSavedCopy = false;
    blocked = {};
    idMap = {};
    createKeys = {};
    createBodies = {};
    pendingRefresh = {};
    loaded = JSON.parse(JSON.stringify(state));
    Sync.queued = false;
    Sync.failures = 0;
    forgotten = true;
    // File names are as much the plan as anything in it.
    attachments = [];
    uploads = [];

    // Whose evening it was, where the page itself does not say. Back to the
    // shell everybody who has the URL is served; on every other deployment
    // that is the name already on the masthead, so nothing moves.
    useEventDetails(null);

    setSticky('');
    renderAll();
  }

  window.soiree = window.soiree || {};
  window.soiree.beforeSignOut = beforeSignOut;

  /* Another tab wrote the key, or removed it.
   *
   * Removed is a sign-out. This tab still holds the plan in memory and would
   * write it straight back the next time it saved or was closed, so it lets go
   * of it too, and asks auth.js to look at the session — which is gone.
   *
   * Written is another tab saving. With a database that settles itself: the
   * server is the planner and the stream says what changed. With none, the key
   * is the planner and each tab writes the whole of it, so what the other tab
   * saved is simply what there now is, and going on drawing the copy it
   * replaced is how work disappears without either tab saying anything.
   *
   * On the latched 404 only, and `apiMode` is not that question: it is also
   * false on a deployment that has an API before the first plan arrives,
   * during a 401 hold, and after a sign-out — and drawing another tab's cached
   * ledger is the wrong answer to every one of those.
   *
   * Not while this tab has a keystroke of its own inside the debounce, either:
   * that write is the newer one and is about to land.
   */
  window.addEventListener('storage', function (e) {
    if (!e || e.key !== STORAGE_KEY || forgotten) return;
    if (e.newValue === null) {
      if (apiMode) haltSync();
      forgetPlan();
      doubtSession();
      return;
    }
    if (!(window.soiree && window.soiree.apiAvailable === false) || saveTimer) return;
    var incoming;
    try { incoming = JSON.parse(e.newValue); } catch (err) { return; }
    if (!incoming || typeof incoming !== 'object') return;
    // A page that had a merge base wrote the state inside a wrapper, which no
    // local-only one does. Read the way Store.read has to read it anyway.
    if (incoming.state && incoming.shadow) incoming = incoming.state;
    state = normalise(incoming);
    loaded = JSON.parse(JSON.stringify(state));
    renderAll();
  });

  // The digest is pushed to active admins and to nobody else (the store's
  // NotifiablePushSubscriptions), so an offer made to anybody else is an offer
  // of something that will never arrive.
  var sessionRole = '';
  var plannerPeople = [];
  var peopleRequestId = 0;

  function loadPlannerPeople() {
    if (!sessionRole) {
      plannerPeople = [];
      return;
    }
    var reqId = ++peopleRequestId;
    fetch('/api/v1/people', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    }).then(function (r) {
      if (!r.ok) return null;
      return r.json();
    }).then(function (data) {
      if (reqId !== peopleRequestId || !data || !Array.isArray(data.people)) return;
      plannerPeople = data.people.slice();
      renderTasksTable();
    }).catch(function () {});
  }

  document.addEventListener('soiree:people-changed', function () {
    if (sessionRole) loadPlannerPeople();
  });

  document.addEventListener('soiree:session', function (e) {
    var signedIn = !!(e && e.detail && e.detail.signedIn);
    sessionRole = signedIn ? String(e.detail.role || '') : '';

    // Whose evening this is, on a deployment that keeps it off the page
    // anybody can fetch. Nothing is written here: this is a sign-in, so the
    // plan is about to arrive, and adopt() persists the pair it leaves behind
    // as it always has. A write from here would be one made at a moment
    // nothing else writes at, for a name.
    if (signedIn && e.detail.event && useEventDetails(e.detail.event)) renderAll();
    if (!signedIn) {
      plannerPeople = [];
      // Only once there is something to halt. Before the first plan arrives
      // this is the ordinary "nobody is signed in yet" and connect() is
      // already holding.
      if (apiMode) haltSync();
      if (e && e.detail && e.detail.reason === 'signout') forgetPlan();
      return;
    }

    loadPlannerPeople();

    // Back. Rows parked by a refusal are released, because who is asking is
    // exactly what changed: an editor signing in where a viewer was is a
    // different answer to the same 403. Anything still refused is parked
    // again on the pass that follows, with one notice rather than none.
    sessionGone = false;
    blocked = {};
    setSticky('');
    // Signing out is what raised this, so signing in is what lowers it. It
    // exists to stop a signed-out page writing its emptied planner back; a
    // signed-in page has a plan again, and one worth keeping.
    forgotten = false;

    // Never signed in on this page before: the ordinary first load.
    if (!apiMode) { connect(0); return; }

    // Signed in AGAIN, on a page that has been holding a plan — and for as
    // long as it was signed out, other people kept editing. That makes this a
    // merge and emphatically not adopt(), for the reason applyPlan() gives:
    // adopt() lets this browser's copy win. `dirty` has been true since the
    // first keystroke of this page's life, so adopt() would diff a copy that
    // may be a week stale against a fresh shadow and PATCH it over everyone —
    // at the current revision, so without so much as a 409 — and POST back
    // every row somebody deleted in the meantime.
    //
    // The shadow this page still holds is the version both sides started
    // from, which is exactly what the three-way merge wants: a field edited
    // here while signed out is kept and sent, everything else is theirs.
    openLive();
    scheduleResync();
  });

  /* Take the plan the origin sent.
   *
   * Normally the server is simply right and what is on screen is a cached
   * copy of it. Two cases are not normal, and in both the answer is to keep
   * what this browser is holding and send it up instead:
   *
   *   1. Something was typed between the cached copy painting and the plan
   *      arriving. Discarding those keystrokes because a request happened to
   *      land after them is not a defensible reason to lose them.
   *   2. This browser is holding a planner somebody built, and the server has
   *      never held one. That is the database being added to a deployment that
   *      was running without one — and replacing that planner with an empty
   *      plan destroys the only copy of it, on the first load, with no warning.
   *
   * The second is deliberately narrow: only a planner that was actually saved
   * (not a blank one, and not generated demo data), only against a plan with
   * nothing in it at all, and only where those rows may be the only copy of
   * themselves. An empty plan does not say that by itself. Somebody may have
   * emptied it, or the purge that ends the event may have, and pouring a
   * cached copy into that one puts back rows that were deleted on purpose,
   * minutes later, under the name of whoever opened the page next. Two things
   * do say it: `pristine`, the server's answer to whether the plan has ever
   * been written to, and a browser with no base, which has never held a row
   * the server confirmed.
   *
   * Either is enough, because the costs stay as lopsided as they were. Seeding
   * where it was not wanted produces every row twice, which is visible, fixable
   * by hand, and recoverable from the server's own append-only history. Not
   * seeding where this browser held the only copy destroys it, which is none of
   * those things.
   */
  function adopt(plan) {
    takeAttachments(plan);

    // What the last page left unsent, if it left anything. `dirty` is a fact
    // about this page alone — the first keystroke since it painted sets it —
    // and an edit that never reached the server is exactly as unsent after a
    // reload as it was before one. Asked before the base is replaced, because
    // the base is what those edits are a difference from.
    var base = shadow;
    var carried = base ? planOps().length : 0;
    if (carried) {
      dirty = true;
      // Counted out loud, because the page that typed this work is not always
      // the page sending it and the account sending it is not always the one
      // that typed it: a base that outlives its page carries whatever was left
      // unsent into the next sign-in, and the change feed will name whoever
      // signed in. The ordinary case reads the same way: an outage that
      // ended while the tab was closed sent its edits with nothing said.
      flash(t('d.carried', { n: carried }));
    }

    shadow = shadowFromPlan(plan);
    apiMode = true;

    var planIsEmpty = COLLECTIONS.every(function (c) {
      return Object.keys(shadow[c.key]).length === 0;
    });
    var holdingRows = COLLECTIONS.some(function (c) {
      return (state[c.key] || []).length > 0;
    });
    // Whether the rows this browser holds may be the only copy of themselves.
    // With a base they are not: every one of them is a row the server
    // confirmed and somebody has since deleted, and the change log still has
    // them. `pristine` is the other way round: a database that has never had
    // a plan written to it cannot be the one those rows came from.
    var mayBeTheOnlyCopy = plan.pristine === true || !base;

    // Edited here, and the server has a plan of its own. "Something was typed
    // between the cached copy painting and the plan arriving" was written for
    // a gap of a few hundred milliseconds. Behind a sign-in it is as long as
    // somebody takes to notice they are signed out — on a tab reopened after a
    // week, showing a week-old copy, with nothing stopping them editing it.
    // Letting this browser's copy win then does not keep a keystroke; it
    // PATCHes every stale field over a week of other people's work, at the
    // current revision and so with no 409, and POSTs back every row they
    // deleted.
    //
    // So this is a merge as well, against the base the last page persisted:
    // a field that differs from it was edited here and is ours; everything
    // else is theirs. Only rows the server once knew are in it — a row under
    // an id this browser minted has never been sent, and applyPlan() must read
    // its absence from the plan as "not created yet", not as "somebody deleted
    // it".
    //
    // With no base there is the copy as it was loaded, which is the same
    // reasoning one degree weaker: it stands in for the base, and it is right
    // only about the edits made since this page painted. The unsent edits of
    // an earlier page are in it too, so a merge against it reads them as
    // "unchanged here" and takes the server's values over them. That is what
    // persisting the base is for.
    if (dirty && !planIsEmpty) {
      shadow = base || shadowFromLoaded();
      applyPlan(plan);
      renderAll();
      openLive();
      pushRefresh();
      return;
    }

    if (dirty || (hadSavedCopy && holdingRows && planIsEmpty && mayBeTheOnlyCopy)) {
      // The rows the server has that this browser has not are taken rather
      // than deleted: in this window "absent here" means "not fetched yet",
      // not "removed". That union is what makes the delete rule in planOps
      // true from here on.
      COLLECTIONS.forEach(function (c) {
        var present = {};
        (state[c.key] || []).forEach(function (r) { if (r && r.id) present[r.id] = true; });
        Object.keys(shadow[c.key]).forEach(function (id) {
          if (!present[id]) state[c.key].push(cloneRow(c, shadow[c.key][id].row));
        });
      });
    } else {
      // Rows are about to leave this screen because somebody emptied the plan
      // while this browser was away, which is the one case here where taking
      // the server's answer costs the person something they can see. Said out
      // loud: a planner that empties itself on load looks like a failure, and
      // this is the opposite of one.
      if (hadSavedCopy && holdingRows && planIsEmpty) flash(t('d.emptied'));
      var next = stateFromPlan(plan);
      // Per-browser preferences and the one flag with no column behind it.
      // Column widths are a view of the table, not a fact about the event: one
      // person dragging a column must not resize it for everybody. The archive
      // unlock is carried over for a different reason - there is nowhere to
      // put it but this browser - and the banner is worded accordingly.
      next.colWidths = state.colWidths;
      next.rowHeights = state.rowHeights;
      next.reopened = state.reopened;
      state = next;
    }

    renderAll();
    // Written before anything is sent, as everything here is: this is the
    // first moment the page has a base at all, and the first load is also the
    // one a tab is most likely not to survive.
    Store.keep();
    Sync.push();
    openLive();
    pushRefresh();
  }

  /* ==================================================================
   * LIVE SYNC — GET /api/v1/events
   * ==================================================================
   * Two people have shared one ledger since the API was wired up, and neither
   * saw the other until they reloaded. That is how a venue gets booked twice.
   *
   * The stream carries identifiers, never rows — "budget_items <id> is now at
   * revision 4" — so every event resolves to the same act: re-read GET /plan
   * and merge it. The interesting parts are the merge, and knowing when not to
   * read. Four rules from the endpoint's contract, each counter-intuitive and
   * each load-bearing:
   *
   *   - `resync` means "your copy is stale". It arrives on every connect and
   *     again whenever the server re-establishes its database connection,
   *     because changes happened in that gap that nobody was told about. There
   *     is no replay and no Last-Event-ID: this is the whole of what a client
   *     does about missed events.
   *   - On create and update, ignore a revision already held. That is what
   *     suppresses the echo of this browser's own write — the server does not
   *     filter it out, and re-reading the plan to be told what we just wrote is
   *     a round trip for nothing.
   *   - On delete, never compare revisions. A delete announces the row's final
   *     revision, which is the one already held, so a `<=` test would discard
   *     the one event that must never be discarded and the row would stay.
   *   - Deleting a phase, a sponsor or a budget line is why every event ends in
   *     a whole-plan read rather than a surgical one. Those cascade — a line's
   *     phase and a programme entry's line go to NULL, attributions are removed
   *     — without bumping the affected rows' revisions, so none of it is
   *     announced, and a stale copy here would sail through the revision check
   *     on the next PATCH and write the dangling reference back.
   * ================================================================== */

  var live = null;        // the EventSource, once there is a database behind us
  var liveWait = 0;       // backoff for a stream that was refused outright
  var liveTimer = null;   // the pending reopen, so that it can be called off

  // Reconnect is normally the browser's job — the server sends `retry: 3000`.
  // This is only for the case the browser will not retry: see onerror.
  var LIVE_RETRY_MS = 5000;

  function closeLive() {
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    if (live) { live.close(); live = null; }
    liveWait = 0;
  }

  function openLive() {
    if (!apiMode || sessionGone || live || typeof EventSource !== 'function') return;
    try { live = new EventSource(API_BASE + '/events'); } catch (e) { live = null; return; }

    // Named events. Nothing is ever sent as a default `message`, so onmessage
    // would sit there receiving nothing and the page would look connected and
    // be deaf.
    live.addEventListener('resync', function () { scheduleResync(); });
    live.addEventListener('change', function (e) { onChange(e.data); });
    live.addEventListener('hello', function (e) { onHello(e.data); });
    live.onopen = function () { liveWait = 0; };
    live.onerror = function () {
      // CONNECTING means the browser is already reconnecting on the interval
      // the server asked for, and anything done here would be a second attempt
      // racing the first. CLOSED is the case that needs us: a stream refused
      // with a status — a 503 when the subscriber cap is reached — puts an
      // EventSource into CLOSED permanently, and it never comes back on its
      // own. The Retry-After that came with it is not readable from here, so
      // the wait is ours, doubling and jittered: a full cap means everyone hit
      // it at once, and reconnecting in lockstep is how it stays hit.
      if (!live || live.readyState !== EventSource.CLOSED) return;
      live.close();
      live = null;
      liveWait = Math.min(RETRY_MAX_MS, liveWait ? liveWait * 2 : LIVE_RETRY_MS);
      liveTimer = setTimeout(function () { liveTimer = null; openLive(); },
        liveWait / 2 + Math.random() * liveWait);

      // The other reason a stream is refused outright is a session that has
      // ended, and from in here the two look identical. The reopen above stays
      // booked, because if this was the cap it is still the right thing to do;
      // if auth.js finds there is no session, haltSync() calls it off before
      // it fires. One question asked, rather than a 401 every thirty seconds
      // for as long as the tab is open.
      doubtSession();
    };
  }

  function onChange(raw) {
    var n;
    try { n = JSON.parse(raw); } catch (e) { return; }
    if (!n || !n.entity || !shadow) return;

    // A file has no revision to compare and is not one of the collections the
    // merge knows: somebody added or removed one, so read the list again.
    if (n.entity === 'attachments') { scheduleResync(); return; }

    var c = BY_ENTITY[n.entity];
    if (n.action === 'delete') {
      // No revision test, deliberately. `phases` is not drawn here and is acted
      // on anyway, because deleting one silently rewrites budget lines; a
      // programme entry is the one deletion with nothing behind it.
      if (!c && n.entity !== 'phases') return;
    } else {
      if (!c) return;   // phases and programme entries: nothing here is drawn from them
      var held = c.singleton ? shadow.settings : shadow[c.key][n.id];
      if (held && n.revision != null && Number(n.revision) <= held.revision) return;
    }
    scheduleResync();
  }

  /* ---------- Code this page no longer has ----------
   * A planner is opened once and then left open for days, so nothing in it
   * ever learns that the deployment changed underneath. The stream is the one
   * thing here that notices without being asked: it drops with the old process
   * and is reopened against the new one, so the `hello` it opens with names the
   * build answering now. That build is the URL of the page's script, which is
   * the only build id a page can hold up against itself.
   *
   * Said rather than acted on, for the reason the notificationclick handler in
   * sw.js gives: a reload takes away the screen somebody is on, and whatever
   * they were half way through typing with it.
   *
   * And not said until a reload would help. Under a worker the shell comes out
   * of the cache, so a page told to reload while the old copy is still in there
   * reloads into the same old code and is told again. Asking the worker to
   * update and waiting for it to take over is what makes one reload enough: a
   * worker precaches the new shell before it activates, and activating deletes
   * the cache the old one was served from. A worker whose install fails never
   * takes over and nothing is said, which is right: there would be nothing to
   * reload into.
   */
  var MY_BUILD = document.currentScript ? new URL(document.currentScript.src).pathname : '';
  var askedFor = '';      // the build a worker has already been sent after
  var controlled = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

  function noticeUpdate() {
    if (updateReady) return;
    updateReady = true;
    // Never over an occupied slot. Newer code is the mildest of the things
    // that hold this line, and the only one that can wait: a browser keeping
    // nothing, a session that has ended, writes that are not arriving. Told
    // to reload in the middle of the first of those, a person loses the
    // evening's work by doing as they were asked. The latch is what matters
    // here; setSticky() puts this in as soon as the slot falls empty.
    if (!stickyMsg) setSticky(t('d.updated'));
  }

  function onHello(raw) {
    if (!MY_BUILD || updateReady) return;
    var n;
    try { n = JSON.parse(raw); } catch (e) { return; }
    if (!n || !n.build || n.build === MY_BUILD || n.build === askedFor) return;

    // Nothing between this page and the server, so the reload it is about to
    // be offered fetches the new shell itself.
    if (!controlled) { noticeUpdate(); return; }

    askedFor = n.build;
    navigator.serviceWorker.getRegistration().then(function (reg) {
      // Controlled a moment ago and no registration now: nothing was asked.
      if (!reg) { askedFor = ''; return null; }
      return reg.update();
    }).catch(function () {
      // Asked for is not the same as asked. A /sw.js fetch made at the moment
      // of the reconnect can land on the process that is going out, and a
      // registration can be gone by the time it is looked up; either way
      // nothing was checked. Forgotten, so the next hello asks again rather
      // than this tab going unannounced until the deploy after this one.
      askedFor = '';
    });
  }

  /* A worker taking over from another worker is a deploy that has landed: the
   * new shell was precached before it activated, and the cache the old one
   * served from is gone with it. The first worker a page ever gets claims it
   * the same way and is not news, so what is compared is the worker before
   * against the worker after, rather than whether there was one when the page
   * loaded. A planner opened before it had a worker at all, and still open a
   * day later, is exactly the page this is for.
   */
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      var replaced = controlled;
      controlled = !!navigator.serviceWorker.controller;
      if (replaced) noticeUpdate();
    });
  }

  /* ---------- Re-reading the plan ----------
   * Coalesced, and never on top of this browser's own writing.
   *
   * The wait is long enough to swallow the two resyncs a connect sends and the
   * burst a cascading delete makes, and long enough that a keystroke which has
   * only just landed has started the save debounce below: a read that overtakes
   * the write it raced settles a conflict silently, where the write would have
   * reported it.
   */
  var RESYNC_MS = 400;
  var resyncTimer = null;
  var resyncing = false;
  var resyncAgain = false;
  var resyncWait = 0;

  function scheduleResync() {
    if (!apiMode) return;
    resyncAgain = true;
    armResync(RESYNC_MS);
  }

  function armResync(ms) {
    if (sessionGone || resyncTimer || resyncing) return;
    resyncTimer = setTimeout(runResync, ms);
  }

  function runResync() {
    resyncTimer = null;

    // Not while this browser has a write in flight, waiting to be retried, or
    // still sitting in the save debounce. A plan read around a POST that has
    // committed but not answered carries a row under an id this page has never
    // seen, and merging it would put a second copy of it on screen. A plan
    // merged on top of an edit that has not been sent resolves a conflict
    // silently and in the wrong direction — where letting the write go first
    // produces the 409 the merge path already handles, and says out loud.
    if (Sync.running || Sync.timer || saveTimer) { armResync(RESYNC_MS); return; }

    resyncing = true;
    resyncAgain = false;
    var mark = passes;
    api('GET', '/plan').then(function (res) {
      resyncing = false;
      // The same three conditions again, because the answer is what gets
      // merged and a write can have started while it was on its way.
      if (res.status === 401) {
        // An answer, not an outage, and asking again will not change it.
        sessionLost();
        return;
      }
      if (res.status === 200 && res.body && passes === mark && !Sync.running && !saveTimer) {
        resyncWait = 0;
        applyPlan(res.body);
      } else {
        // Overtaken by a write of our own, or no answer at all. Both are worth
        // another go — a stream that is still up will not repeat itself — but
        // on a widening wait, so an origin that is down is asked about once in
        // a while rather than constantly.
        resyncAgain = true;
        resyncWait = Math.min(RETRY_MAX_MS, resyncWait ? resyncWait * 2 : RETRY_BASE_MS);
      }
      if (resyncAgain) armResync(resyncWait || RESYNC_MS);
    });
  }

  /* Merge a plan that arrived while this page was already running.
   *
   * Emphatically not adopt(). That one is allowed to decide this browser's
   * copy wins and seed an empty database from it, which is right on a first
   * load and catastrophic here: somebody else removing the last row would make
   * this browser put its entire planner back.
   *
   * It is the same three-way merge reconcile() does on a 409, applied to every
   * row at once, against the shadow — the version both sides started from:
   *
   *   field changed here since the server confirmed it -> ours. It is an edit
   *     somebody is in the middle of making, and it goes again on the next
   *     pass. What is on this screen is never overwritten, focused or not.
   *   field unchanged here -> theirs, which is simply newer.
   *   both changed it -> a list of ids is a set and keeps both. Anything else
   *     keeps ours and says nothing: this is a plan arriving rather than a
   *     write being answered, and it runs over every row.
   *
   * Rows work the same way, and the shadow is what tells the two halves of
   * each ambiguity apart:
   *
   *   here, not on the server -> in the shadow? somebody deleted it: drop it,
   *                              edited here since or not. There is no row
   *                              left to write that edit to, and posting it
   *                              back would undo a removal somebody meant.
   *                              not in the shadow? our own create, unsent:
   *                              keep it, and let the next pass POST it.
   *   on the server, not here -> in the shadow? our own delete, unsent: keep
   *                              it deleted, and keep the shadow entry so the
   *                              DELETE still goes, at the revision that now
   *                              stands. not in the shadow? somebody added it.
   */
  function applyPlan(plan) {
    takeAttachments(plan);
    var touched = {};

    COLLECTIONS.forEach(function (c) {
      var was = shadow[c.key];
      var now = {};
      var here = {};

      (plan[c.key] || []).forEach(function (w) {
        if (!w || !w.id) return;
        here[w.id] = true;
        var entry = { row: rowFromWire(c, w), revision: Number(w.revision) || 0 };
        now[w.id] = entry;

        var mine = findRow(state[c.key], w.id);
        if (!mine) {
          if (was[w.id]) return;                     // removed here, not yet sent
          state[c.key].push(cloneRow(c, entry.row)); // somebody else's new row
          touched[c.key] = c;
          return;
        }
        var base = was[w.id] ? was[w.id].row : entry.row;
        c.fields.forEach(function (f) {
          var ours = f.canon(mine);
          var agreed = f.canon(base);
          var theirs = f.canon(entry.row);
          if (ours === agreed) {
            if (ours === theirs) return;             // nobody changed it
            mine[f.name] = f.copy(entry.row[f.name]);
            touched[c.key] = c;
            return;
          }
          // Edited here: ours wins, except where the field is a set and can
          // hold both. Nothing is said about it: this is a plan arriving
          // rather than a write being answered, and it runs over every row.
          if (theirs === agreed || theirs === ours || !f.merge) return;
          mine[f.name] = f.merge(base[f.name], mine[f.name], entry.row[f.name]);
          touched[c.key] = c;
        });
      });

      state[c.key] = (state[c.key] || []).filter(function (r) {
        if (!r || !r.id || here[r.id] || !was[r.id]) return true;
        touched[c.key] = c;
        return false;
      });
      // Only where the order is a field of the row: elsewhere the list is the
      // order, and sorting one by a number no interface writes would shuffle
      // it by id.
      if (fieldNamed(c, 'position') && sortByPosition(state[c.key])) touched[c.key] = c;
      shadow[c.key] = now;
    });

    var wire = plan.settings || {};
    var entry = { row: rowFromWire(SETTINGS, wire), revision: Number(wire.revision) || 0 };
    var base = shadow.settings.row;
    SETTINGS.fields.forEach(function (f) {
      var ours = f.canon(state);
      if (ours !== f.canon(base) || ours === f.canon(entry.row)) return;
      state[f.name] = f.copy(entry.row[f.name]);
      touched.settings = SETTINGS;
    });
    shadow.settings = entry;

    // Before the early return below: a merge can leave work to do even when
    // nothing on screen moved — a delete of ours that the plan shows already
    // gone settles here, and a pending one keeps its shadow entry and still has
    // to go out. The base has moved either way, so the state it is now a base
    // for is written with it.
    Store.keep();
    Sync.push();

    var keys = Object.keys(touched);
    if (!keys.length) return;

    // The figures belong to no caret, so they are always current. The editable
    // containers go through scheduleRefresh, which holds a rebuild back while
    // somebody is typing inside one — rebuilding a table under a cursor moves
    // it, drops the selection and truncates a half-typed number, which is the
    // one thing a remote change must never do to a local edit.
    keys.forEach(function (k) { scheduleRefresh(touched[k]); });
    renderBudgetTotals();
    renderOverview();
  }

  /* ---------- Saving ----------
   * save() is called on every mutation, including each keystroke. Writing
   * synchronously on every one of those blocks the main thread on a full
   * JSON.stringify of the whole state. Debounce it, and flush on the way out
   * so nothing is lost if the tab closes inside the window.
   */
  var SAVE_DEBOUNCE_MS = 500;
  var saveTimer = null;

  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    // Signed out and nothing typed since: there is nothing to keep, and
    // writing the empty planner back would only put the key there again.
    if (forgotten) return;
    Store.write(state);
    reportStorage();
  }
  function save() {
    forgotten = false;
    // Noted before the write, not after: connect() needs to know whether this
    // browser has edits of its own before it decides whether the plan it just
    // fetched can simply replace what is on screen.
    dirty = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
  }
  /* A browser that keeps nothing has to say so. With no database behind it
   * that write is the planner rather than a cache in front of one, so a
   * setItem the browser refuses — site data blocked for the origin, or no room
   * left — means the evening's work exists until the tab closes and no longer,
   * while the page goes on looking saved.
   *
   * Held until the origin has answered 404. `apiMode` is not the question:
   * before the first plan arrives, and during a 401 hold, it is false on a
   * deployment whose planner is on a server, where the same failed write costs
   * only the copy that paints first. Told to export, because with no server
   * there is nowhere else for it to go.
   */
  function reportStorage() {
    if (!(window.soiree && window.soiree.apiAvailable === false)) return;
    if (!storageOk) setSticky(t('d.nostorage'));
    else if (stickyMsg === t('d.nostorage')) setSticky('');
  }

  /* Leaving carries only what this tab has not written yet.
   *
   * flushSave() writes the whole state, and in the deployment with no database
   * the key is the planner: a tab that was merely looked at and switched away
   * from wrote its own copy over whatever another tab had saved meanwhile, and
   * the last one hidden or closed won. A pending debounce is the whole of what
   * "this tab is holding something" means — save() arms it on every mutation,
   * flushSave() disarms it — so with none there is nothing here to keep and
   * writing can only take something away.
   */
  function leaving() {
    if (saveTimer) flushSave();
  }

  /* Coming back to a tab that was left open.
   *
   * Nothing between renders reads the clock, and a planner left open is the
   * ordinary case here rather than the odd one: the page asks to be installed,
   * and a reminder tapped on the home screen focuses the window that is
   * already there instead of loading a new one. applyMode() re-reckons the
   * day, the run-up and the archive lock together, and it is the same call
   * every plan merge already makes, so nothing new can come of it.
   *
   * `now` is for the cases where the absence cannot be measured: the browser's
   * word that the network is back, and a page restored from the back/forward
   * cache.
   */
  var RESUME_RESYNC_MS = 45000;
  var hiddenAt = 0;

  function resumed(now) {
    var away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    applyMode();
    if (!apiMode || sessionGone) return;
    // A retry is waiting out a backoff measured against an origin that may
    // well be reachable again, and runResync() defers itself for as long as
    // that timer is booked. Cleared rather than reset: the failure count
    // stays where it is, so the wait resumes if the origin is still away.
    if (Sync.timer) { clearTimeout(Sync.timer); Sync.timer = null; Sync.run(); }
    // Only after a real absence. A sleep or a network change can leave the
    // event stream half-open with no error either side sees, and then this is
    // the only thing that asks; an alt-tab has no such gap to close, and would
    // cost a whole-plan read from wherever the origin is.
    if (now || away > RESUME_RESYNC_MS) scheduleResync();
  }

  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); leaving(); return; }
    resumed(false);
  });
  // Restored from the back/forward cache: the document was never torn down, so
  // it is as far behind as one that was merely hidden, and further.
  window.addEventListener('pageshow', function (e) { if (e && e.persisted) resumed(true); });
  // connect() has an 'online' listener of its own for the probe it is still
  // waiting on. This is the other half: a planner that is already running.
  window.addEventListener('online', function () { resumed(true); });

  /* ---------- Money formatting ----------
   * Formatters are built once. Intl.NumberFormat construction is expensive
   * and these are called per table cell on every render.
   */
  function makeFormat(locale, opts, fallbackFn) {
    var f = null;
    try { f = new Intl.NumberFormat(locale, opts); } catch (e) { f = null; }
    return function (n) {
      if (f) { try { return f.format(n); } catch (e) { /* fall through */ } }
      return fallbackFn(n);
    };
  }

  var CUR = CONFIG.currency || 'EUR';
  var LOC = CONFIG.locale || 'en-US';

  var fmtMoney = makeFormat(LOC, {
    style: 'currency', currency: CUR, maximumFractionDigits: 0
  }, function (n) { return CUR + ' ' + Math.round(Number(n) || 0).toLocaleString(); });

  // Compact notation is locale-aware, so this works for any currency rather
  // than hardcoding magnitude suffixes.
  // minimumFractionDigits has to be pinned to 0: for most currencies it
  // defaults to 2, and a maximum of 1 then clamps the minimum up to 1 rather
  // than down, which renders 960 as "960.0".
  var fmtShortImpl = makeFormat(LOC, {
    style: 'currency', currency: CUR, notation: 'compact',
    minimumFractionDigits: 0, maximumFractionDigits: 1
  }, function (n) {
    var a = Math.abs(Number(n) || 0);
    var sign = (Number(n) || 0) < 0 ? '-' : '';
    if (a >= 1e6) return sign + CUR + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return sign + CUR + Math.round(a / 1e3) + 'k';
    return sign + CUR + Math.round(a);
  });

  function fmtCur(n) { return fmtMoney(Number(n) || 0); }
  function fmtShort(n) { return fmtShortImpl(Number(n) || 0); }

  /* The figure in a money field, for while nobody is typing in it. Same
   * currency and same grouping as the computed cells beside it, and the
   * currency's own decimals rather than fmtCur's whole units: a total in a
   * narrow column is worth rounding, and a field holding what somebody typed
   * is not, because €45.50 drawn as "€46" hides the cents until the field is
   * opened again. On a zero-decimal currency the two are the same string.
   * The fallback goes through the minor-unit helpers for the reason given
   * there: toFixed would round a float that had already drifted. */
  var fmtAmountImpl = makeFormat(LOC, {
    style: 'currency', currency: CUR,
    minimumFractionDigits: MONEY_EXP, maximumFractionDigits: MONEY_EXP
  }, function (n) { return CUR + ' ' + formatMinor(toMinor(n)); });

  function fmtAmount(n) { return fmtAmountImpl(Number(n) || 0); }

  var SECONDARY = (CONFIG.secondaryCurrency || '').trim();
  var fmtSecondaryImpl = SECONDARY ? makeFormat(CONFIG.secondaryLocale || LOC, {
    style: 'currency', currency: SECONDARY, maximumFractionDigits: 0
  }, function (v) { return SECONDARY + ' ' + Math.round(v).toLocaleString(); }) : null;

  // Converts using the user-supplied rate, expressed as primary units per one
  // secondary unit. Returns an em dash when no secondary currency is in play.
  function fmtSecondary(n) {
    if (!fmtSecondaryImpl) return '';
    var rate = Number(state.fxRate) || 0;
    if (!rate) return '–';
    return fmtSecondaryImpl((Number(n) || 0) / rate);
  }

  // Whole minor units. Qty is not money and can carry three decimals, so the
  // product is rounded back to a whole minor unit here rather than being
  // carried as a fraction into every sum downstream.
  function lineTotalMinor(i) {
    return Math.round(toMinor(i.unit) * (Number(i.qty) || 0));
  }

  // One line's share of the whole, for the person at `at` in its list of `n`
  // payers. Divided in whole minor units with the remainder handed out from
  // the first name on the line, so that n shares add back to the line rather
  // than to a unit less than it.
  function lineShareMinor(totalMinor, n, at) {
    if (n <= 1) return totalMinor;
    var each = Math.trunc(totalMinor / n);
    var rest = totalMinor - each * n;
    return each + (at < Math.abs(rest) ? (rest < 0 ? -1 : 1) : 0);
  }

  /* Whole units that still add up.
   *
   * Every figure on this page is shown without decimals, and a list of them
   * rounded one row at a time need not add up to the total printed above it:
   * 100 between three people is 33 + 33 + 33. So the rows are allocated
   * rather than rounded. Each gets the whole units it certainly has, and the
   * few left over go to the rows with most of a unit going spare, from the
   * top of the list down. The same for the percentages, against 100.
   *
   * Takes exact minor amounts and the total they came from; answers one
   * { amount, pct } per row, in the order given.
   */
  function allocateRows(amountsMinor, grandMinor) {
    var target = Math.round(toMajor(grandMinor));
    var rows = amountsMinor.map(function (minor, at) {
      var exact = toMajor(minor);
      var whole = Math.floor(exact);
      return { at: at, amount: whole, fraction: exact - whole, pct: 0, pctFraction: 0 };
    });
    if (grandMinor) {
      rows.forEach(function (r, at) {
        var exact = (amountsMinor[at] / grandMinor) * 100;
        r.pct = Math.floor(exact);
        r.pctFraction = exact - r.pct;
      });
    }
    handOutUnits(rows, 'amount', 'fraction', target);
    handOutUnits(rows, 'pct', 'pctFraction', grandMinor ? 100 : 0);
    return rows.map(function (r) { return { amount: r.amount, pct: r.pct }; });
  }

  // The leftover units, one at a time, biggest fraction first. Ties keep the
  // order the rows came in, so the same plan always allocates the same way.
  function handOutUnits(rows, key, fraction, target) {
    var short = target - rows.reduce(function (sum, r) { return sum + r[key]; }, 0);
    if (short <= 0 || !rows.length) return;
    rows.slice().sort(function (a, b) {
      return b[fraction] - a[fraction] || a.at - b.at;
    }).slice(0, short).forEach(function (r) { r[key] += 1; });
  }

  function totals() {
    var t = 0, p = 0, owed = 0, over = 0;
    state.budgetItems.forEach(function (i) {
      var line = lineTotalMinor(i);
      var paid = toMinor(i.paid);
      t += line;
      p += paid;
      // Reckoned per line rather than as one sum minus the other. A final
      // invoice above its quote, with Paid raised and Unit left alone, is an
      // ordinary afternoon in an event budget - and netting that line's
      // surplus against the line nobody has paid yet made Outstanding read
      // zero while a vendor was still owed.
      owed += Math.max(0, line - paid);
      over += Math.max(0, paid - line);
    });
    var buffer = Math.round(t * (1 + (Number(state.inflationPct) || 0) / 100));
    return {
      total: toMajor(t), paid: toMajor(p), owing: toMajor(owed),
      // `paid` stays the sum of what was typed, so the Paid figure is the one
      // in the column. `settled` is the part of it that stands against
      // something committed, and the gauges are drawn from that: a bar full
      // to the end while a line has nothing against it is the same lie in a
      // different shape. The four figures then read
      // committed - paid = outstanding - overpaid, which is why the
      // overpayment has to be on the page whenever it is not zero.
      overpaid: toMajor(over), settled: toMajor(p - over),
      forecast: toMajor(buffer), ceiling: Number(state.ceiling) || 0,
      // The same figure in minor units, for the callers that go on to divide
      // it between people and would otherwise start their arithmetic from a
      // float.
      totalMinor: t
    };
  }

  /* ---------- Static labels driven by config ---------- */
  (function applyConfigLabels() {
    Array.prototype.forEach.call(document.querySelectorAll('.cur-code'), function (el) {
      el.textContent = CUR;
    });
    var rateField = document.getElementById('rateField');
    // Set here rather than from a data-i18n key on the element: this label is
    // the one that composes a translated string with two configured currency
    // codes, and applyStrings() would flatten it back to the bare phrase.
    var lbl = document.getElementById('rateLabel');
    if (lbl) lbl.textContent = SECONDARY ? t('b.rate2', { a: CUR, b: SECONDARY }) : t('b.rate');
    if (!SECONDARY && rateField) rateField.style.display = 'none';
    if (!SECONDARY) {
      ['mCommittedEur', 'mOutstandingEur'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
    }
  })();

  // ---------- Tabs ----------
  // Roving tabindex plus arrow keys: this is a tab widget, and a tab widget
  // that only responds to Tab is one a keyboard user has to walk through
  // linearly to reach the third panel.
  var tabBtns = document.querySelectorAll('.tab-btn');

  function selectTab(btn, focus) {
    Array.prototype.forEach.call(tabBtns, function (b) {
      var on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab-panel'), function (p) {
      p.classList.remove('active');
    });
    document.getElementById('panel-' + btn.dataset.tab).classList.add('active');
    document.body.setAttribute('data-active-tab', btn.dataset.tab);
    if (btn.dataset.tab === 'overview') renderRunUp(daysLeft());
    if (focus) btn.focus();
    fitBudgetText();
    document.dispatchEvent(new CustomEvent('soiree:tab', { detail: { tab: btn.dataset.tab } }));
  }

  Array.prototype.forEach.call(tabBtns, function (btn) {
    btn.addEventListener('click', function () { selectTab(btn, false); });
    btn.addEventListener('keydown', function (e) {
      var visible = Array.prototype.filter.call(tabBtns, function (b) { return !b.hidden; });
      var idx = visible.indexOf(btn);
      if (idx < 0 || !visible.length) return;
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (step) {
        e.preventDefault();
        selectTab(visible[(idx + step + visible.length) % visible.length], true);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        selectTab(visible[e.key === 'Home' ? 0 : visible.length - 1], true);
      }
    });
  });

  function showTab(name) {
    for (var i = 0; i < tabBtns.length; i++) {
      if (tabBtns[i].dataset.tab === name) { selectTab(tabBtns[i], false); return; }
    }
  }

  /* ---------- Countdown ----------
   * daysLeft() is also the whole definition of "after the event": one place
   * decides what day it is, so the countdown and the archive can never
   * disagree about whether the evening has happened.
   */
  function daysLeft() {
    if (!EVENT_DATE) return null;
    // Whole UTC days between two calendar dates, not hours between two
    // instants. Two things go wrong if this measures instants:
    //
    //   - from *local* midnight, the same planner reads a different number of
    //     days to go on either side of UTC, which is the thing the parsing
    //     comment above sets out to avoid;
    //   - against an event date that carries a time — 19:00 for a dinner, the
    //     realistic configuration here — any rounding is a day out on one side
    //     or the other. On the evening's own date it would read "1 day to go",
    //     and the day after it would still read "0".
    //
    // Both matter more now that this figure also decides when the ledger
    // closes: getting it wrong leaves the planner open for a day after the
    // event, or shuts it on the morning of.
    //
    // And "today" is today where the event is, not where the reader is or in
    // UTC: shifting the clock by the event's offset and reading the UTC fields
    // gives the calendar date there. See EVENT above.
    var there = new Date(Date.now() + EVENT.offsetMinutes * 60000);
    var today = Date.UTC(there.getUTCFullYear(), there.getUTCMonth(), there.getUTCDate());
    return Math.round((EVENT.day - today) / 86400000);
  }

  // The day itself is not "after": a planner is at its most useful on the
  // morning of, so the ledger closes the day after the date, not on it.
  function isPast() {
    var d = daysLeft();
    return d !== null && d < 0;
  }
  function isArchived() { return isPast() && !state.reopened; }

  function renderCountdown() {
    var diffDays = daysLeft();
    if (diffDays === null) {
      setText('daysNum', '–');
      setText('daysLabel', t('cd.none'));
      setText('statDaysLabel', '');
      renderRunUp(null);
      return;
    }
    setText('daysNum', diffDays >= 0 ? diffDays : 0);
    setText('daysLabel', diffDays < 0
      ? (state.reopened ? t('cd.passed') : t('cd.closed'))
      : (diffDays === 1 ? t('cd.togo1') : t('cd.togo')));
    var when = '';
    try {
      when = new Intl.DateTimeFormat(LOC, {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
      }).format(EVENT_DATE);
    } catch (e) { when = ''; }
    setText('statDaysLabel', when);
    renderRunUp(diffDays);
  }

  /* ---------- The run-up ----------
   * A scale from today to the day, with every open task that has a due date
   * pinned where it falls.
   *
   * Positions are reckoned in whole days at the event's own offset, exactly as
   * daysLeft() does, so a task due "tomorrow" sits one day along for every
   * reader, and the scale is linear from end to end. A task that is already
   * late is pinned at today, in the alarm colour, and counted: a scale that
   * quietly dropped what was overdue would flatter precisely the plan that
   * most needs looking at.
   *
   * Real plans are front-loaded - six things in the next month, two in the
   * spring - and a linear scale puts those six in a fifth of the line. Three
   * things keep that legible without bending time to do it:
   *
   *   - Names sit in lanes. A name that would run into its neighbour goes a
   *     lane higher instead of being dropped or cut, tied to its date by a
   *     leader. The soonest ends up on top, so a crowded month reads as a
   *     flight of steps down to the line, in the order the work is due. Near
   *     the day a name runs leftward from its leader rather than off the end.
   *   - Marks that would touch are merged, and say so: one bead as long as the
   *     dates it covers, with the count in it. Two dots a pixel apart read as
   *     one dot, which is a wrong picture; "2" is a right one.
   *   - Every mark is a button that lists what is due there. A name that did
   *     not get a lane, or is inside a bead, is one press away rather than in
   *     a hover title a phone never shows.
   *
   * What was weighed and left out: a scale that gives the near term more room
   * (it misdraws distance in the one picture whose job is distance, and does
   * nothing for two tasks due the same day), and a cap that simply hides the
   * crowd behind a count (it hides exactly the month people came to see).
   */
  var RUNUP = {
    dot: 4,     // the radius of a lone mark
    bead: 8,    // and of a counted one
    lamp: 9,    // how far today's lamp reaches along the line
    air: 3,     // the least paper between two marks before they are merged
    base: 18,   // from the foot of the scale to the foot of the lowest name
    pitch: 18,  // one lane
    name: 15,   // the height of a name: 12px at a line-height of 1.25
    clear: 8    // the least paper between a name and another mark's leader
  };
  var runupDrawn = '';
  var runupWatched = false;
  var runupFormats = {};

  function runupDate(kind, ms) {
    var options = {
      day: { day: 'numeric', month: 'short', timeZone: 'UTC' },
      full: { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' },
      month: { month: 'short', timeZone: 'UTC' }
    }[kind];
    try {
      if (!runupFormats[kind]) runupFormats[kind] = new Intl.DateTimeFormat(LOC, options);
      return runupFormats[kind].format(new Date(ms));
    } catch (e) {
      return new Date(ms).toISOString().slice(kind === 'month' ? 5 : 0, kind === 'month' ? 7 : 10);
    }
  }

  function renderRunUp(diffDays) {
    var scale = document.getElementById('runupScale');
    var marks = document.getElementById('runupMarks');
    var from = document.getElementById('runupFrom');
    if (!scale || !marks) return;

    if (!runupWatched) {
      runupWatched = true;
      marks.addEventListener('keydown', runupKeys);
      // The names are laid out in pixels, so the scale is drawn again whenever
      // its width changes - a window resized, the display face arriving and
      // narrowing the count beside it, or the planner appearing from behind a
      // sign-in, before which there was no width to lay anything out in.
      // On the next frame, not in the callback: drawing can change the height
      // of the very element being observed, which a browser reports as a loop.
      if (window.ResizeObserver) {
        var queued = false;
        new ResizeObserver(function () {
          if (queued) return;
          queued = true;
          requestAnimationFrame(function () { queued = false; renderRunUp(daysLeft()); });
        }).observe(scale);
      }
    }

    var usable = EVENT && diffDays !== null && diffDays > 0 && !isArchived();
    document.getElementById('runup').classList.toggle('no-scale', !usable);
    if (from) from.textContent = t('ru.today');
    if (!usable) {
      runupClear(scale, marks);
      if (from) from.classList.remove('late');
      return;
    }

    var there = new Date(Date.now() + EVENT.offsetMinutes * 60000);
    var today = Date.UTC(there.getUTCFullYear(), there.getUTCMonth(), there.getUTCDate());
    var span = EVENT.day - today;

    var late = [];
    var ahead = [];
    state.tasks.forEach(function (task) {
      if (task.status === 'done' || !task.due) return;
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(task.due));
      if (!m) return;
      var due = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      (due < today ? late : ahead).push({ task: task, due: due, at: Math.max(0, Math.min(1, (due - today) / span)) });
    });
    late.sort(function (a, b) { return a.due - b.due; });
    ahead.sort(function (a, b) { return a.due - b.due; });

    if (late.length && from) from.textContent = t('ru.today') + ' \u2013 ' + t('ru.overdue', { n: late.length });
    if (from) from.classList.toggle('late', late.length > 0);

    // Hidden, so there is nothing to measure; the observer calls back when
    // there is. Without one, guess, as this always did.
    var width = scale.clientWidth || (window.ResizeObserver ? 0 : 800);
    if (!width) { runupClear(scale, marks); return; }

    // Drawn already, and nothing it shows has changed: leave it alone. This is
    // called on every render of the overview and every resize event, and
    // rebuilding the marks would take the focus and any open list with them.
    var drawn = [LANG, width, today, EVENT.day].concat(late.concat(ahead).map(function (p) {
      return [p.task.id, p.due, p.task.name, p.task.owner].join('\u001f');
    })).join('\u001e');
    if (drawn === runupDrawn) return;
    runupDrawn = drawn;

    var held = marks.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    if (openBtn && marks.contains(openBtn)) closePop(false);
    marks.textContent = '';

    var groups = runupGroups(late, ahead, width);
    groups.forEach(function (g, i) {
      g.el = runupMark(g, i === 0);
      marks.appendChild(g.el);
    });
    var lanes = runupNames(groups, width);
    // A mark with no name beside it says what it is when pointed at.
    groups.forEach(function (g) {
      if (!g.el.querySelector('.runup-label')) g.el.title = g.el.getAttribute('aria-label');
    });
    scale.style.height = Math.max(44, RUNUP.base + lanes * RUNUP.pitch) + 'px';
    runupMonths(today, span, width);

    if (groups.length) {
      marks.setAttribute('role', 'toolbar');
      marks.setAttribute('aria-label', t('ru.aria'));
    } else {
      marks.removeAttribute('role');
      marks.removeAttribute('aria-label');
    }
    if (held) {
      var again = marks.querySelector('[data-key="' + held.replace(/["\\]/g, '\\$&') + '"]');
      if (again) { runupRove(marks, again); again.focus(); }
    }
  }

  function runupClear(scale, marks) {
    if (openBtn && marks.contains(openBtn)) closePop(false);
    runupDrawn = '';
    marks.textContent = '';
    marks.removeAttribute('role');
    marks.removeAttribute('aria-label');
    scale.style.height = '';
    ['runupTicks', 'runupMonths'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = '';
    });
  }

  /* Which tasks share a mark. Everything late is one mark, at today. Ahead of
   * today a task gets a mark of its own unless that would touch the one before
   * it, and then the two are one bead from the first date to the last. Merging
   * makes a mark longer and so can bring the next one into reach, which is why
   * this runs until nothing moves. */
  function runupGroups(late, ahead, width) {
    var groups = [];
    ahead.forEach(function (p) {
      var x = p.at * width;
      var last = groups[groups.length - 1];
      if (last && last.x1 === x) last.tasks.push(p);
      else groups.push({ x0: x, x1: x, tasks: [p] });
    });
    function radius(g) { return g.tasks.length > 1 ? RUNUP.bead : RUNUP.dot; }
    for (var i = 1; i < groups.length;) {
      var a = groups[i - 1];
      var b = groups[i];
      if (b.x0 - radius(b) - runupEnd(a) < RUNUP.air) {
        a.x1 = b.x1;
        a.tasks = a.tasks.concat(b.tasks);
        groups.splice(i, 1);
        if (i > 1) i -= 1;   // the longer bead may now reach the one before it
      } else {
        i += 1;
      }
    }
    if (late.length) groups.unshift({ x0: 0, x1: 0, tasks: late, late: true });
    return groups;
  }

  // Today's lamp is never covered, so a bead that starts under it keeps its
  // count clear of it, and is drawn that much longer if it has to be.
  function runupTuck(g) {
    return g.tasks.length > 1 ? Math.max(0, RUNUP.lamp - (g.x0 - RUNUP.bead)) : 0;
  }
  // Where a mark's drawing ends, which is what the next one must stay clear of.
  function runupEnd(g) {
    if (g.tasks.length < 2) return g.x1 + RUNUP.dot;
    return g.x0 - RUNUP.bead + Math.max(g.x1 - g.x0, runupTuck(g)) + RUNUP.bead * 2;
  }

  function runupMark(g, first) {
    var many = g.tasks.length > 1;
    var head = g.tasks[0];
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'runup-mark' + (g.late ? ' late' : many ? ' many' : '');
    btn.style.left = (head.at * 100).toFixed(2) + '%';
    btn.tabIndex = first ? 0 : -1;
    btn.setAttribute('data-key', (g.late ? 'late' : 'due') + ':' + head.task.id);
    btn.setAttribute('aria-expanded', 'false');

    var what;
    if (g.late) {
      what = t('ru.overdue', { n: g.tasks.length });
    } else if (!many) {
      what = runupDate('day', head.due) + ', ' + (head.task.name || t('un.untitled'));
    } else {
      var lastDue = g.tasks[g.tasks.length - 1].due;
      what = lastDue === head.due
        ? t('ru.sameday', { n: g.tasks.length, a: runupDate('day', head.due) })
        : t('ru.many', { n: g.tasks.length, a: runupDate('day', head.due), b: runupDate('day', lastDue) });
    }
    btn.setAttribute('aria-label', what);

    if (many && !g.late) {
      var tuck = runupTuck(g);
      btn.style.width = Math.round(Math.max(g.x1 - g.x0, tuck) + RUNUP.bead * 2) + 'px';
      if (tuck) btn.style.paddingLeft = Math.round(tuck) + 'px';
      var count = document.createElement('span');
      count.className = 'runup-count';
      count.textContent = String(g.tasks.length);
      btn.appendChild(count);
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      openRunUpList(btn, g);
    });
    btn.addEventListener('focus', function () { runupRove(btn.parentNode, btn); });
    return btn;
  }

  /* Names, in lanes. Returns how many lanes were used.
   *
   * Candidates are taken soonest first and each is kept only if the whole set
   * still has a layout, so when something has to give it is the later name. A
   * layout is an order of heights: a name that passes over another mark's
   * leader has to be above the end of it, and two names that overlap have to
   * be in different lanes. Those "above" relations are relaxed into the lowest
   * lanes that satisfy them. Two names that each pass over the other's leader
   * have no such order, and the newcomer is shortened until it stops short of
   * the leader instead - at a word, never through one.
   */
  function runupNames(groups, width) {
    var phone = width < 480;
    var mostNames = phone ? 5 : 8;
    var mostLanes = phone ? 5 : 6;
    var least = phone ? 96 : 120;
    var edge = 7;                       // the scale's own side margin is free
    var kept = [];

    groups.forEach(function (g, i) {
      if (g.late || kept.length >= mostNames) return;
      var head = g.tasks[0];
      var label = document.createElement('span');
      label.className = 'runup-label';
      var when = document.createElement('span');
      when.className = 'runup-when';
      when.textContent = runupDate('day', head.due);
      var name = document.createElement('span');
      name.className = 'runup-name';
      name.textContent = head.task.name || t('un.untitled');
      label.appendChild(when);
      label.appendChild(document.createTextNode(' '));
      label.appendChild(name);
      // The next thing due is the one name set in ink; measured as set.
      if (!kept.length && (i === 0 || groups[i - 1].late)) g.el.classList.add('next');
      g.el.appendChild(label);
      var natural = Math.ceil(label.getBoundingClientRect().width) + 1;

      var tries = [];
      [1, -1].forEach(function (dir) {
        var room = dir > 0 ? width + edge - g.x0 : g.x0 + edge;
        kept.forEach(function (k) {
          var between = (k.g.x0 - g.x0) * dir;
          // Would pass over k's leader while k passes over this one.
          if (between > 0 && k.lo - RUNUP.clear < g.x0 && g.x0 < k.hi + RUNUP.clear) {
            room = Math.min(room, between - RUNUP.clear);
          }
        });
        var w = Math.min(natural, Math.floor(room));
        if (w >= Math.min(natural, least)) tries.push({ dir: dir, w: w, whole: w >= natural });
      });
      tries.sort(function (a, b) { return (b.whole - a.whole) || (b.w - a.w) || (b.dir - a.dir); });

      for (var n = 0; n < tries.length; n++) {
        var c = {
          g: g, label: label, name: name, dir: tries[n].dir, w: tries[n].w, whole: tries[n].whole,
          lo: tries[n].dir > 0 ? g.x0 : g.x0 - tries[n].w,
          hi: tries[n].dir > 0 ? g.x0 + tries[n].w : g.x0
        };
        if (runupLanes(kept.concat([c]), mostLanes)) { kept.push(c); return; }
      }
      runupLanes(kept, mostLanes);      // put back the lanes the attempt moved
      g.el.classList.remove('next');
      label.remove();
    });

    var lanes = 0;
    kept.forEach(function (c) {
      var many = c.g.tasks.length > 1;
      var foot = many ? -1 : 3;                                     // the mark's own foot above the scale's
      var top = many ? RUNUP.bead * 2 - 1 : 3 + RUNUP.dot * 2;      // and its top
      var bottom = RUNUP.base + c.lane * RUNUP.pitch;
      if (c.dir < 0) c.g.el.classList.add('flip');
      c.label.style.bottom = (bottom - foot) + 'px';
      var leader = document.createElement('span');
      leader.className = 'runup-leader';
      leader.style.height = (bottom + RUNUP.name - top) + 'px';
      c.g.el.insertBefore(leader, c.label);
      if (!c.whole) runupShorten(c.label, c.name, c.w);
      lanes = Math.max(lanes, c.lane + 1);
    });
    return lanes;
  }

  // Sets .lane on every name, lowest lanes first. False when there is no
  // layout: a cycle, or more lanes than the scale is allowed to grow.
  function runupLanes(names, most) {
    var over = [];
    for (var i = 0; i < names.length; i++) {
      for (var j = 0; j < names.length; j++) {
        if (i === j) continue;
        var a = names[i];
        var b = names[j];
        var passes = a.lo - RUNUP.clear < b.g.x0 && b.g.x0 < a.hi + RUNUP.clear;
        var back = b.lo - RUNUP.clear < a.g.x0 && a.g.x0 < b.hi + RUNUP.clear;
        var overlap = a.lo < b.hi + RUNUP.clear && b.lo < a.hi + RUNUP.clear;
        // Overlapping with neither over the other's leader: the sooner on top.
        if (passes || (overlap && !back && i < j)) over.push([a, b]);
      }
    }
    names.forEach(function (n) { n.lane = 0; });
    for (var pass = 0; pass <= names.length; pass++) {
      var moved = false;
      over.forEach(function (pair) {
        if (pair[0].lane <= pair[1].lane) { pair[0].lane = pair[1].lane + 1; moved = true; }
      });
      if (!moved) break;
      if (pass === names.length) return false;
    }
    return names.every(function (n) { return n.lane < most; });
  }

  // Shortened at a word. One word too long for the room is left to the
  // stylesheet's ellipsis, which is the only case a name is cut through.
  function runupShorten(label, name, w) {
    label.style.maxWidth = w + 'px';
    var words = name.textContent.split(/\s+/);
    // A flipped name is a flex item and does the overflowing itself.
    function spills() {
      return label.scrollWidth > label.clientWidth || (name.clientWidth > 0 && name.scrollWidth > name.clientWidth);
    }
    while (words.length > 1 && spills()) {
      words.pop();
      name.textContent = words.join(' ').replace(/[\s,;:.\u2013\u2014-]+$/, '') + '\u2026';
    }
  }

  /* The months, so that distance along the line reads as time: a tick at each
   * first of the month, named under the line as often as there is room for,
   * and not where "today" or the date already stands. January carries the
   * year, since it is the one month that says which year the others are in. */
  function runupMonths(today, span, width) {
    var ticks = document.getElementById('runupTicks');
    var names = document.getElementById('runupMonths');
    if (!ticks || !names) return;
    ticks.textContent = '';
    names.textContent = '';

    var start = new Date(today);
    var firsts = [];
    for (var y = start.getUTCFullYear(), m = start.getUTCMonth() + 1; ; m++) {
      var first = Date.UTC(y, m, 1);
      if (first >= today + span) break;
      firsts.push(first);
      if (firsts.length > 240) break;
    }
    var perMonth = width / (span / 86400000 / 30.44);
    var every = [1, 2, 3, 6, 12].filter(function (n) { return perMonth * n >= 44; })[0] || 12;

    var taken = [document.getElementById('runupFrom'), document.getElementById('statDaysLabel')]
      .filter(Boolean).map(function (el) { return el.getBoundingClientRect(); });
    firsts.forEach(function (first) {
      var at = ((first - today) / span * 100).toFixed(2) + '%';
      var tick = document.createElement('span');
      tick.className = 'runup-tick';
      tick.style.left = at;
      ticks.appendChild(tick);

      var d = new Date(first);
      if (d.getUTCMonth() % every !== 0) return;
      var label = document.createElement('span');
      label.className = 'runup-month';
      label.style.left = at;
      label.textContent = d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : runupDate('month', first);
      names.appendChild(label);
      var box = label.getBoundingClientRect();
      var clash = taken.some(function (r) { return box.left < r.right + 10 && r.left < box.right + 10; });
      if (clash) label.remove();
    });
  }

  // One stop in the tab order for the whole scale; the arrow keys walk it.
  function runupRove(marks, to) {
    Array.prototype.forEach.call(marks.querySelectorAll('.runup-mark'), function (b) {
      b.tabIndex = b === to ? 0 : -1;
    });
  }
  function runupKeys(e) {
    var all = Array.prototype.slice.call(e.currentTarget.querySelectorAll('.runup-mark'));
    var at = all.indexOf(document.activeElement);
    if (at < 0) return;
    var to = at;
    if (e.key === 'ArrowRight') to = Math.min(all.length - 1, at + 1);
    else if (e.key === 'ArrowLeft') to = Math.max(0, at - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = all.length - 1;
    else return;
    e.preventDefault();
    all[to].focus();
  }

  /* What is due at a mark. The same popover as the cost-by picker and the
   * files list, with the same manners: focus moves in, Escape closes it and
   * hands focus back to the mark, tabbing away or pressing elsewhere closes
   * it, and pressing the mark again closes it too. */
  function openRunUpList(btn, g) {
    var wasOpen = openBtn === btn;
    closePop(wasOpen);
    if (wasOpen) return;

    var pop = document.createElement('div');
    pop.className = 'sp-pop runup-pop';
    pop.setAttribute('role', 'group');
    pop.setAttribute('aria-label', btn.getAttribute('aria-label'));
    var list = document.createElement('ul');
    g.tasks.forEach(function (p) {
      var li = document.createElement('li');
      li.appendChild(cell('span', 'when' + (g.late ? ' late' : ''), runupDate('full', p.due)));
      li.appendChild(cell('span', 'what', p.task.name || t('un.untitled')));
      li.appendChild(cell('span', 'who', p.task.owner || ''));
      list.appendChild(li);
    });
    pop.appendChild(list);

    pop.tabIndex = -1;
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closePop(true); }
    });
    pop.addEventListener('focusout', function (e) {
      // Focus going to the mark itself is a press on it, and the click that
      // follows closes the list; closing here would have that click reopen it.
      if (e.relatedTarget === btn) return;
      if (!pop.contains(e.relatedTarget)) closePop(false);
    });

    document.body.appendChild(pop);
    var r = btn.getBoundingClientRect();
    var top = r.bottom + 10;
    if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 10);
    var left = Math.min(r.left - 12, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(8, left) + 'px';
    openPop = pop;
    openBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    pop.focus();
  }

  /* ---------- Empty state ----------
   * A fresh instance has nothing to reconcile, so the overview shows what to
   * do first instead of a grid of dashes. Called from every path that can add
   * or remove the first record, not just from renderOverview: adding a sponsor
   * does not touch the overview but does end the empty state.
   */
  function syncEmptyState() {
    document.body.classList.toggle('is-empty', planIsEmpty());
  }

  // Its own function because the import reads it too, to decide whether there
  // is anything here worth keeping a copy of before it replaces the lot.
  function planIsEmpty() {
    return !state.budgetItems.length && !state.tasks.length &&
      !state.sponsors.length && !state.notes.length;
  }

  // ---------- Overview ----------
  function renderOverview() {
    var total = state.tasks.length;
    var done = state.tasks.filter(function (k) { return k.status === 'done'; }).length;
    var taskPct = total ? Math.round((done / total) * 100) : 0;
    setText('taskBarPct', taskPct + '%');
    setText('statTasks', t('pr.tasksub', { a: done, b: total }));
    document.getElementById('taskBarFill').style.width = taskPct + '%';

    var m = totals();

    // Exact figures, not compact ones. These four are the same numbers as the
    // budget table's totals row, and a page that shows "€5.7K" in one place
    // and "€5,660" in another is a page nobody trusts to reconcile against.
    setText('mCommitted', fmtCur(m.total));
    setText('mCommittedEur', fmtSecondary(m.total));
    setText('mForecast', fmtCur(Math.round(m.forecast)));
    setText('mForecastSub', t('pr.quoted', { a: Number(state.inflationPct) || 0 }));
    setText('mPaid', fmtCur(m.paid));
    setText('mPaidSub', m.total ? t('pr.ofcommitted', { a: Math.round((m.settled / m.total) * 100) }) : '');
    var paidEurEl = document.getElementById('mPaidEur');
    if (paidEurEl) {
      var paidSec = fmtSecondary(m.paid);
      paidEurEl.textContent = paidSec;
      paidEurEl.hidden = !paidSec;
    }
    setText('mOutstanding', fmtCur(m.owing));
    setText('mOutstandingEur', fmtSecondary(m.owing));
    // Only when there is one. It is the difference between the four figures
    // and the arithmetic somebody expects of them, so it is said where that
    // arithmetic stops working and nowhere else.
    var overEl = document.getElementById('mOverpaid');
    if (overEl) {
      overEl.hidden = !(m.overpaid > 0);
      setText('mOverpaid', m.overpaid > 0 ? t('f.overpaidsub', { a: fmtCur(m.overpaid) }) : '');
    }

    var budgetStatEl = document.getElementById('statBudget');
    var budgetFillEl = document.getElementById('budgetBarFill');

    if (m.ceiling > 0) {
      var pct = Math.round((m.total / m.ceiling) * 100);
      budgetStatEl.textContent = pct + '%';
      budgetStatEl.classList.toggle('warn', pct > 100);
      setText('statBudgetSub', t('pr.ceilsub', {
        a: fmtShort(m.total), b: fmtShort(m.ceiling), c: fmtShort(m.ceiling - m.forecast)
      }));
      budgetFillEl.style.width = Math.min(pct, 100) + '%';
      budgetFillEl.classList.toggle('over', pct > 100);
    } else {
      budgetStatEl.textContent = fmtCur(m.total);
      budgetStatEl.classList.remove('warn');
      setText('statBudgetSub', t('pr.noceiling'));
      budgetFillEl.style.width = '0%';
      budgetFillEl.classList.remove('over');
    }

    // The money bar: paid and owed as the two halves of what is committed,
    // drawn against whichever is larger, the commitment or the ceiling, so a
    // plan under its ceiling shows the room it has left and one over it shows
    // the ceiling as a mark it has passed.
    var barMax = Math.max(m.total, m.ceiling, 1);
    document.getElementById('moneyBarPaid').style.width = ((m.settled / barMax) * 100).toFixed(2) + '%';
    document.getElementById('moneyBarOwed').style.width = ((m.owing / barMax) * 100).toFixed(2) + '%';
    var ceilingMark = document.getElementById('moneyBarCeiling');
    ceilingMark.hidden = !(m.ceiling > 0);
    ceilingMark.style.left = ((m.ceiling / barMax) * 100).toFixed(2) + '%';
    ceilingMark.classList.toggle('over', m.ceiling > 0 && m.total > m.ceiling);

    var paidPct = m.total ? Math.round((m.settled / m.total) * 100) : 0;
    setText('paidBarPct', paidPct + '%');
    setText('paidBarSub', t('pr.of', { a: fmtShort(m.settled), b: fmtShort(m.total) }));
    document.getElementById('paidBarFill').style.width = Math.min(paidPct, 100) + '%';

    var upcoming = state.tasks
      .filter(function (t2) { return t2.status !== 'done'; })
      .slice()
      .sort(function (a, b) {
        if (!a.due && !b.due) return 0;
        if (!a.due) return 1;
        if (!b.due) return -1;
        return a.due.localeCompare(b.due);
      })
      .slice(0, 5);

    var list = document.getElementById('upNextList');
    var emptyNote = document.getElementById('upNextEmpty');
    list.innerHTML = '';
    emptyNote.style.display = upcoming.length ? 'none' : 'block';
    upcoming.forEach(function (t3) {
      var li = document.createElement('li');
      li.dataset.taskId = t3.id || '';
      li.appendChild(cell('span', '', t3.name || t('un.untitled')));
      li.appendChild(cell('span', 'who', t3.owner || ''));
      var dueCell = cell('span', 'due', t3.due || '');
      // Late is late where the event is, as everywhere else on this page -
      // and on a planner with no date, where the reader is. This used to
      // compute the first of those inline and skip the second, so a task six
      // years overdue read as ordinary here while the Tasks tab had it in the
      // alarm colour.
      if (t3.due && String(t3.due) < todayISO()) {
        dueCell.classList.add('late');
        // Colour and a heavier weight are the whole of it otherwise, and
        // neither is there to hear or left in forced colours.
        dueCell.appendChild(cell('span', 'sr-only', ' ' + t('k.late')));
      }
      li.appendChild(dueCell);
      list.appendChild(li);
    });
    // A task added, finished or given a date moves a mark on the run-up.
    renderRunUp(daysLeft());
    syncContextBar();
    syncEmptyState();
    emitV2Rendered('overview');
  }

  function syncContextBar() {
    var titleEl = document.getElementById('v2CtxTitle');
    var nameEl = document.getElementById('eventName');
    if (titleEl && nameEl) titleEl.textContent = nameEl.textContent;

    var daysEl = document.getElementById('v2CtxDays');
    if (daysEl) {
      var d = daysLeft();
      if (d !== null && d >= 0 && !isArchived()) {
        daysEl.textContent = t('v2.daystogo', { n: d });
        daysEl.hidden = false;
      } else {
        daysEl.hidden = true;
      }
    }

    var overdueEl = document.getElementById('v2CtxOverdue');
    if (overdueEl) {
      var today = todayISO();
      var overdueCount = state.tasks.filter(function (tk) {
        return tk.status !== 'done' && tk.due && String(tk.due) < today;
      }).length;
      if (overdueCount > 0) {
        overdueEl.textContent = t('v2.overdue', { n: overdueCount });
        overdueEl.hidden = false;
      } else {
        overdueEl.hidden = true;
      }
    }
  }

  function emitV2Rendered(section) {
    document.dispatchEvent(new CustomEvent('soiree:rendered', {
      detail: { section: section, design: readDesign(), lang: LANG }
    }));
  }

  // Small helper for the two-and-three column list rows, which exist so the
  // owner and the date line up down the page instead of being run together
  // into one string.
  function cell(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = text;
    return el;
  }

  // ---------- Watch list ----------
  function renderNotes() {
    var host = document.getElementById('watchList');
    var empty = document.getElementById('watchEmpty');
    host.innerHTML = '';
    empty.style.display = state.notes.length ? 'none' : 'block';

    state.notes.forEach(function (note) {
      var row = document.createElement('div');
      row.className = 'flag';

      var ta = document.createElement('textarea');
      ta.rows = 2;
      ta.value = note.text || '';
      ta.placeholder = t('w.ph');
      ta.addEventListener('input', function () {
        note.text = ta.value;
        save();
      });

      var del = delButton(t('w.del'), function () {
        var at = Array.prototype.indexOf.call(row.parentNode.children, row);
        dropRow(state.notes, note);
        save();
        renderNotes();
        focusAfterRemove(at, '#watchList .flag', 'textarea', 'addWatch');
      });

      row.appendChild(ta);
      row.appendChild(del);
      host.appendChild(row);
    });
    relock();
    syncEmptyState();
  }

  /* The question a destructive click asks, and only when something goes that
   * nothing brings back: the files on a row, or an attribution nobody is told
   * has moved. A row with neither stays one click, which is what the × is
   * for.
   *
   * With a database the row is everybody's, so the dialog says that first and
   * then what goes.
   */
  function confirmLoss(message) {
    return window.confirm(apiMode ? t('d.shared') + ' ' + message : message);
  }

  // "×" is a fine mark to look at and a useless one to hear, so every delete
  // carries a real accessible name.
  function delButton(label, onClick) {
    var b = document.createElement('button');
    b.className = 'del-btn';
    b.type = 'button';
    b.textContent = '×';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }

  /* Where the keyboard goes when a row has been removed.
   *
   * Every list on this page is redrawn from nothing, so the button that was
   * just pressed no longer exists and focus falls to <body> - the top of the
   * document, which from line thirty-seven of a budget is the whole journey
   * back. So the list says where to go instead: the first field of the row
   * that took its place, the last row's if the one removed was the last, and
   * the button that starts another when the list is now empty.
   *
   * Never the next delete button. A row goes without being asked twice and
   * nothing brings it back, so a key held a moment too long would take the
   * neighbour with it.
   */
  function focusAfterRemove(at, rowSel, fieldSel, addId) {
    var rows = document.querySelectorAll(rowSel);
    var row = rows[Math.min(at, rows.length - 1)];
    var el = (row && row.querySelector(fieldSel)) || document.getElementById(addId);
    if (el) el.focus();
  }

  document.getElementById('addWatch').addEventListener('click', function () {
    state.notes.push({ id: uid('n'), text: '' });
    save();
    renderNotes();
  });

  /* Every field that takes a figure is wired here, the three below and the
   * grid's cells alike, so that one typed figure is read one way wherever it
   * is typed. `apply` takes the figure, `shown` spells out what is stored
   * now. `places` is what the field can carry: see parseAmount. `money` says
   * the figure is an amount in the plan's currency, which nothing else here
   * gives away: a quantity carries three decimals of its own and must never
   * gain a currency mark.
   *
   * Nothing is said about a figure that does not read yet, because a
   * half-typed one comes through on every keystroke: "1.500.000" is not a
   * figure until its last digit. The field is judged when it is left.
   */
  function wireAmountInput(inp, places, apply, shown, money) {
    /* What the field says while nobody is in it. An amount says which
     * currency it is in, because a line that reads "25000" in the field and
     * "Rp 25.000" in the cell beside it spells one currency two ways, and
     * the reader has to settle which every time. While somebody is in it the
     * bare figure is back: the currency mark is not what anybody would type,
     * and parseAmount does not read it. */
    function settled() { return money ? fmtAmount(shown()) : shown(); }

    inp.addEventListener('focus', function () {
      // A readonly copy takes the caret and nothing else, and a figure left
      // with a typo in it is kept as typed by the blur handler below.
      // Putting the stored figure over either would undo what the reader did.
      if (inp.readOnly || inp.getAttribute('aria-invalid') === 'true') return;
      var now = String(shown());
      // Nothing to put back on a field that was already showing the bare
      // figure, and returning here leaves whatever is selected selected.
      if (now === inp.value) return;
      inp.value = now;
      // Writing to value collapses the caret to the end and takes the
      // selection with it, including the select-all a browser makes of its
      // own accord when a field is tabbed into. Put back, or tabbing into a
      // money field and typing would append to the figure instead of
      // replacing it.
      inp.setSelectionRange(0, now.length);
    });
    inp.addEventListener('input', function () {
      var v = parseAmount(inp.value, places);
      if (v === null) return;
      inp.removeAttribute('aria-invalid');
      apply(v);
    });
    inp.addEventListener('blur', function () {
      // Nothing can have been typed into a readonly field, so there is
      // nothing to read back. Reading what is drawn in one would mark an
      // archive nobody touched as a figure the page cannot understand.
      if (inp.readOnly) { inp.value = settled(); return; }
      if (parseAmount(inp.value, places) === null) {
        // Left as it was typed rather than put back: a figure with a typo
        // in it is quicker to correct than to type again. What the plan
        // holds is the last reading that made sense, which is what the
        // message says.
        inp.setAttribute('aria-invalid', 'true');
        flash(t('b.badnumber'));
        return;
      }
      inp.removeAttribute('aria-invalid');
      // What was understood, spelled the way every render spells it, so
      // "45,50" comes back as the figure it became.
      inp.value = settled();
    });
    // Drawn here as well, so that what a field says before anybody has been
    // near it is decided in the same place as what it says afterwards.
    inp.value = settled();
  }

  // ---------- Budget settings ----------
  var ceilingInput = document.getElementById('ceilingInput');
  var inflationInput = document.getElementById('inflationInput');
  var rateInput = document.getElementById('rateInput');

  // The scales are the columns': money to the currency's exponent, the
  // buffer to numeric(5,2) and the rate to numeric(18,6).
  wireAmountInput(ceilingInput, MONEY_EXP, function (v) {
    state.ceiling = v;
    save(); renderBudgetTotals(); renderOverview();
  }, function () { return state.ceiling || ''; });
  wireAmountInput(inflationInput, 2, function (v) {
    state.inflationPct = v;
    save(); renderBudgetTotals(); renderOverview();
  }, function () { return state.inflationPct; });
  wireAmountInput(rateInput, 6, function (v) {
    state.fxRate = v;
    save(); renderBudgetTotals(); renderOverview();
  }, function () { return state.fxRate || ''; });

  function renderBudgetTotals() {
    var m = totals();
    setText('sumTotal', fmtCur(m.total));
    setText('sumPaid', fmtCur(m.paid));
    setText('sumOwing', fmtCur(m.owing));
    // Repeated below the table. On a wide screen the grid scrolls sideways and
    // takes its own tfoot with it; on a narrow one the buffer and the headroom
    // are not in the tfoot at all. Either way this is the copy that survives.
    setText('sumTotalAlt', fmtCur(m.total));
    setText('sumOwingAlt', fmtCur(m.owing));
    setText('sumForecast', fmtCur(Math.round(m.forecast)));
    setText('sumHeadroom', m.ceiling > 0 ? fmtCur(Math.round(m.ceiling - m.forecast)) : '–');

    // Rust means outstanding, so it only appears while something is.
    var owingEls = [document.getElementById('sumOwing'), document.getElementById('sumOwingAlt')];
    owingEls.forEach(function (el) { if (el) el.classList.toggle('owing', m.owing > 0); });
    var headroomEl = document.getElementById('sumHeadroom');
    if (headroomEl) {
      headroomEl.classList.toggle('over', m.ceiling > 0 && Math.round(m.ceiling - m.forecast) < 0);
    }
    renderSplit();
    renderSettlement();
    emitV2Rendered('budget-totals');
  }

  // ---------- Sponsors ----------
  function sponsorById(id) {
    for (var i = 0; i < state.sponsors.length; i++) {
      if (state.sponsors[i].id === id) return state.sponsors[i];
    }
    return null;
  }
  function sponsorCode(s) { return (s && s.code ? s.code : '').trim() || t('sp.untitled'); }
  function sponsorLabel(s) {
    if (!s) return t('sp.unassigned');
    var n = (s.name || '').trim();
    return n ? sponsorCode(s) + ' — ' + n : sponsorCode(s);
  }
  function itemCodes(item) {
    return (item.sponsors || []).map(function (id) {
      return sponsorCode(sponsorById(id));
    });
  }

  function renderSponsors() {
    var grid = document.getElementById('sponsorGrid');
    grid.innerHTML = '';
    var shares = sponsorAmounts();
    state.sponsors.forEach(function (sp, at) {
      var row = document.createElement('div');
      row.className = 'sponsor-row';

      var code = document.createElement('input');
      code.type = 'text';
      code.className = 'code-input';
      code.placeholder = t('sp.code');
      code.value = sp.code || '';
      code.addEventListener('input', function () {
        sp.code = code.value;
        save();
        renderBudgetTable();
        renderSplit();
      });

      var name = document.createElement('input');
      name.type = 'text';
      name.className = 'name-input';
      name.placeholder = t('sp.who');
      name.value = sp.name || '';
      name.addEventListener('input', function () {
        sp.name = name.value;
        save();
        renderSplit();
      });

      var amt = document.createElement('span');
      amt.className = 'sp-amt';
      amt.textContent = fmtCur(shares[at].amount);

      var del = delButton(t('sp.del'), function () {
        var id = sp.id;
        // Every line this name was on is re-split by the lines below, which
        // changes who owes what without saying so anywhere.
        var attributed = state.budgetItems.filter(function (i) {
          return (i.sponsors || []).indexOf(id) !== -1;
        }).length;
        if (attributed && !confirmLoss(t('sp.confirmdel', { n: attributed }))) return;
        var at = Array.prototype.indexOf.call(row.parentNode.children, row);
        dropRow(state.sponsors, sp);
        state.budgetItems.forEach(function (i) {
          i.sponsors = (i.sponsors || []).filter(function (x) { return x !== id; });
        });
        save();
        renderSponsors();
        renderBudgetTable();
        renderSplit();
        focusAfterRemove(at, '#sponsorGrid .sponsor-row', '.code-input', 'addSponsor');
      });

      row.appendChild(code);
      row.appendChild(name);
      row.appendChild(amt);
      row.appendChild(del);
      grid.appendChild(row);
    });
    relock();
    syncEmptyState();
  }

  // What one name is down for, and what has been paid against it. Shared
  // lines are divided evenly and both figures are divided the same way: with
  // one Paid figure per line and no record of who handed it over, the even
  // split is the only answer the data supports, and the heading above the
  // reckoning says so. Summed in whole minor units and converted once, so a
  // dozen shared lines cannot drift.
  function sponsorTally(id) {
    var committed = 0, paid = 0;
    state.budgetItems.forEach(function (i) {
      var ids = i.sponsors || [];
      var at = ids.indexOf(id);
      if (at === -1) return;
      var line = lineTotalMinor(i);
      committed += lineShareMinor(line, ids.length, at);
      // Clamped to the line, as the headline figures are. What was paid above
      // what a line committed is not payment towards anybody's share of it.
      paid += lineShareMinor(Math.min(toMinor(i.paid), line), ids.length, at);
    });
    return { committed: committed, paid: paid };
  }

  /* Who is down for what: every name, and what nobody has taken on.
   *
   * One list in one order, read by the figures beside the names and by the
   * final reckoning. Both hand out their whole units in the order this
   * returns them and sort for display only afterwards, which is what stops
   * the same name reading a unit apart in the two lists. The unassigned row
   * belongs in it even though the sponsor grid has no line for it: it is part
   * of the committed total, and an allocation that left it out would hand its
   * rounding to somebody who is not down for it.
   */
  function sponsorRows() {
    var rows = state.sponsors.map(function (sp) {
      var tally = sponsorTally(sp.id);
      return { label: sponsorLabel(sp), committedMinor: tally.committed, paidMinor: tally.paid };
    });
    var loose = 0, loosePaid = 0;
    state.budgetItems.forEach(function (i) {
      if ((i.sponsors || []).length) return;
      var line = lineTotalMinor(i);
      loose += line;
      loosePaid += Math.min(toMinor(i.paid), line);
    });
    if (loose) {
      rows.push({ label: t('sp.unassigned'), committedMinor: loose, paidMinor: loosePaid });
    }
    return rows;
  }

  // The figures beside the names, allocated across the whole committed total
  // so that the column adds up to it. Sponsors come first in `sponsorRows`,
  // so the first entries line up with the grid.
  function sponsorAmounts() {
    var rows = sponsorRows();
    return allocateRows(rows.map(function (r) { return r.committedMinor; }), totals().totalMinor);
  }

  document.getElementById('addSponsor').addEventListener('click', function () {
    state.sponsors.push({ id: uid('s'), code: '', name: '' });
    save();
    renderSponsors();
    renderBudgetTable();
    renderSplit();
  });

  var splitToggle = document.getElementById('splitEvenly');
  splitToggle.addEventListener('change', function () {
    state.splitEvenly = splitToggle.checked;
    save();
    renderSplit();
  });

  var sponsorsToggle = document.getElementById('sponsorsEnabled');
  var SPONSORS_LOCKED_OFF = CONFIG.sponsorsDisabled === true;
  function sponsorsEnabled() {
    return !SPONSORS_LOCKED_OFF && state.sponsorsEnabled !== false;
  }
  function applySponsorsVisibility() {
    var on = sponsorsEnabled();
    document.body.classList.toggle('sponsors-off', !on);
    document.body.classList.toggle('sponsors-locked-off', SPONSORS_LOCKED_OFF);
    if (sponsorsToggle) sponsorsToggle.checked = on;
  }
  if (sponsorsToggle) {
    sponsorsToggle.addEventListener('change', function () {
      if (SPONSORS_LOCKED_OFF) {
        sponsorsToggle.checked = false;
        return;
      }
      state.sponsorsEnabled = sponsorsToggle.checked;
      applySponsorsVisibility();
      applyColWidths();
      save();
      renderBudgetTotals();
      renderOverview();
      emitV2Rendered('budget');
    });
  }

  function renderSplit() {
    var groups = {};
    var order = [];
    function add(key, amount) {
      if (!(key in groups)) { groups[key] = 0; order.push(key); }
      groups[key] += amount;
    }

    // Every amount below is minor units, so the division between sponsors and
    // the percentages further down all run on integers.
    if (state.splitEvenly) {
      state.sponsors.forEach(function (sp) { add(sponsorLabel(sp), 0); });
      state.budgetItems.forEach(function (i) {
        var ids = i.sponsors || [];
        var tot = lineTotalMinor(i);
        if (!ids.length) { add(t('sp.unassigned'), tot); return; }
        ids.forEach(function (id, at) {
          add(sponsorLabel(sponsorById(id)), lineShareMinor(tot, ids.length, at));
        });
      });
    } else {
      state.budgetItems.forEach(function (i) {
        var codes = itemCodes(i);
        var key = codes.length
          ? codes.join(' + ') + (codes.length > 1 ? ' ' + t('sp.shared') : '')
          : t('sp.unassigned');
        add(key, lineTotalMinor(i));
      });
    }

    var list = document.getElementById('splitList');
    list.innerHTML = '';
    var grand = totals().totalMinor;
    // Allocated in the order the rows were gathered, which in the even mode
    // is the order sponsorRows uses, and sorted for display only once the
    // figures are decided. Sorting first and handing the sorted array to the
    // allocation gives the leftover unit to whoever is at the top of this
    // list rather than to the same row the grid gives it to, and one name
    // then reads a whole unit apart in two lists on one screen.
    var shown = allocateRows(order.map(function (k) { return groups[k]; }), grand);
    var entries = order.map(function (k, at) { return { key: k, shown: shown[at] }; });
    entries.sort(function (a, b) { return groups[b.key] - groups[a.key]; });
    entries.forEach(function (e) {
      var k = e.key;
      var li = document.createElement('li');
      var share = e.shown.pct;
      li.appendChild(cell('span', '', k));
      li.appendChild(cell('span', 'amt', fmtCur(e.shown.amount)));
      li.appendChild(cell('span', 'pct', share + '%'));
      // The share again, as a length: five percentages in a column have to be
      // read and compared, five bars are compared by looking.
      var bar = cell('span', 'share', '');
      bar.setAttribute('aria-hidden', 'true');
      var fill = cell('span', 'share-fill' + (k === t('sp.unassigned') ? ' unassigned' : ''), '');
      fill.style.width = share + '%';
      bar.appendChild(fill);
      li.appendChild(bar);
      list.appendChild(li);
    });

    // keep the per-sponsor amounts in the editor in step
    var rows = document.querySelectorAll('#sponsorGrid .sponsor-row');
    var shares = sponsorAmounts();
    state.sponsors.forEach(function (sp, idx) {
      if (rows[idx]) rows[idx].querySelector('.sp-amt').textContent = fmtCur(shares[idx].amount);
    });
  }

  /* ---------- After the event ----------
   * A dated, one-shot thing. The day after, this stops being a plan and
   * becomes the record of what happened, so it reads as one: the closing
   * figures, who took on what and what each of them still owes, and no
   * control that implies anything can still be changed. Recoverable in one
   * deliberate click, in this browser, which is where the flag lives: a date
   * in an environment variable is as likely to be wrong as anything else
   * here, and "something still needs settling" is the normal case, not the
   * exception.
   *
   * With no event date configured there is no "after": every branch below is
   * gated on isPast(), which is false forever when EVENT_DATE is null.
   */
  function renderSettlement() {
    var list = document.getElementById('settleList');
    if (!list || !isPast()) return;

    // Always split shared lines between the people who share them: the
    // question this list answers is "what did each person take on", and a
    // joint line attributed to nobody in particular does not answer it. That
    // is the same arithmetic as the figure beside each sponsor, so the two
    // agree.
    //
    // Three figures per name, because the one this list used to show was the
    // plan: what somebody is down for is not what they have handed over, and
    // settling up is the reason anybody opens this page the day after. What
    // has been paid is attributed the same way the cost is - evenly - since
    // a line carries one Paid figure and no payer, and guessing is worse than
    // saying which rule is in force, which the heading does.
    var rows = sponsorRows();
    var paidMinor = rows.reduce(function (sum, r) { return sum + r.paidMinor; }, 0);
    var shown = allocateRows(rows.map(function (r) { return r.committedMinor; }), totals().totalMinor);
    var paidShown = allocateRows(rows.map(function (r) { return r.paidMinor; }), paidMinor);
    // The two columns are allocated against different totals, so where both
    // land on a half unit the payment can come out a unit above the share it
    // stands against: 10.50 taken on and 10.50 paid, shown as 10 and 11.
    // Nobody can settle from "still open -1", so the payment is the figure
    // that gives way. It reads as a unit less paid, never as more owed than
    // was taken on.
    var entries = rows.map(function (r, at) {
      var paid = Math.min(paidShown[at].amount, shown[at].amount);
      return { row: r, shown: shown[at], paid: paid };
    });
    // Largest share at the top, and only now that every figure is decided.
    // Allocating the sorted list instead would hand the leftover unit to a
    // different name here than beside the names in the sponsor grid, and the
    // record of the evening would say two things about one person.
    entries.sort(function (a, b) { return b.row.committedMinor - a.row.committedMinor; });

    list.innerHTML = '';
    entries.forEach(function (e) {
      var open = e.shown.amount - e.paid;
      var li = document.createElement('li');
      li.appendChild(cell('span', '', e.row.label));
      li.appendChild(cell('span', 'amt', fmtCur(e.shown.amount)));
      li.appendChild(cell('span', 'pct', e.shown.pct + '%'));
      // Under the name rather than beside it: three money figures and a
      // percentage in one row is a row nobody can read on a phone.
      var sub = cell('span', 'settle-sub', '');
      sub.appendChild(cell('span', 'settle-paid', t('ar.paidsofar', { a: fmtCur(e.paid) })));
      sub.appendChild(cell('span', 'settle-open' + (open > 0 ? ' owing' : ''), t('ar.stillopen', { a: fmtCur(open) })));
      li.appendChild(sub);
      list.appendChild(li);
    });
    var empty = document.getElementById('settleEmpty');
    if (empty) empty.style.display = entries.length ? 'none' : 'block';
  }

  /* readOnly rather than disabled wherever the control supports it: a closed
   * ledger still has to be readable, selectable and copyable, and a disabled
   * input is none of those. Selects and checkboxes have no readonly, so those
   * are disabled outright. */
  var editingLocked = false;

  function lockEditing(on) {
    if (!on && !editingLocked) return;
    editingLocked = on;
    var wrap = document.querySelector('.wrap');
    Array.prototype.forEach.call(wrap.querySelectorAll('input, textarea, select'), function (el) {
      // The search is a way of reading the ledger rather than somewhere to
      // write in it, so a closed one keeps it: a box that takes no typing is
      // worse than no box at all.
      if (el.id === 'importFile' || el.id === 'budgetSearch') return;
      if (el.tagName === 'SELECT' || el.type === 'checkbox') el.disabled = on;
      else el.readOnly = on;
    });
    // The two popups are the exception to readOnly: their fields are built on
    // the body when the button is pressed, so there is nothing here to mark,
    // and a browser's own calendar ignores readOnly on a date anyway. The way
    // to leave a closed ledger alone is not to open them.
    Array.prototype.forEach.call(wrap.querySelectorAll('.by-btn, .det-btn'), function (b) { b.disabled = on; });
    // Export stays open — an archive nobody can take a copy of is a worse
    // archive. Import does not: replacing the planner is an edit.
    var imp = document.getElementById('importData');
    if (imp) imp.disabled = on;
  }

  // Rows are rebuilt from scratch on every render, so the lock has to be
  // re-applied to the new controls. Free when nothing is locked.
  function relock() { if (editingLocked) lockEditing(true); }

  function applyMode() {
    var past = isPast();
    var locked = past && !state.reopened;
    document.body.classList.toggle('is-archived', locked);
    document.body.classList.toggle('is-reopened', past && !locked);
    setText('archiveLine', locked ? t('ar.closed') : t('ar.open'));
    setText('reopenPlanner', locked ? t('ar.reopen') : t('ar.close'));
    lockEditing(locked);
    renderCountdown();
  }

  (function () {
    var btn = document.getElementById('reopenPlanner');
    if (!btn) return;
    btn.addEventListener('click', function () {
      state.reopened = !state.reopened;
      // Written immediately rather than on the debounce: this is the one
      // setting someone is likely to change and then close the tab.
      flushSave();
      applyMode();
      renderSettlement();
    });
  })();

  /* ---------- Cost-by picker ----------
   * The popup is appended to the body, so without moving focus into it a
   * keyboard user opening the picker would land on the next cell instead and
   * have to tab the rest of the page to reach it. Assigning a cost to a
   * sponsor is a data operation, not a display preference, so it gets the
   * full treatment: focus in on open, Escape to close back onto the button,
   * and tabbing out dismisses it.
   */
  var openPop = null;
  var openBtn = null;

  function closePop(returnFocus) {
    if (!openPop) return;

    // Take both references and clear the shared state *before* removing the
    // node. Removing a focused element fires focusout synchronously, and that
    // handler calls back in here — while openPop was still set, the re-entrant
    // call ran to completion and nulled openBtn, so by the time the outer call
    // reached focus() there was nothing left to focus and the ring landed on
    // <body>. Clearing first makes the re-entrant call a no-op at the guard.
    var pop = openPop;
    var btn = openBtn;
    openPop = null;
    openBtn = null;

    if (filesView && filesView.pop === pop) {
      filesView.input.remove();
      filesView = null;
    }
    pop.remove();
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (returnFocus) btn.focus();
    }
  }
  document.addEventListener('click', function (e) {
    if (pickingFiles) return;
    if (openPop && !openPop.contains(e.target) && !e.target.classList.contains('by-btn')) closePop();
  });
  window.addEventListener('resize', function () { closePop(); });

  function openPicker(btn, item) {
    closePop();
    var pop = document.createElement('div');
    pop.className = 'sp-pop';

    if (!state.sponsors.length) {
      var none = document.createElement('div');
      none.className = 'pop-note';
      none.style.borderTop = 'none';
      none.textContent = t('sp.none');
      pop.appendChild(none);
    }

    state.sponsors.forEach(function (sp) {
      var label = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = (item.sponsors || []).indexOf(sp.id) !== -1;
      cb.addEventListener('change', function () {
        if (!Array.isArray(item.sponsors)) item.sponsors = [];
        var pos = item.sponsors.indexOf(sp.id);
        if (cb.checked && pos === -1) item.sponsors.push(sp.id);
        if (!cb.checked && pos !== -1) item.sponsors.splice(pos, 1);
        save();
        setByLabel(btn, item);
        renderSplit();
      });
      var txt = document.createElement('span');
      txt.textContent = sponsorLabel(sp);
      label.appendChild(cb);
      label.appendChild(txt);
      pop.appendChild(label);
    });

    var note = document.createElement('div');
    note.className = 'pop-note';
    note.textContent = t('sp.multi');
    pop.appendChild(note);

    pop.tabIndex = -1;
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closePop(true); }
    });
    // Tabbing past the last checkbox dismisses rather than stranding the
    // popup open behind the rest of the page.
    pop.addEventListener('focusout', function (e) {
      if (!pop.contains(e.relatedTarget)) closePop(false);
    });

    document.body.appendChild(pop);
    var r = btn.getBoundingClientRect();
    var top = r.bottom + 4;
    if (top + pop.offsetHeight > window.innerHeight - 8) {
      top = Math.max(8, r.top - pop.offsetHeight - 4);
    }
    var left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(8, left) + 'px';
    openPop = pop;
    openBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    var firstBox = pop.querySelector('input[type="checkbox"]');
    (firstBox || pop).focus();
  }

  function setByLabel(btn, item) {
    var codes = itemCodes(item);
    btn.textContent = codes.length ? codes.join(' · ') : t('sp.unassigned');
    // "Rose" is a name, not an instruction. The column says what it means of
    // it, and the visible text stays inside the label so voice control still
    // reaches the button by what is written on it.
    btn.setAttribute('aria-label', t('c.by') + ': ' + btn.textContent);
    btn.classList.toggle('none', !codes.length);
  }

  /* ---------- Vendor and decide-by ----------
   * Who a line is with, and the date the decision has to be made: the two
   * fields internal/reminders builds its "Decisions to lock in" section from,
   * and the two the grid had nowhere to put. Nowhere is the operative word:
   * DEFAULT_COL_WIDTHS adds up to the page, so a tenth and an eleventh column
   * come out of the nine that are there, and the ones with room to give are
   * the remark and the money.
   *
   * So they sit behind a button in the first cell, beside the paperclip and
   * for the same reason: that column is frozen, so whatever has scrolled away
   * a line still says whether a decision is waiting on it.
   */
  function detailsIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    [6, 12, 18].forEach(function (x) {
      var dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', '12');
      dot.setAttribute('r', '1.9');
      dot.setAttribute('fill', 'currentColor');
      svg.appendChild(dot);
    });
    return svg;
  }

  function addDetailsButton(td, item, tr) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'det-btn';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.appendChild(detailsIcon());
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openDetails(btn, item, tr);
    });
    td.appendChild(btn);
    setDetailsLabel(btn, item);
  }

  // What the button says about the line it is on, which is all the row says
  // about these two fields: whether either is filled in, and whether the date
  // has gone by. A colour alone would say it to nobody using a reader.
  function setDetailsLabel(btn, item) {
    if (!btn) return;
    var late = isLate(item);
    btn.classList.toggle('has-some', !!(item.vendor || item.lockBy));
    btn.setAttribute('aria-label', late ? t('c.details') + ' (' + t('k.late') + ')' : t('c.details'));
    btn.title = btn.getAttribute('aria-label');
  }

  function openDetails(btn, item, tr) {
    closePop();
    var pop = document.createElement('div');
    pop.className = 'sp-pop det-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', t('c.details'));

    function field(key, type, read, write) {
      var wrap = document.createElement('label');
      wrap.className = 'det-field';
      var name = document.createElement('span');
      name.textContent = t(key);
      var inp = document.createElement('input');
      inp.type = type;
      inp.value = read();
      inp.addEventListener('input', function () {
        write(inp.value);
        save();
        // The date decides whether the line is late and the vendor whether
        // the button is lit, and both are read off `item` rather than passed
        // in, so one call covers either field.
        refreshRow(tr, item);
      });
      wrap.appendChild(name);
      wrap.appendChild(inp);
      pop.appendChild(wrap);
      return inp;
    }

    var vendor = field('c.vendor', 'text',
      function () { return item.vendor || ''; },
      function (v) { item.vendor = v; });
    // An emptied date is stored as '' and goes to the API as null, which is
    // how a decision is told it no longer has a deadline (dateField).
    field('c.lockBy', 'date',
      function () { return item.lockBy || ''; },
      function (v) { item.lockBy = v; });

    var note = document.createElement('div');
    note.className = 'pop-note';
    note.textContent = t('c.lockhint');
    pop.appendChild(note);

    pop.tabIndex = -1;
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closePop(true); }
    });
    pop.addEventListener('focusout', function (e) {
      if (pop.contains(e.relatedTarget)) return;
      // A browser opens its own calendar for a date field, and while that is
      // up the page holds no focus at all. Closing on that would take the
      // calendar with it, so only focus landing somewhere else on the page
      // dismisses this.
      if (!e.relatedTarget) return;
      closePop(false);
    });

    document.body.appendChild(pop);
    var r = btn.getBoundingClientRect();
    var top = r.bottom + 4;
    if (top + pop.offsetHeight > window.innerHeight - 8) {
      top = Math.max(8, r.top - pop.offsetHeight - 4);
    }
    var left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(8, left) + 'px';
    openPop = pop;
    openBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    vendor.focus();
  }


  /* ---------- Attachments ----------
   * Files on a budget line or a task: a quote, a receipt, a floor plan.
   *
   * The bytes never touch this origin. The server hands out an address in an
   * object store, signed for one file of one size; the browser sends the file
   * there itself and then tells the server, which goes and looks. A download
   * is an ordinary link that the server turns into a redirect.
   *
   * None of this is part of `state`, and that is the design rather than an
   * omission. A file exists on the server or it does not exist: there is
   * nothing to edit offline, nothing to merge, and nothing to put in this
   * browser's storage. The list comes in with every plan read and is simply
   * replaced.
   *
   * The control sits in the first cell of the row, beside the name, because
   * that column is frozen: whatever else has scrolled away, whether a line has
   * a quote attached is still in view.
   */
  var FILES = (CONFIG.attachments && Number(CONFIG.attachments.maxBytes) > 0)
    ? { maxBytes: Number(CONFIG.attachments.maxBytes) } : null;
  var attachments = [];
  var uploads = [];        // in flight or failed: { key, name, size, sent, phase, error, file, id, final }
  var filesView = null;    // the open list, so a plan read can redraw it: { key, draw }
  var pickingFiles = false;

  function fileKey(kind, id) { return kind + ':' + id; }
  function filesOf(kind, id) {
    var field = kind === 'task' ? 'taskId' : 'budgetItemId';
    return attachments.filter(function (a) { return a[field] === id; });
  }
  // Only once the plan has come from the server: before that this browser does
  // not know whether there is a server, and afterwards it may have lost it.
  function filesOffered() { return !!FILES && apiMode && !sessionGone; }

  // Whether a count of zero on this row is an answer or only ignorance. The
  // list arrives with the plan and with nothing else, so on a page painted
  // from this browser's copy, with the origin away, or a session that ended
  // before the reload, or simply the gap before the first read lands, it is
  // empty because nothing has filled it. A row under an id this browser
  // minted has never been sent and can have no files whatever the page knows,
  // which is the one case where the empty list is the truth.
  function filesUncounted(id) {
    return !!FILES && !apiMode && SERVER_ID.test(String(id));
  }
  function canChangeFiles() {
    return (sessionRole === 'admin' || sessionRole === 'editor') &&
      !document.body.classList.contains('is-archived');
  }

  function takeAttachments(plan) {
    attachments = (plan && Array.isArray(plan.attachments)) ? plan.attachments.slice() : [];
    refreshFileCounts();
    if (filesView) filesView.draw();
  }

  function fmtBytes(n) {
    var units = ['B', 'kB', 'MB', 'GB'];
    var v = Number(n) || 0, i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    var digits = (i === 0 || v >= 100) ? 0 : 1;
    var text;
    try { text = v.toLocaleString(LANG, { maximumFractionDigits: digits }); } catch (e) { text = v.toFixed(digits); }
    return text + ' ' + units[i];
  }

  function clipIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.3-8.2');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function addFilesButton(td, kind, row) {
    if (!filesOffered()) return;
    td.classList.add('has-files');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'files-btn';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('data-files-kind', kind);
    // Read at click time, not captured: the id is this browser's own until the
    // row's first save lands, and the server's from then on.
    btn.appendChild(clipIcon());
    var count = document.createElement('span');
    count.className = 'files-count';
    btn.appendChild(count);
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openFiles(btn, kind, row);
    });
    td.appendChild(btn);
    setFileCount(btn, kind, row.id);
  }

  function setFileCount(btn, kind, id) {
    var n = filesOf(kind, id).length;
    btn.setAttribute('data-files-id', id);
    btn.classList.toggle('has-some', n > 0);
    btn.setAttribute('aria-label', t('f.open', { n: n }));
    btn.title = t('f.open', { n: n });
    btn.querySelector('.files-count').textContent = n > 0 ? String(n) : '';
  }

  // Counts only, without rebuilding a table somebody may be typing in.
  function refreshFileCounts() {
    Array.prototype.forEach.call(document.querySelectorAll('.files-btn'), function (btn) {
      setFileCount(btn, btn.getAttribute('data-files-kind'), mapId(btn.getAttribute('data-files-id')));
    });
  }

  function openFiles(btn, kind, row) {
    closePop();
    var pop = document.createElement('div');
    pop.className = 'sp-pop files-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', t('f.title'));

    var key = function () { return fileKey(kind, row.id); };
    var onServer = function () { return SERVER_ID.test(String(row.id)); };

    var title = document.createElement('div');
    title.className = 'files-title';
    title.textContent = t('f.title');
    pop.appendChild(title);

    var list = document.createElement('ul');
    list.className = 'files-list';
    pop.appendChild(list);

    var foot = document.createElement('div');
    foot.className = 'files-foot';
    pop.appendChild(foot);

    // Outside the popup on purpose. Opening the system's file chooser takes
    // focus away from the page, and an input inside a popup that closes when
    // focus leaves would be removed while somebody is still choosing.
    var input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.className = 'sr-only';
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    document.body.appendChild(input);
    function donePicking() { setTimeout(function () { pickingFiles = false; }, 0); }
    input.addEventListener('change', function () {
      var chosen = Array.prototype.slice.call(input.files || []);
      input.value = '';
      donePicking();
      chosen.forEach(function (file) { startUpload(kind, row, file); });
      if (openPop === pop) pop.focus();
    });
    input.addEventListener('cancel', donePicking);

    function draw() {
      // Redrawing removes whatever was focused inside the list - the button
      // that was just pressed, usually - and an element removed while focused
      // fires focusout with nowhere to go, which is this popup's cue to close.
      // So pressing "remove" shut the list it was pressed in. Park the focus
      // on the popup itself first.
      if (pop.contains(document.activeElement) && document.activeElement !== pop) pop.focus();
      list.textContent = '';
      var files = filesOf(kind, row.id);
      var mine = uploads.filter(function (u) { return u.key === key(); });

      if (!files.length && !mine.length) {
        var none = document.createElement('li');
        none.className = 'files-none';
        none.textContent = t('f.none');
        list.appendChild(none);
      }
      files.forEach(function (a) { list.appendChild(fileRow(a)); });
      mine.forEach(function (u) { list.appendChild(uploadRow(u)); });

      foot.textContent = '';
      if (!canChangeFiles()) {
        if (sessionRole === 'viewer') note(foot, t('f.readonly'));
        return;
      }
      if (!onServer()) { note(foot, t('f.wait')); return; }
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'add-row-btn files-add';
      add.textContent = t('f.add');
      add.addEventListener('click', function () {
        pickingFiles = true;
        input.click();
      });
      foot.appendChild(add);
      note(foot, t('f.limit', { a: fmtBytes(FILES.maxBytes) }));
    }

    function note(parent, text) {
      var n = document.createElement('div');
      n.className = 'pop-note';
      n.textContent = text;
      parent.appendChild(n);
    }

    function fileRow(a) {
      var li = document.createElement('li');
      li.className = 'files-row';
      var href = API_BASE + '/attachments/' + encodeURIComponent(a.id) + '/content';

      var link = document.createElement('a');
      link.className = 'files-name';
      link.textContent = a.name;
      // What the server will show opens beside the planner; everything else is
      // a download, and says so by not pretending to be a page.
      if (a.viewable) {
        link.href = href + '?inline=1';
        link.target = '_blank';
        link.rel = 'noopener';
      } else {
        link.href = href;
      }
      li.appendChild(link);

      var meta = document.createElement('span');
      meta.className = 'files-meta';
      meta.textContent = fmtBytes(a.size);
      li.appendChild(meta);

      if (a.viewable) {
        var dl = document.createElement('a');
        dl.className = 'files-dl';
        dl.href = href;
        dl.textContent = t('f.download');
        li.appendChild(dl);
      }

      if (canChangeFiles()) {
        li.appendChild(delButton(t('f.del', { a: a.name }), function () {
          // Some browsers move focus when their own dialog opens, and this
          // list closes when focus leaves it.
          pickingFiles = true;
          var sure = window.confirm(t('f.confirmdel', { a: a.name }));
          pickingFiles = false;
          if (!sure) return;
          api('DELETE', '/attachments/' + encodeURIComponent(a.id)).then(function (res) {
            // Gone already is gone: somebody else removed it first.
            if (res.status !== 204 && res.status !== 404) {
              if (res.status === 401) { sessionLost(); return; }
              flash(t('f.delfailed'));
              return;
            }
            attachments = attachments.filter(function (x) { return x.id !== a.id; });
            refreshFileCounts();
            draw();
          });
        }));
      }
      return li;
    }

    function uploadRow(u) {
      var li = document.createElement('li');
      li.className = 'files-row files-pending';
      u.ui = null;
      var name = document.createElement('span');
      name.className = 'files-name';
      name.textContent = u.name;
      li.appendChild(name);

      // Deliberately not a live region. One inserted with its text already in
      // it is announced by nothing, and one that stays put while the number
      // climbs would read out every percent of a slow upload.
      var status = document.createElement('span');
      status.className = 'files-meta';
      li.appendChild(status);

      if (u.phase === 'failed') {
        li.classList.add('files-failed');
        status.textContent = u.error;
        if (!u.final) {
          var again = document.createElement('button');
          again.type = 'button';
          again.className = 'link-btn';
          again.textContent = t('f.retry');
          again.addEventListener('click', function () { sendUpload(kind, row, u); });
          li.appendChild(again);
        }
        li.appendChild(delButton(t('f.del', { a: u.name }), function () {
          uploads = uploads.filter(function (x) { return x !== u; });
          draw();
        }));
      } else if (u.phase === 'checking') {
        status.textContent = t('f.checking');
      } else {
        var pct = pctOf(u);
        status.textContent = t('f.sending', { n: pct });
        var bar = document.createElement('progress');
        bar.max = 100;
        bar.value = pct;
        // The name is in the span beside it, which is near the bar without
        // naming it: unlabelled, this is a percentage of nothing.
        bar.setAttribute('aria-label', u.name);
        li.appendChild(bar);
        // Kept so the next tick can move the bar where it stands.
        u.ui = { status: status, bar: bar, pct: pct };
      }
      return li;
    }

    pop.tabIndex = -1;
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); closePop(true); }
    });
    pop.addEventListener('focusout', function (e) {
      if (pickingFiles) return;
      if (!pop.contains(e.relatedTarget)) closePop(false);
    });

    document.body.appendChild(pop);
    draw();
    var r = btn.getBoundingClientRect();
    var top = r.bottom + 4;
    if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 4);
    var left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8);
    pop.style.top = top + 'px';
    pop.style.left = Math.max(8, left) + 'px';

    openPop = pop;
    openBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    filesView = { pop: pop, draw: draw, input: input };
    pop.focus();
  }

  function redrawFiles() { if (filesView) filesView.draw(); }

  function pctOf(u) { return u.size ? Math.min(100, Math.floor((u.sent / u.size) * 100)) : 0; }

  /* A bar that moves moves one number, and moves it where it already is.
   *
   * draw() parks focus on the popup and replaces every row in it. That is
   * right when a row appears or goes, and wrong twenty times a second: it
   * takes the keyboard off whatever was tabbed to, so "Add files" and "Try
   * again" on another row cannot be pressed at all, and a button replaced
   * between mousedown and mouseup never fires its click. Progress is the one
   * change that alters nothing but a figure, so it is written in place -
   * which is also why it is written only when the whole percent has moved.
   */
  function showProgress(u) {
    var ui = u.ui;
    // Not on the screen: no popup open, one open on another row, or one
    // redrawn since. There is nothing to write to and nothing to rebuild for.
    if (!ui || !ui.bar.isConnected) return;
    var pct = pctOf(u);
    if (pct === ui.pct) return;
    ui.pct = pct;
    ui.bar.value = pct;
    ui.status.textContent = t('f.sending', { n: pct });
  }

  function startUpload(kind, row, file) {
    var u = { key: fileKey(kind, row.id), name: file.name, size: file.size, sent: 0,
      phase: 'sending', error: '', file: file, id: null, final: false };
    uploads.push(u);
    // Refused here, before anything is asked of anybody: the server would say
    // the same, after a round trip from the far side of the world.
    if (file.size === 0) { failUpload(u, t('f.empty'), true); return; }
    if (file.size > FILES.maxBytes) { failUpload(u, t('f.toolarge', { a: fmtBytes(FILES.maxBytes) }), true); return; }
    sendUpload(kind, row, u);
  }

  function failUpload(u, message, final) {
    u.phase = 'failed';
    u.error = message;
    u.final = !!final;
    redrawFiles();
  }

  function sendUpload(kind, row, u) {
    u.phase = 'sending';
    u.sent = 0;
    u.error = '';
    u.key = fileKey(kind, row.id);
    redrawFiles();

    var body = { name: u.name, size: u.size, contentType: u.file.type || '' };
    body[kind === 'task' ? 'taskId' : 'budgetItemId'] = row.id;

    api('POST', '/attachments', body).then(function (res) {
      if (res.status !== 201 || !res.body || !res.body.upload) {
        if (res.status === 401) { sessionLost(); failUpload(u, t('f.failed')); return; }
        if (res.status === 413) { failUpload(u, t('f.toolarge', { a: fmtBytes(FILES.maxBytes) }), true); return; }
        if (res.status === 409) { failUpload(u, t('f.full'), true); return; }
        if (res.status === 403) { failUpload(u, t('f.readonly'), true); return; }
        failUpload(u, res.status === 0 ? t('f.network') : t('f.failed'));
        return;
      }
      u.id = res.body.attachment.id;
      var up = res.body.upload;

      // XMLHttpRequest and not fetch, for one reason: fetch cannot report how
      // much of a body has been sent, and on a slow connection a bar that
      // moves is the difference between waiting and giving up.
      var xhr = new XMLHttpRequest();
      xhr.open(up.method || 'PUT', up.url);
      Object.keys(up.headers || {}).forEach(function (name) { xhr.setRequestHeader(name, up.headers[name]); });
      xhr.upload.onprogress = function (e) {
        if (!e.lengthComputable) return;
        u.sent = e.loaded;
        showProgress(u);
      };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) { confirmUpload(u, 0); return; }
        failUpload(u, t('f.failed'));
      };
      xhr.onerror = function () { failUpload(u, t('f.network')); };
      xhr.onabort = xhr.onerror;
      xhr.send(u.file);
    });
  }

  function confirmUpload(u, attempt) {
    u.phase = 'checking';
    redrawFiles();
    api('POST', '/attachments/' + encodeURIComponent(u.id) + '/complete').then(function (res) {
      if (res.status === 200 && res.body) {
        uploads = uploads.filter(function (x) { return x !== u; });
        if (!attachments.some(function (a) { return a.id === res.body.id; })) attachments.push(res.body);
        refreshFileCounts();
        redrawFiles();
        return;
      }
      // The file store did not answer, or the request did not arrive. The
      // file is there and the server has said it will keep the record, so ask
      // again rather than send the whole file a second time.
      if ((res.status === 503 || res.status === 0) && attempt < 5) {
        setTimeout(function () { confirmUpload(u, attempt + 1); }, 2000 * (attempt + 1));
        return;
      }
      if (res.status === 401) sessionLost();
      failUpload(u, res.status === 0 ? t('f.network') : t('f.failed'));
    });
  }

  /* ---------- Text that fits ----------
   * A name or a remark in the budget table grows its row rather than hiding
   * behind a scrollbar. The field used to be as tall as the row and no taller,
   * so "Cetak-cetak all sign & cue cards" showed its first line, half of its
   * second, and a pair of scroll arrows in a cell the width of a thumb.
   *
   * Measured, because CSS cannot do it everywhere yet (field-sizing: content is
   * not in every browser a family owns). And only while it can be measured: a
   * field inside a hidden tab reports a scroll height of zero, and sizing it
   * to that makes the text vanish - so a hidden field is left alone and
   * fitted when its tab is shown. A row somebody has dragged taller keeps its
   * height; this only ever asks for more room, never less than the text needs.
   */
  function fitText(ta) {
    if (!ta || ta.offsetParent === null) return;
    ta.style.height = 'auto';
    // scrollHeight is the text and its padding; the height being set includes
    // the border as well (box-sizing: border-box), so without adding it back
    // the field comes out two pixels short and clips the last descender.
    var border = ta.offsetHeight - ta.clientHeight;
    ta.style.height = (ta.scrollHeight + border) + 'px';
  }

  function fitBudgetText() {
    Array.prototype.forEach.call(document.querySelectorAll('#budgetBody textarea'), fitText);
  }

  var fitQueued = false;
  window.addEventListener('resize', function () {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(function () { fitQueued = false; fitBudgetText(); renderRunUp(daysLeft()); });
  });

  // ---------- Resizing the budget grid ----------
  var MIN_COL = 48;
  var MIN_ROW = 34;

  function applyColWidths() {
    var cols = document.getElementById('budgetCols');
    cols.innerHTML = '';
    var total = 0;
    var showSponsors = sponsorsEnabled();
    state.colWidths.forEach(function (w, idx) {
      var col = document.createElement('col');
      if (idx === 6 && !showSponsors) {
        col.style.display = 'none';
      } else {
        col.style.width = w + 'px';
        total += w;
      }
      cols.appendChild(col);
    });
    var tbl = document.getElementById('budgetTable');
    tbl.style.width = 'max(100%, ' + total + 'px)';
    // A narrower column wraps a name onto more lines, a wider one onto fewer.
    fitBudgetText();
  }

  function initColGrips() {
    var ths = document.querySelectorAll('#budgetTable thead th');
    Array.prototype.forEach.call(ths, function (th, i) {
      if (i >= state.colWidths.length - 1) return; // no handle on the delete column
      if (th.querySelector('.col-grip')) return;
      var grip = document.createElement('div');
      grip.className = 'col-grip';
      grip.title = t('b.gripcol');
      grip.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        grip.setPointerCapture(e.pointerId);
        grip.classList.add('active');
        var startX = e.clientX;
        var startW = state.colWidths[i];

        function move(ev) {
          state.colWidths[i] = Math.max(MIN_COL, Math.round(startW + (ev.clientX - startX)));
          applyColWidths();
        }
        function up() {
          grip.classList.remove('active');
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', up);
          grip.removeEventListener('pointercancel', up);
          save();
        }
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
      });
      th.appendChild(grip);
    });
  }

  function attachRowGrip(td, tr, item) {
    var grip = document.createElement('div');
    grip.className = 'row-grip';
    grip.title = t('b.griprow');
    grip.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('active');
      var startY = e.clientY;
      var startH = tr.getBoundingClientRect().height;

      function move(ev) {
        var h = Math.max(MIN_ROW, Math.round(startH + (ev.clientY - startY)));
        tr.style.height = h + 'px';
        state.rowHeights[item.id] = h;
      }
      function up() {
        grip.classList.remove('active');
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        save();
      }
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    td.appendChild(grip);
  }

  document.getElementById('resetSizes').addEventListener('click', function () {
    state.colWidths = DEFAULT_COL_WIDTHS.slice();
    state.rowHeights = {};
    save();
    applyColWidths();
    renderBudgetTable();
  });

  // A table header over nothing reads as broken, so an empty grid says so in
  // the space the first row will occupy.
  function emptyRow(body, span, text) {
    var tr = document.createElement('tr');
    var td = document.createElement('td');
    td.className = 'empty-cell';
    td.colSpan = span;
    td.textContent = text;
    tr.appendChild(td);
    body.appendChild(tr);
  }

  /* ---------- Looking for one line among forty ----------
   * Not in `state`, and deliberately: everything in there is saved, sent and
   * merged, so a search box kept in it would narrow the grid for everybody
   * else in the plan.
   */
  var budgetSearch = '';

  function shownBudgetItems() {
    if (!budgetSearch) return state.budgetItems.slice();
    return state.budgetItems.filter(function (item) { return lineMatches(item); });
  }

  /* What a line answers to. The item and the remark are written on it, the
   * vendor is behind the details button, and the callsigns are whoever is
   * covering it, so that "everything with this caterer" and "everything I am
   * paying for" are both a name typed into one box.
   */
  function lineMatches(item) {
    var hay = [item.item, item.note, item.vendor].concat(itemCodes(item));
    (item.sponsors || []).forEach(function (id) {
      var sp = sponsorById(id);
      if (sp) hay.push(sp.name);
    });
    return hay.join('\n').toLowerCase().indexOf(budgetSearch) !== -1;
  }

  // The names already on the lines, offered to the search rather than typed
  // out: a callsign is then one keystroke, and a vendor written once is not
  // written a second, slightly different way the search will never join up.
  function budgetNames() {
    var out = [];
    function add(name) {
      var s = String(name == null ? '' : name).trim();
      if (s && out.indexOf(s) === -1) out.push(s);
    }
    state.sponsors.forEach(function (sp) { add(sp.code); });
    state.budgetItems.forEach(function (item) { add(item.vendor); });
    return out;
  }

  function renderBudgetTools(shown) {
    var names = document.getElementById('budgetNames');
    names.innerHTML = '';
    budgetNames().forEach(function (name) {
      var option = document.createElement('option');
      option.value = name;
      names.appendChild(option);
    });
    // Only while something is hidden: a count against every line of the grid
    // is a figure that says nothing and one more thing to read past.
    setText('budgetShown', budgetSearch ? t('b.shown', { a: shown, b: state.budgetItems.length }) : '');
  }

  var budgetSearchBox = document.getElementById('budgetSearch');
  budgetSearchBox.addEventListener('input', function () {
    budgetSearch = budgetSearchBox.value.trim().toLowerCase();
    renderBudgetTable();
  });

  function clearBudgetSearch() {
    if (!budgetSearch) return;
    budgetSearch = '';
    budgetSearchBox.value = '';
  }

  /* ---------- Putting the lines in an order ----------
   * Up and down rather than a drag. A drag wants a pointer, a library and a
   * table that is not scrolling sideways under it; two buttons are reachable
   * from the keyboard, which is where a grid of forty lines is worked anyway.
   */
  function moveIcon(up) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 12 8');
    svg.setAttribute('width', '11');
    svg.setAttribute('height', '7');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', up ? 'M1 6.2 6 1.6 11 6.2' : 'M1 1.8 6 6.4 11 1.8');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.7');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  // An arrow is a fine thing to look at and a useless one to hear, so each of
  // these carries a real name, the way the delete does.
  function moveButton(item, delta, atTheEnd) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'mv-btn ' + (delta < 0 ? 'mv-up' : 'mv-down');
    b.appendChild(moveIcon(delta < 0));
    b.title = t(delta < 0 ? 'b.up' : 'b.down');
    b.setAttribute('aria-label', b.title);
    // Off while a column is sorting the grid: up and down mean the plan's own
    // order, and that is not the order on the screen. The line beside the
    // search says so, and the button next to it puts the grid back.
    b.disabled = atTheEnd || !!budgetSort;
    b.addEventListener('click', function () { moveLine(item, delta); });
    return b;
  }

  function moveLine(item, delta) {
    // The other half of the disabled button above, and the half that matters:
    // a move renumbers the whole list from where the rows sit, so one made in
    // a sorted view would write that sort into everybody's plan.
    if (budgetSort) return;
    var shown = shownBudgetItems();
    var at = shown.indexOf(item);
    var to = at + delta;
    if (at === -1 || to < 0 || to >= shown.length) return;

    // Past the neighbour that can be seen, which is not always the neighbour
    // in the list: a line the search is hiding keeps the place it had, because
    // the renumber below walks the plan in its own order and not this one.
    var list = state.budgetItems;
    var target = shown[to];
    dropRow(list, item);
    list.splice(list.indexOf(target) + (delta > 0 ? 1 : 0), 0, item);

    // A renumber of the whole list rather than a swap of two numbers. Two rows
    // can hold the same position (the column has no unique constraint, and a
    // row created through the API without one sits at 0), so swapping a pair
    // of equal numbers moves nothing. Only the rows whose number really
    // changed become a patch, which for a move of one line is two of them.
    list.forEach(function (row, i) { row.position = i; });
    save();
    renderBudgetTable();
    focusMoveButton(item, delta);
  }

  /* The table is drawn again from nothing, so the button that was pressed no
   * longer exists and focus falls to <body>, which from line thirty-seven of
   * a budget is the whole journey back. Moving a line two places is the usual
   * case, so the keyboard goes to the same button on the row that moved; where
   * that one has arrived at the end of the list it is disabled and cannot take
   * focus, and the one pointing back takes it instead.
   */
  function focusMoveButton(item, delta) {
    var tr = document.querySelectorAll('#budgetBody tr')[budgetRowsOnScreen().indexOf(item)];
    if (!tr) return;
    var same = tr.querySelector(delta < 0 ? '.mv-up' : '.mv-down');
    var back = tr.querySelector(delta < 0 ? '.mv-down' : '.mv-up');
    var el = same && !same.disabled ? same : back;
    if (el) el.focus();
  }

  /* ---------- Reading the grid in the order of a column ----------
   * A view of the ledger, like the search above it and for the same reason: it
   * is a variable beside `state` rather than in it, because everything in
   * `state` is saved, sent and merged, and one person reading the lines by
   * what is still owed on them must not reorder the grid for everybody else.
   * `position`, which is the order the plan is in, is never written here.
   *
   * Which is also why the arrows in the last cell are off while this is on:
   * they move a line in the plan's order, and that is not the order being
   * looked at.
   */
  var budgetSort = null;   // { col: one of BUDGET_SORTS, dir: 1 up, -1 down }

  /* The columns that can be read in an order of their own, by the place their
   * heading sits in the row: index.html has a button in each of these eight
   * and nothing in the ninth, which holds the row's own controls.
   *
   * A column says which kind it is rather than being guessed at: money read
   * as words puts 1,000 before 900, and the money here is read in whole minor
   * units, the same figures the row and the totals are drawn from, so the
   * order on the screen is the order of what the screen is showing.
   */
  var BUDGET_SORTS = [
    { name: 'c.item', text: function (i) { return i.item; } },
    { name: 'c.unit', num: function (i) { return toMinor(i.unit); } },
    { name: 'c.qty', num: function (i) { return Number(i.qty) || 0; } },
    { name: 'f.committed', num: lineTotalMinor },
    { name: 'f.paid', num: function (i) { return toMinor(i.paid); } },
    { name: 'f.outstanding', num: function (i) { return lineTotalMinor(i) - toMinor(i.paid); } },
    { name: 'c.by', text: function (i) { return itemCodes(i).join(' '); } },
    { name: 'c.remarks', text: function (i) { return i.note; } }
  ];

  function eachSortHeading(fn) {
    Array.prototype.forEach.call(document.querySelectorAll('#budgetTable thead th'), function (th, at) {
      var btn = th.querySelector('.sort-btn');
      if (btn && BUDGET_SORTS[at]) fn(th, btn, BUDGET_SORTS[at]);
    });
  }

  eachSortHeading(function (th, btn, col) {
    btn.addEventListener('click', function () { sortBudgetBy(col); });
  });

  /* Three presses and back where it started. A column that could only be read
   * one way round and never put back would be a grid somebody had to reload
   * the page to get out of.
   */
  function sortBudgetBy(col) {
    if (!budgetSort || budgetSort.col !== col) budgetSort = { col: col, dir: 1 };
    else if (budgetSort.dir > 0) budgetSort.dir = -1;
    else budgetSort = null;
    renderBudgetTable();
  }

  function clearBudgetSort() { budgetSort = null; }

  document.getElementById('budgetSortOff').addEventListener('click', function () {
    var was = budgetSort;
    clearBudgetSort();
    renderBudgetTable();
    // This button goes when the sort does, and focus would fall to <body>.
    // Back to the heading the order came from, which is where the next press
    // would be made anyway.
    if (was) focusSortHeading(was.col);
  });

  function focusSortHeading(col) {
    var target = null;
    eachSortHeading(function (th, btn, c) { if (c === col) target = btn; });
    // A phone does not draw the heading row at all, so on one there is nothing
    // to go back to: the search is drawn at every width and takes the keyboard
    // rather than leaving it on <body>.
    if (target && target.offsetParent) target.focus();
    else budgetSearchBox.focus();
  }

  /* The lines as the screen is showing them. Deliberately not the same list as
   * shownBudgetItems(), which stays in the plan's order: that one is what a
   * move works in, and the two must not become one function that means both.
   */
  function budgetRowsOnScreen() {
    var rows = shownBudgetItems();
    if (!budgetSort) return rows;
    var col = budgetSort.col;
    var dir = budgetSort.dir;
    // Decorated with the place each line has in the plan. Array.sort is not
    // required to be stable in every browser this is written for, and two
    // lines a column cannot tell apart have to stay in the order the rest of
    // the plan has them in.
    return rows.map(function (row, at) { return { row: row, at: at }; })
      .sort(function (a, b) { return compareLines(col, a.row, b.row, dir) || a.at - b.at; })
      .map(function (e) { return e.row; });
  }

  function compareLines(col, a, b, dir) {
    if (col.num) return (col.num(a) - col.num(b)) * dir;
    var x = String(col.text(a) == null ? '' : col.text(a)).trim();
    var y = String(col.text(b) == null ? '' : col.text(b)).trim();
    // A line nobody has filled that column in on is not the first word in it
    // and not the last: it is unfilled, and it goes to the bottom whichever
    // way round the column is being read. A spreadsheet does the same.
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    // The language the page is in rather than the locale the figures are in:
    // this is about words, and which letter follows which is a language's
    // business.
    return x.localeCompare(y, LANG) * dir;
  }

  function renderBudgetSort() {
    eachSortHeading(function (th, btn, col) {
      var on = budgetSort && budgetSort.col === col;
      th.setAttribute('aria-sort', on ? (budgetSort.dir > 0 ? 'ascending' : 'descending') : 'none');
      btn.title = t('b.sortby', { a: t(col.name) });
      // The mark is the same chevron the row's own arrows are drawn with, and
      // it is drawn rather than written: a heading's textContent is the name
      // of the column and nothing else.
      var mark = btn.querySelector('.sort-mark');
      mark.textContent = '';
      if (on) mark.appendChild(moveIcon(budgetSort.dir > 0));
    });

    var off = document.getElementById('budgetSortOff');
    off.hidden = !budgetSort;
    off.title = t('b.sortofftip');

    /* Said in words as well as in `aria-sort`, because the rows are redrawn
     * under a reader that is somewhere else on the page entirely. Written only
     * when it has really changed: this runs on every render, and a live region
     * rewritten by a plan arriving from the server would read the order out
     * again to somebody who had not touched it.
     */
    var line = document.getElementById('budgetSorted');
    var saying = budgetSort
      ? t(budgetSort.col.num
        ? (budgetSort.dir > 0 ? 'b.sortlow' : 'b.sorthigh')
        : (budgetSort.dir > 0 ? 'b.sortaz' : 'b.sortza'), { a: t(budgetSort.col.name) })
      : '';
    if (line.textContent !== saying) line.textContent = saying;
  }

  function renderBudgetTable() {
    var body = document.getElementById('budgetBody');
    body.innerHTML = '';
    var shown = budgetRowsOnScreen();
    if (!state.budgetItems.length) {
      emptyRow(body, 9, t('b.empty'));
    } else if (!shown.length) {
      // A grid that has gone empty under a search reads as a planner that has
      // lost the lines, unless it says which of the two this is.
      emptyRow(body, 9, t('b.nomatch'));
    }
    shown.forEach(function (item, at) {
      var tr = document.createElement('tr');
      tr.dataset.itemId = item.id || '';

      /* `nameKey` is the column's heading, on the field rather than above it.
       * A cell is named by the <th> above it only while the table is read as a
       * table: tabbing along the row, and on a phone where the row is a card
       * and the heading is not drawn at all, the field is announced with no
       * name - three money spinners in a row and nothing saying which is
       * which. So every field carries the name itself. */
      function textCell(key, nameKey, cls) {
        var td = document.createElement('td');
        if (cls) td.className = cls;
        var inp = document.createElement('textarea');
        inp.rows = 1;
        inp.setAttribute('aria-label', t(nameKey));
        inp.value = item[key] || '';
        inp.addEventListener('input', function () {
          item[key] = inp.value;
          save();
          fitText(inp);
        });
        td.appendChild(inp);
        return td;
      }

      // `money` is the column's, said outright rather than read off `places`,
      // which the one column here that is not money shares the shape of.
      // `hold` is the column's own limit, for that same figure, the one here
      // that is neither money nor read back through a money parser: without
      // it the total on this screen is computed from a number the plan cannot
      // store.
      function numCell(key, nameKey, places, money, hold) {
        var td = document.createElement('td');
        td.className = 'num-cell';
        var inp = document.createElement('input');
        // A text field read by parseAmount rather than a number field, which
        // reads a comma or a point by the language of the browser's own
        // menus: not the page's, and not the typist's. inputmode still asks a
        // phone for the digit keyboard.
        inp.type = 'text';
        inp.inputMode = 'decimal';
        inp.autocomplete = 'off';
        inp.setAttribute('aria-label', t(nameKey));
        wireAmountInput(inp, places, function (v) {
          item[key] = hold ? hold(v) : v;
          save();
          refreshRow(tr, item);
          renderBudgetTotals();
          renderOverview();
        }, function () { return Number(item[key]) || 0; }, money);
        td.appendChild(inp);
        return td;
      }

      var tdItem = textCell('item', 'c.item', 'item-cell');
      // Money carries the currency's own decimals: a quote with cents is an
      // ordinary quote, and a field that reads two of them as a thousands
      // group would turn one into a hundred.
      var tdUnit = numCell('unit', 'c.unit', MONEY_EXP, true);
      // Three decimals rather than whole cases: a third of a case and a
      // per-head figure divided out are both ordinary, and the column keeps
      // them. Not money, so no currency: three of these are a quantity and
      // never three tenths of a cent.
      var tdQty = numCell('qty', 'c.qty', 3, false, toQty);

      var tdTotal = document.createElement('td');
      tdTotal.className = 'calc strong';

      var tdPaid = numCell('paid', 'f.paid', MONEY_EXP, true);

      var tdOwing = document.createElement('td');
      tdOwing.className = 'calc';

      var tdBy = document.createElement('td');
      var byBtn = document.createElement('button');
      byBtn.className = 'by-btn';
      byBtn.type = 'button';
      byBtn.setAttribute('aria-haspopup', 'true');
      byBtn.setAttribute('aria-expanded', 'false');
      setByLabel(byBtn, item);
      byBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openPicker(byBtn, item);
      });
      tdBy.appendChild(byBtn);

      var tdNote = textCell('note', 'c.remarks', 'note-cell');

      var tdDel = document.createElement('td');
      tdDel.className = 'del-cell';
      // The column heading travels with the cell. A phone stacks this row into
      // a card with no header above it, and the label has to come from the
      // string table rather than from the stylesheet to stay translatable.
      label(tdUnit, 'c.unit');
      label(tdQty, 'c.qty');
      label(tdTotal, 'f.committed');
      label(tdPaid, 'f.paid');
      label(tdOwing, 'f.outstanding');
      label(tdBy, 'c.by');
      label(tdNote, 'c.remarks');
      // Three buttons under one heading now, which is what the heading says.
      // A phone draws this cell as the foot of the entry, where that heading
      // is the only thing naming what the three of them are for.
      label(tdDel, 'c.rowtools');
      var tools = document.createElement('div');
      tools.className = 'row-tools';
      var stack = document.createElement('div');
      stack.className = 'mv-stack';
      stack.appendChild(moveButton(item, -1, at === 0));
      stack.appendChild(moveButton(item, 1, at === shown.length - 1));
      tools.appendChild(stack);
      tdDel.appendChild(tools);
      tools.appendChild(delButton(t('b.del'), function () {
        // The row's files go with it, out of the plan and then out of the
        // bucket, and they are in neither the export nor the backup. Asked
        // either way where they cannot be counted: the delete is queued
        // against the copy on the screen and takes them when the origin is
        // back, which is the moment the loss is least visible.
        var files = filesOf('budget', item.id).length;
        if (filesUncounted(item.id)) {
          if (!confirmLoss(t('b.confirmdelunknown'))) return;
        } else if (files && !confirmLoss(t('b.confirmdel', { n: files }))) return;
        var at = Array.prototype.indexOf.call(tr.parentNode.children, tr);
        dropRow(state.budgetItems, item);
        save();
        renderBudgetTable();
        renderBudgetTotals();
        renderOverview();
        focusAfterRemove(at, '#budgetBody tr', 'textarea', 'addBudgetRow');
      }));

      addDetailsButton(tdItem, item, tr);
      addFilesButton(tdItem, 'budget', item);

      tr.appendChild(tdItem);
      tr.appendChild(tdUnit);
      tr.appendChild(tdQty);
      tr.appendChild(tdTotal);
      tr.appendChild(tdPaid);
      tr.appendChild(tdOwing);
      tr.appendChild(tdBy);
      tr.appendChild(tdNote);
      tr.appendChild(tdDel);
      body.appendChild(tr);

      if (state.rowHeights[item.id]) tr.style.height = state.rowHeights[item.id] + 'px';
      attachRowGrip(tdItem, tr, item);
      refreshRow(tr, item);
    });
    renderBudgetTools(shown.length);
    renderBudgetSort();
    relock();
    syncEmptyState();
    fitBudgetText();
    emitV2Rendered('budget');
  }

  function label(td, key) { td.setAttribute('data-label', t(key)); }

  function refreshRow(tr, item) {
    // Whole minor units, as everywhere else: the difference decides both the
    // wording and whether the row counts as settled, and a fraction of a cent
    // of floating-point error must not decide either.
    var tot = lineTotalMinor(item);
    var owing = tot - toMinor(item.paid);
    tr.children[3].textContent = fmtCur(toMajor(tot));
    // A bare "-€500" in a column headed Outstanding reads as a credit against
    // everything else, which is exactly what it is not. The word says which
    // way the line is out, so that the one thing to do about it - raise the
    // unit price to the invoice - is the obvious one.
    tr.children[5].textContent = owing < 0
      ? t('f.overpaid', { a: fmtCur(toMajor(-owing)) })
      : fmtCur(toMajor(owing));
    tr.children[5].classList.toggle('owing', owing > 0);
    tr.children[5].classList.toggle('over', owing < 0);
    // Paid in full: the line is settled, and the figure that said what was
    // owed says so in the colour of money paid rather than as a bare zero.
    // Paid past full is not that, and must not be dressed as it.
    tr.classList.toggle('settled', tot > 0 && owing === 0);
    // A decide-by date that has gone by with nothing paid against the line,
    // which is the reminder digest's own rule: money against a line is the
    // decision having been made, so a paid line is never late for it. Paying
    // it is one of the things that happens in this row, which is why the
    // marker is settled here and not only where the date is typed.
    tr.classList.toggle('late', isLate(item));
    setDetailsLabel(tr.querySelector('.det-btn'), item);
  }

  function isLate(item) {
    return !!item.lockBy && !(Number(item.paid) || 0) && String(item.lockBy) < todayISO();
  }

  // After every line there is, rather than the length of the list: the two
  // part company the moment a plan holds a row the API created without a
  // position of its own.
  function endPosition(list) {
    var max = -1;
    list.forEach(function (row) {
      var p = Number(row.position) || 0;
      if (p > max) max = p;
    });
    return max + 1;
  }

  document.getElementById('addBudgetRow').addEventListener('click', function () {
    // A new line is empty, so it answers to no search: leaving one on would
    // make this a button that adds a line nobody can see or type into. A
    // column sorting the grid is the same button by another route: an empty
    // line read by what is owed on it lands at an end nobody is looking at.
    clearBudgetSearch();
    clearBudgetSort();
    state.budgetItems.push({
      id: uid('b'), item: '', unit: 0, qty: 1, paid: 0,
      sponsors: [], note: '', vendor: '', lockBy: '',
      // The end of the order, which is the end of the list only until
      // somebody moves a line.
      position: endPosition(state.budgetItems)
    });
    save();
    renderBudgetTable();
    renderBudgetTotals();
    renderOverview();
  });

  // ---------- Tasks ----------
  var currentFilter = 'all';
  var STATUS_KEYS = { 'not-started': 'k.notstarted', 'in-progress': 'k.inprogress', 'done': 'k.done' };

  function setFilter(name) {
    currentFilter = name;
    Array.prototype.forEach.call(document.querySelectorAll('#taskFilters .pill'), function (b) {
      var on = b.dataset.filter === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderTasksTable();
  }

  Array.prototype.forEach.call(document.querySelectorAll('#taskFilters .pill'), function (btn) {
    btn.addEventListener('click', function () { setFilter(btn.dataset.filter); });
  });

  /* Today's date where the event is, as YYYY-MM-DD, so that "late" means the
   * same thing on every screen - and on a planner with no date, the reader's
   * own today, which is the only one there is. */
  function todayISO() {
    if (EVENT) return new Date(Date.now() + EVENT.offsetMinutes * 60000).toISOString().slice(0, 10);
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /* A row says what state it is in without being read: the stylesheet draws a
   * done task struck through and quiet, one in progress with the lamp at its
   * edge, and a late date in the alarm colour. Set here, on the row, so a
   * change of status or date repaints one row and not the table under a
   * cursor. */
  function markTaskRow(tr, task) {
    var late = !!task.due && task.status !== 'done' && String(task.due) < todayISO();
    tr.setAttribute('data-status', task.status || 'not-started');
    tr.classList.toggle('late', late);
    // The alarm colour on the date is the only thing that says the day has
    // passed, and a colour is neither read out nor kept in forced colours, so
    // the field's own name carries the word as well.
    var due = tr.querySelector('input[type="date"]');
    if (due) due.setAttribute('aria-label', late ? t('k.due') + ', ' + t('k.late') : t('k.due'));
  }

  // How many of each, beside the filter that would show them.
  function renderTaskCounts() {
    var counts = { all: state.tasks.length, 'not-started': 0, 'in-progress': 0, done: 0 };
    state.tasks.forEach(function (task) { if (task.status in counts) counts[task.status] += 1; });
    Array.prototype.forEach.call(document.querySelectorAll('#taskFilters .pill-count'), function (el) {
      el.textContent = counts[el.getAttribute('data-count')] || 0;
    });
  }

  function renderTasksTable() {
    var body = document.getElementById('tasksBody');
    body.innerHTML = '';
    var shown = 0;
    renderTaskCounts();
    state.tasks.forEach(function (task) {
      if (currentFilter !== 'all' && task.status !== currentFilter) return;
      shown++;
      var tr = document.createElement('tr');
      tr.dataset.taskId = task.id || '';

      var tdName = document.createElement('td');
      var nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.setAttribute('aria-label', t('k.task'));
      nameInput.value = task.name;
      nameInput.title = task.name || '';
      nameInput.addEventListener('input', function () {
        task.name = nameInput.value;
        nameInput.title = nameInput.value;
        save();
      });
      tdName.appendChild(nameInput);

      var tdOwner = document.createElement('td');
      if (plannerPeople.length > 0) {
        var ownerSelect = document.createElement('select');
        ownerSelect.className = 'owner-select';
        ownerSelect.setAttribute('aria-label', t('k.owner'));
        var optNone = document.createElement('option');
        optNone.value = '';
        optNone.textContent = t('k.unassigned');
        ownerSelect.appendChild(optNone);

        var matched = false;
        plannerPeople.forEach(function (person) {
          var opt = document.createElement('option');
          opt.value = person.id;
          opt.textContent = person.email;
          if (task.ownerUserId && task.ownerUserId === person.id) {
            opt.selected = true;
            matched = true;
          }
          ownerSelect.appendChild(opt);
        });
        if (!matched && task.owner) {
          var optLegacy = document.createElement('option');
          optLegacy.value = '__legacy__';
          optLegacy.textContent = t('k.customOwner', { a: task.owner });
          optLegacy.selected = true;
          ownerSelect.appendChild(optLegacy);
        }
        ownerSelect.addEventListener('change', function () {
          var val = ownerSelect.value;
          if (!val) {
            task.ownerUserId = '';
            task.owner = '';
          } else if (val !== '__legacy__') {
            var person = null;
            for (var pi = 0; pi < plannerPeople.length; pi++) {
              if (plannerPeople[pi].id === val) { person = plannerPeople[pi]; break; }
            }
            if (person) {
              task.ownerUserId = person.id;
              task.owner = person.email;
            }
          }
          save();
          renderOverview();
          emitV2Rendered('tasks');
        });
        tdOwner.appendChild(ownerSelect);
      } else {
        var ownerInput = document.createElement('input');
        ownerInput.type = 'text';
        ownerInput.setAttribute('aria-label', t('k.owner'));
        ownerInput.value = task.owner || '';
        ownerInput.addEventListener('input', function () {
          task.owner = ownerInput.value;
          task.ownerUserId = '';
          save();
          renderOverview();
        });
        tdOwner.appendChild(ownerInput);
      }

      var tdDue = document.createElement('td');
      var dueInput = document.createElement('input');
      dueInput.type = 'date';
      dueInput.setAttribute('aria-label', t('k.due'));
      dueInput.value = task.due || '';
      dueInput.addEventListener('input', function () {
        task.due = dueInput.value;
        save();
        markTaskRow(tr, task);
        renderOverview();
        // The one gesture on this page that makes a deadline reminder obvious:
        // somebody has just written a date they intend to be held to.
        if (dueInput.value) offerPush();
      });
      tdDue.appendChild(dueInput);

      var tdStatus = document.createElement('td');
      var statusSelect = document.createElement('select');
      statusSelect.className = 'status-select';
      statusSelect.setAttribute('aria-label', t('k.status'));
      Object.keys(STATUS_KEYS).forEach(function (key) {
        var opt = document.createElement('option');
        opt.value = key;
        opt.textContent = t(STATUS_KEYS[key]);
        if (task.status === key) opt.selected = true;
        statusSelect.appendChild(opt);
      });
      statusSelect.addEventListener('change', function () {
        task.status = statusSelect.value;
        save();
        markTaskRow(tr, task);
        renderTaskCounts();
        renderOverview();
        if (currentFilter !== 'all') {
          // The row has left the view this filter describes, so there is no
          // row to go back to. The filter that excluded it is where the
          // person is now standing.
          renderTasksTable();
          var pill = document.querySelector('#taskFilters .pill.active');
          if (pill) pill.focus();
        }
      });
      tdStatus.appendChild(statusSelect);

      var tdDel = document.createElement('td');
      tdDel.className = 'del-cell';
      tdDel.appendChild(delButton(t('k.del'), function () {
        var files = filesOf('task', task.id).length;
        if (filesUncounted(task.id)) {
          if (!confirmLoss(t('k.confirmdelunknown'))) return;
        } else if (files && !confirmLoss(t('k.confirmdel', { n: files }))) return;
        var at = Array.prototype.indexOf.call(tr.parentNode.children, tr);
        dropRow(state.tasks, task);
        save();
        renderTasksTable();
        renderOverview();
        focusAfterRemove(at, '#tasksBody tr', 'input', 'addTaskRow');
      }));

      addFilesButton(tdName, 'task', task);

      tr.appendChild(tdName);
      tr.appendChild(tdOwner);
      tr.appendChild(tdDue);
      tr.appendChild(tdStatus);
      tr.appendChild(tdDel);
      // After the cells are in it, because the mark reaches into the row for
      // the date field it names.
      markTaskRow(tr, task);
      body.appendChild(tr);
    });
    if (!shown) {
      emptyRow(body, 5, t(state.tasks.length ? 'k.nofilter' : 'k.empty'));
    }
    relock();
    syncEmptyState();
    emitV2Rendered('tasks');
  }

  document.getElementById('addTaskRow').addEventListener('click', function () {
    state.tasks.push({ id: uid('t'), name: '', owner: '', ownerUserId: '', due: '', status: 'not-started' });
    save();
    setFilter('all');
    renderOverview();
  });

  /* ---------- First run ----------
   * Each step does the thing it names rather than explaining where to find
   * it: the button moves to the Budget tab and starts the record.
   */
  function startStep(id, fn) {
    var btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', fn);
  }
  startStep('startCeiling', function () {
    showTab('budget');
    ceilingInput.focus();
    ceilingInput.select();
  });
  startStep('startSponsor', function () {
    showTab('budget');
    document.getElementById('addSponsor').click();
    var first = document.querySelector('#sponsorGrid .code-input');
    if (first) first.focus();
  });
  startStep('startLine', function () {
    showTab('budget');
    document.getElementById('addBudgetRow').click();
    var first = document.querySelector('#budgetBody textarea');
    if (first) first.focus();
  });

  // ---------- Data portability ----------
  // Its own function because the settings are a row like any other now: a
  // reconcile can bring somebody else's ceiling in, and these four controls
  // are where it has to land.
  function renderSettingsInputs() {
    ceilingInput.value = state.ceiling || '';
    inflationInput.value = state.inflationPct;
    rateInput.value = state.fxRate || '';
    splitToggle.checked = !!state.splitEvenly;
    applySponsorsVisibility();
    // Everything written above is a figure by construction, so none of these
    // is still the one that could not be read. A grid cell loses that mark
    // with the row rebuilt around it; these three outlive every render, and
    // a field announced as invalid while showing a good figure is the noise
    // the step attributes used to make.
    [ceilingInput, inflationInput, rateInput].forEach(function (inp) {
      inp.removeAttribute('aria-invalid');
    });
  }

  function renderAll() {
    renderSettingsInputs();
    applySponsorsVisibility();
    syncEmptyState();
    renderSponsors();
    applyColWidths();
    renderBudgetTable();
    renderBudgetTotals();
    renderTasksTable();
    renderNotes();
    renderOverview();
    applyMode();
  }

  /* ---------- The status line ----------
   * One element, two kinds of message, and a precedence between them so they
   * cannot erase each other. A flash reports something that just happened and
   * stops being true a few seconds later. A sticky message is a condition that
   * is still true — writes are not reaching the server — and has to outlive
   * every flash, or the one piece of news worth having disappears behind
   * "Exported soiree-2030-06-12.json".
   */
  var FLASH_MS = 6000;
  var stickyMsg = '';
  var updateReady = false;   // the server is serving code newer than this page's
  var flashToken = 0;
  var flashUntil = 0;

  function paintMsg(text, problem) {
    var el = document.getElementById('dataMsg');
    if (!el) return;
    el.textContent = text;
    // The same element, moved. Thirteen points of secondary ink under the
    // export buttons is the right weight for "Exported soiree-2030-06-12.json"
    // and the wrong one for "your changes are not reaching the server": the
    // second is still true a minute later, and the person it concerns is
    // looking at the grid, not at the foot of the page. The stylesheet takes
    // it from there.
    el.classList.toggle('problem', !!problem);
  }

  function flash(msg, problem) {
    paintMsg(msg, problem);
    flashUntil = Date.now() + FLASH_MS;
    var mine = ++flashToken;
    setTimeout(function () {
      // Only if nothing newer has taken the element in the meantime.
      if (mine === flashToken) paintMsg(stickyMsg, !!stickyMsg);
    }, FLASH_MS);
  }

  function setSticky(msg) {
    msg = msg || '';
    // Newer code on the server outlives everything else that lands here: the
    // write loop clears this slot on every pass that gets through, and nothing
    // on this page can put it right. So it is restored here rather than
    // restated at each of the places that empty the slot. It also waits its
    // turn: whatever is in the slot was put there by a condition that is still
    // true, and this goes in only once that condition lifts.
    if (!msg && updateReady) msg = t('d.updated');
    if (stickyMsg === msg) return;
    stickyMsg = msg;
    // Every sticky message is painted as the same kind of thing: a condition
    // that is still true, and stays true until somebody acts on it.
    if (Date.now() >= flashUntil) paintMsg(stickyMsg, !!stickyMsg);
  }

  /* The planner as a file. Its own function because the import takes one for
   * itself before it replaces anything: the server keeps no undo, and the
   * files on the rows it removes are in neither the export nor the backup.
   * Answers with the filename, or null where the browser would not save it.
   */
  function downloadPlan() {
    var json = JSON.stringify(state, null, 2);
    var filename = 'soiree-' + new Date().toISOString().slice(0, 10) + '.json';
    try {
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return filename;
    } catch (e) {
      console.log(json);
      return null;
    }
  }

  /* What replacing the planner with a file takes away: the rows the server
   * holds whose ids the file does not name, and the attachments on them. A
   * file written by another browser, or by cmd/soiree-import, names none of
   * them, so the answer is usually everything, which is a number worth
   * reading before saying yes rather than working out afterwards.
   */
  function replacedRows(incoming) {
    var out = { budgetItems: 0, tasks: 0, files: 0 };
    [['budgetItems', 'budget'], ['tasks', 'task']].forEach(function (pair) {
      var keeping = {};
      (incoming[pair[0]] || []).forEach(function (row) {
        if (row && row.id) keeping[row.id] = true;
      });
      Object.keys(shadow[pair[0]]).forEach(function (id) {
        if (keeping[id]) return;
        out[pair[0]]++;
        out.files += filesOf(pair[1], id).length;
      });
    });
    return out;
  }

  document.getElementById('exportData').addEventListener('click', function () {
    flushSave();
    var filename = downloadPlan();
    flash(filename ? t('d.exported', { a: filename }) : t('d.exportfail'));
  });

  var importFile = document.getElementById('importFile');
  document.getElementById('importData').addEventListener('click', function () {
    importFile.click();
  });
  importFile.addEventListener('change', function () {
    var f = importFile.files && importFile.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      // Clear the input first, not last. An <input type="file"> fires no
      // change event when the same filename is picked again, so leaving a
      // rejected or cancelled file in place meant a second attempt at the
      // same file did nothing at all — no import, no message, no clue why.
      importFile.value = '';
      try {
        var incoming = JSON.parse(reader.result);
        if (!incoming || !Array.isArray(incoming.budgetItems) || !Array.isArray(incoming.tasks)) {
          flash(t('d.notplanner'));
          return;
        }
        // A wholesale replacement is the largest edit this page can make, and
        // in API mode it is a real one: every row the server holds and this
        // file does not is removed, and every row in the file is created, for
        // everybody looking at that planner, with the attachments on those
        // rows. So the dialog counts them first, and a copy of what is about
        // to go is downloaded on the way through, since nothing on the server
        // can bring it back.
        var parts = [];
        if (apiMode && shadow) {
          var going = replacedRows(incoming);
          parts.push(t('d.confirmcounts', { a: going.budgetItems, b: going.tasks }));
          if (going.files) parts.push(t('d.confirmfiles', { n: going.files }));
        }
        // No copy of an empty planner: this arrives in a browser that has
        // never seen one often enough that the file would be a puzzle.
        var keepCopy = !planIsEmpty();
        if (keepCopy) parts.push(t('d.confirmcopy'));
        parts.push(t('d.confirm'));
        if (!confirmLoss(parts.join(' '))) return;
        // The copy is the way back from a replacement the server keeps no undo
        // of, and the dialog they have just agreed to says it was taken. A
        // browser that would not make the blob has not taken it, so the
        // replacement stops here rather than proceeding on a promise nobody
        // kept. Reported in the words the export button uses, because the
        // fallback is the same one: the planner is in the console.
        if (keepCopy && !downloadPlan()) { flash(t('d.exportfail')); return; }

        // `forgotten` is cleared here because this path calls flushSave()
        // directly and save() is the only other place that clears it. On a
        // page that had been signed out of and back into, the flag was still
        // up, flushSave() returned at its first line, and the import sat on
        // screen looking finished: not sent to the server, not even written to
        // this browser. Everybody else saw an empty plan.
        forgotten = false;
        dirty = true;
        // The same repair the startup path makes, rather than a shorter one
        // written out again here. A hand-edited file is exactly what both are
        // for, and the one thing the copy beside it never did was give a row
        // an id — which is what everything that syncs goes by.
        state = normalise(incoming);
        flushSave();
        renderAll();
        flash(t('d.imported', { a: f.name }));
      } catch (e) {
        flash(t('d.unreadable'));
      }
    };
    reader.readAsText(f);
  });

  /* ---------- The theme control ----------
   * Built here rather than written into index.html because the markup and the
   * stylesheet are somebody else's file this week. It borrows the classes the
   * task filters already use, which is the same segmented control this page
   * makes elsewhere and costs no new rules.
   *
   * Three states, not two. A switch with two positions cannot express "follow
   * whatever this device is set to", which is the state most people want and
   * the one the page starts in — and a person who has picked dark on a laptop
   * that switches at sunset needs a way back to that.
   */
  (function themeControl() {
    var tools = document.querySelector('.data-tools');
    if (!tools) return;

    var group = document.createElement('div');
    group.className = 'filter-pills';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t('th.title'));

    var btns = THEMES.map(function (mode) {
      var b = document.createElement('button');
      b.className = 'pill';
      b.type = 'button';
      b.textContent = t('th.' + mode);
      b.addEventListener('click', function () { choose(mode); });
      group.appendChild(b);
      return b;
    });

    function mark(mode) {
      THEMES.forEach(function (m, i) {
        var on = m === mode;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function choose(mode) {
      try {
        // Back to the system means back to no stored preference at all, so the
        // key exists exactly while somebody is overriding their device.
        if (mode === 'system') localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, mode);
      } catch (e) { /* storage unavailable; the choice still applies here */ }
      paintTheme(mode);
      mark(mode);
    }

    mark(readTheme());
    languageHooks.push(function () {
      group.setAttribute('aria-label', t('th.title'));
      THEMES.forEach(function (mode, i) { btns[i].textContent = t('th.' + mode); });
    });
    // Before the status line, which is the last thing in the row and the one
    // that grows a sentence long.
    tools.insertBefore(group, document.getElementById('dataMsg'));
  })();

  /* ---------- The design switcher (New default, Classic opt-in) ----------
   * Placed after the theme switcher so existing selectors targeting the first
   * .filter-pills group inside .data-tools stay bound to Theme. Switching
   * writes localStorage only when deviating from the default ("modern"). */
  (function designControl() {
    var tools = document.querySelector('.data-tools');
    if (!tools) return;

    var group = document.createElement('div');
    group.id = 'designSwitch';
    group.className = 'filter-pills design-switch';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t('ds.title'));

    var btns = DESIGNS.map(function (mode) {
      var b = document.createElement('button');
      b.className = 'pill';
      b.type = 'button';
      b.setAttribute('data-design-choice', mode);
      b.textContent = t('ds.' + mode);
      b.addEventListener('click', function () { choose(mode); });
      group.appendChild(b);
      return b;
    });

    function mark(mode) {
      DESIGNS.forEach(function (m, i) {
        var on = m === mode;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function choose(mode) {
      var next = mode === 'classic' ? 'classic' : 'modern';
      try {
        if (next === 'modern') localStorage.removeItem(DESIGN_KEY);
        else localStorage.setItem(DESIGN_KEY, next);
      } catch (e) { /* storage unavailable; the choice still applies here */ }
      paintDesign(next);
      mark(next);
      renderRunUp(daysLeft());
      document.dispatchEvent(new CustomEvent('soiree:design', { detail: { design: next } }));
      fitBudgetText();
    }

    mark(readDesign());
    languageHooks.push(function () {
      group.setAttribute('aria-label', t('ds.title'));
      DESIGNS.forEach(function (mode, i) { btns[i].textContent = t('ds.' + mode); });
    });
    tools.insertBefore(group, document.getElementById('dataMsg'));
  })();

  /* ---------- The language switcher ----------
   * In place, never by reloading. A page that has a base behind it now comes
   * back from a reload with its unsent edits intact, but a page that has never
   * reached the server has no base and nothing to merge against, so a reload
   * still throws away whatever was typed into it — and a reload is disruptive
   * in its own right: it takes the screen somebody is on and the field they
   * are halfway through.
   * Everything this page says comes from three calls, so saying it again in
   * another language is those three calls, plus the few things that bake a
   * label when they are built.
   *
   * A click is remembered on this device. It also takes any ?lang= out of the
   * address bar: that outranks a stored choice, so leaving it there would make
   * the flag somebody just clicked stop working at the next reload.
   *
   * auth.js is told on `soiree:language`, because its screens may be the ones
   * showing — the switcher sits above the sign-in screen precisely so that
   * somebody who cannot read it can change it.
   */
  function chooseLanguage(tag) {
    tag = pickLang(tag);
    if (!tag) return;
    try { localStorage.setItem(LANG_KEY, tag); } catch (e) { /* this visit only */ }

    if (/[?&]lang=/.test(location.search) && window.history && history.replaceState) {
      var rest = location.search.replace(/([?&])lang=[^&]*(&|$)/, function (m, lead, tail) {
        return tail ? lead : '';
      });
      history.replaceState(null, '', location.pathname + rest + location.hash);
    }

    if (tag !== LANG) {
      LANG = tag;
      document.documentElement.lang = LANG;
      applyStrings();
      renderCountdown();
      renderAll();
      languageHooks.forEach(function (fn) { fn(); });
      document.dispatchEvent(new CustomEvent('soiree:language', { detail: { language: LANG } }));
    }
    markFlags();
  }

  function markFlags() {
    Array.prototype.forEach.call(document.querySelectorAll('#langSwitch [data-lang]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-lang') === LANG ? 'true' : 'false');
    });
  }

  function syncLangSwitchVisibility() {
    var sw = document.getElementById('langSwitch');
    Array.prototype.forEach.call(document.querySelectorAll('#langSwitch [data-lang]'), function (b) {
      var allowed = ENABLED_LANGS.indexOf(b.getAttribute('data-lang')) !== -1;
      b.hidden = !allowed;
    });
    if (sw) sw.hidden = ENABLED_LANGS.length <= 1;
  }

  Array.prototype.forEach.call(document.querySelectorAll('#langSwitch [data-lang]'), function (b) {
    b.addEventListener('click', function () { chooseLanguage(b.getAttribute('data-lang')); });
  });
  syncLangSwitchVisibility();
  markFlags();

  /* ---------- Deadline notifications ----------
   * Three conditions, all of them necessary:
   *
   *   - The server published a VAPID public key. Its *absence* is the signal:
   *     the field is omitted from the config rather than sent empty, because a
   *     browser cannot subscribe without it and offering a button that cannot
   *     work spends a permission prompt on nothing.
   *   - There is an API here at all. The subscription endpoints are mounted
   *     with the accounts surface, so a deployment with a key and no database
   *     has the key and no route behind it.
   *   - The browser has the Push API, which on iOS means the site has been
   *     added to the Home Screen first. That is Apple's rule, not something to
   *     work around; on Android, which is most of this audience, it is ordinary.
   */
  var VAPID = String(CONFIG.vapidPublicKey || '');

  function pushable() {
    return !!(apiMode && VAPID && navigator.serviceWorker &&
      window.PushManager && window.Notification);
  }

  // Unpadded base64url to the bytes applicationServerKey wants. atob reads
  // neither the URL alphabet nor a missing pad, so both go back on first.
  function vapidKey(k) {
    var b = (k + '==='.slice(0, (4 - k.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(b);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  // POSTed verbatim: the endpoint takes the PushSubscription as the Push API
  // hands it over, and transcribing it by hand is how a p256dh ends up in the
  // auth field. JSON.stringify calls the object's own toJSON, which is the
  // shape the server parses.
  function pushSave(sub) { return api('POST', '/push/subscriptions', sub); }

  /* Re-post whatever this device is already subscribed to, on every load.
   *
   * It costs one request and the endpoint is idempotent on the endpoint URL,
   * so it cannot pile up rows — and it is the only thing that puts a device
   * back in the table after the server's subscriptions are restored from a
   * backup, or after its key changed and the browser made a new subscription.
   * Silent: no permission is asked for and nothing is said if it fails.
   */
  function pushRefresh() {
    if (!pushable() || Notification.permission !== 'granted') return;
    navigator.serviceWorker.ready
      .then(function (reg) { return reg.pushManager.getSubscription(); })
      .then(function (sub) { if (sub) pushSave(sub); })
      .catch(function () { /* nothing subscribed here */ });
  }

  /* Turning reminders on and off, for the one-time offer below and for the
   * standing control on the account screen (auth.js draws it; this owns what
   * it does). The states:
   *
   *   unavailable — no VAPID key or no API. Not this deployment's feature;
   *                 nothing should be drawn at all.
   *   unsupported — the browser has no Push API, and that is all it means. On
   *                 an iPhone the page is in a Safari tab rather than on the
   *                 Home Screen; anywhere else the browser is old, or private.
   *   starting    — the browser can, and the service worker is not active yet.
   *                 A first visit has to fetch and install it, which on a slow
   *                 line outlasts the wait below. Not a verdict: `soiree:push`
   *                 is dispatched when that changes and the switch is redrawn.
   *   noworker    — the browser can, and the service worker did not register.
   *   blocked     — the person said no to the browser's prompt. Only the
   *                 browser's own site settings can undo that.
   *   refused     — enable() only: permission was given and the browser still
   *                 would not subscribe. Brave, until its push setting is on.
   *   off, on     — whether this device holds a subscription.
   *
   * "starting" and "noworker" used to be reported as "unsupported", which is
   * how desktop Chrome came to be told it cannot receive notifications and to
   * try an iPhone's Home Screen: the worker the server handed out did not
   * parse, register() rejected into a catch that said nothing, and `ready`
   * never settled. Whatever is wrong with the worker is this site's problem or
   * a setting's, and the sentence has to be able to say which.
   *
   * `ready` never settles on a page whose service worker did not register, so
   * everything that waits on it is bounded: a control that spins for ever is
   * worse than one that says it cannot.
   */
  var swProblem = '';   // '' | 'storage' | 'failed', from register() rejecting
  var swGaveUp;         // settles swRejected, which is the only way it settles
  var swRejected = new Promise(function (resolve) { swGaveUp = resolve; });

  function pushRegistration() {
    return new Promise(function (resolve) {
      var done = false;
      function finish(reg) { if (!done) { done = true; resolve(reg || null); } }
      if (swProblem) { finish(null); return; }
      setTimeout(function () { finish(null); }, 3000);
      // A rejection that arrives during the wait ends it: there is nothing
      // left to wait for.
      swRejected.then(function () { finish(null); });
      try { navigator.serviceWorker.ready.then(finish, function () { finish(null); }); }
      catch (e) { finish(null); }
    });
  }

  var pushWatching = false;

  // Not ready within the bound is not the same as never. Keep waiting, without
  // one, and say so when the answer changes — either way it goes.
  function pushStarting() {
    if (!pushWatching) {
      pushWatching = true;
      var changed = function () {
        if (!pushWatching) return;
        pushWatching = false;
        document.dispatchEvent(new CustomEvent('soiree:push'));
      };
      swRejected.then(changed);
      try { navigator.serviceWorker.ready.then(changed, function () { /* stays as it is */ }); }
      catch (e) { /* stays as it is */ }
    }
    return 'starting';
  }

  function pushState() {
    // `apiAvailable` rather than `apiMode`: the first is latched the moment the
    // origin answers, the second only once the plan has been adopted, and the
    // account screen can ask in between — it draws as soon as the session
    // answers, which on a page opened at /#/account is usually first.
    var api = apiMode || !!(window.soiree && window.soiree.apiAvailable === true);
    if (!api || !VAPID) return Promise.resolve('unavailable');
    if (!(navigator.serviceWorker && window.PushManager && window.Notification)) {
      return Promise.resolve('unsupported');
    }
    if (Notification.permission === 'denied') return Promise.resolve('blocked');
    return pushRegistration().then(function (reg) {
      if (!reg) return swProblem ? 'noworker' : pushStarting();
      return reg.pushManager.getSubscription().then(function (sub) { return sub ? 'on' : 'off'; });
    }).catch(function () { return 'off'; });
  }

  /* Why, for the states that need explaining. auth.js has the sentences; this
   * has the facts they are chosen by, because every one of them is a question
   * about the browser and this is the file that talks to it.
   *
   * Feature checks wherever one exists: `navigator.standalone` and the
   * display-mode query for "opened from the Home Screen", `isSecureContext`,
   * `window.safari` (macOS Safari and nothing else), `navigator.brave`.
   *
   * The user-agent string is read for one thing, because nothing else tells it:
   * whether this is an iPhone or iPad. Safari in a tab there has no PushManager
   * and neither has a ten-year-old desktop browser, and the advice is opposite
   * — "put it on your Home Screen" against "use another browser". An iPad says
   * it is a Mac, so a Mac with a touch screen, which does not exist, is one.
   * And, only once that is known, whether it is Safari: every browser on iOS
   * is WebKit and says "Safari", so the others are told by the token they add.
   * An in-app browser adds none and drops "Version/". A wrong guess is cheap,
   * since both sentences end in the same place: Safari, then the Home Screen.
   */
  function appleTouch() {
    var ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }

  function onHomeScreen() {
    if (navigator.standalone === true) return true;
    try { return !!window.matchMedia && window.matchMedia('(display-mode: standalone)').matches; }
    catch (e) { return false; }
  }

  function pushWhy(state) {
    var ua = navigator.userAgent || '';
    if (state === 'unsupported') {
      if (appleTouch()) {
        // Already an app and still no push: an iOS from before 16.4.
        if (onHomeScreen()) return 'ios-app';
        return /Version\/[\d.]+.*Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\//.test(ua)
          ? 'ios-safari' : 'ios-other';
      }
      // A page on plain http has no service worker whatever the browser.
      return window.isSecureContext === false ? 'insecure' : '';
    }
    if (state === 'blocked') {
      if (appleTouch()) return 'ios-app';
      return window.safari ? 'safari' : '';
    }
    if (state === 'refused') return navigator.brave ? 'brave' : '';
    if (state === 'noworker') return swProblem;
    return '';
  }

  // Must be called from inside a click: the permission prompt is only shown
  // for a gesture, and this page spends it exactly once.
  function pushEnable() {
    if (!pushable()) return pushState();
    var asked;
    try { asked = Notification.requestPermission(); } catch (e) { asked = null; }
    // Old Safari answers through a callback and returns nothing.
    if (!asked || typeof asked.then !== 'function') return pushState();
    return asked.then(function (verdict) {
      if (verdict !== 'granted') return 'blocked';
      return pushRegistration().then(function (reg) {
        if (!reg) return swProblem ? 'noworker' : pushStarting();
        return reg.pushManager.getSubscription().then(function (existing) {
          return existing || reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: vapidKey(VAPID)
          });
        }).then(function (sub) {
          return pushSave(sub).then(function (res) { return res.status === 204 ? 'on' : 'off'; });
        }, function () {
          // Permission given, a worker running, and the browser says no: push
          // is switched off in the browser itself. "Try again" would be a lie.
          return 'refused';
        });
      });
    }).catch(function () { return pushState(); });
  }

  // The server first, then the browser. The other order leaves a row the
  // digest keeps sending to until the push service reports it gone; this one
  // leaves, at worst, a browser subscription nobody sends to.
  function pushDisable() {
    return pushRegistration().then(function (reg) {
      if (!reg) return swProblem ? 'noworker' : pushStarting();
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return 'off';
        return api('DELETE', '/push/subscriptions?endpoint=' + encodeURIComponent(sub.endpoint))
          .then(function (res) {
            if (res.status !== 204) return 'on';
            return Promise.resolve(sub.unsubscribe()).then(function () { return 'off'; }, function () { return 'off'; });
          });
      });
    }).catch(function () { return pushState(); });
  }

  window.soiree = window.soiree || {};
  window.soiree.push = { state: pushState, enable: pushEnable, disable: pushDisable, why: pushWhy };
  window.soiree.v2 = {
    t: t,
    getLang: function () { return LANG; },
    getDesign: readDesign,
    getState: function () { return state; },
    getTotals: totals,
    getSponsors: function () { return state.sponsors || []; },
    isSponsorsEnabled: sponsorsEnabled,
    getPeople: function () { return plannerPeople.slice(); },
    sponsorCode: sponsorCode,
    sponsorLabel: sponsorLabel,
    sponsorAmounts: sponsorAmounts,
    lineTotalMinor: lineTotalMinor,
    toMinor: toMinor,
    toMajor: toMajor,
    fmtCur: fmtCur,
    fmtSecondary: fmtSecondary,
    fmtShort: fmtShort,
    todayISO: todayISO,
    daysLeft: daysLeft,
    isEditingLocked: function () { return !!editingLocked; },
    isArchived: isArchived,
    setTaskDone: function (taskId) {
      if (editingLocked) return false;
      for (var i = 0; i < state.tasks.length; i++) {
        if (state.tasks[i].id === taskId) {
          state.tasks[i].status = 'done';
          save();
          renderTasksTable();
          renderOverview();
          return true;
        }
      }
      return false;
    },
    setTaskStatus: function (taskId, status) {
      if (editingLocked) return false;
      if (status !== 'not-started' && status !== 'in-progress' && status !== 'done') return false;
      for (var i = 0; i < state.tasks.length; i++) {
        if (state.tasks[i].id === taskId) {
          if (state.tasks[i].status === status) return true;
          state.tasks[i].status = status;
          save();
          renderTasksTable();
          renderOverview();
          return true;
        }
      }
      return false;
    },
    createTask: function (fields) {
      if (editingLocked) return null;
      var f = fields || {};
      var status = (f.status === 'in-progress' || f.status === 'done') ? f.status : 'not-started';
      var task = {
        id: uid('t'),
        name: String(f.name || '').trim(),
        owner: String(f.owner || '').trim(),
        ownerUserId: f.ownerUserId ? String(f.ownerUserId) : '',
        due: String(f.due || ''),
        status: status
      };
      state.tasks.push(task);
      save();
      renderTasksTable();
      renderOverview();
      if (task.due) offerPush();
      return task;
    },
    updateTask: function (taskId, fields) {
      if (editingLocked) return false;
      var f = fields || {};
      for (var i = 0; i < state.tasks.length; i++) {
        if (state.tasks[i].id === taskId) {
          var row = state.tasks[i];
          if (Object.prototype.hasOwnProperty.call(f, 'name')) row.name = String(f.name || '').trim();
          if (Object.prototype.hasOwnProperty.call(f, 'owner')) row.owner = String(f.owner || '').trim();
          if (Object.prototype.hasOwnProperty.call(f, 'ownerUserId')) row.ownerUserId = f.ownerUserId ? String(f.ownerUserId) : '';
          if (Object.prototype.hasOwnProperty.call(f, 'due')) row.due = String(f.due || '');
          if (f.status === 'not-started' || f.status === 'in-progress' || f.status === 'done') row.status = f.status;
          save();
          renderTasksTable();
          renderOverview();
          if (row.due) offerPush();
          return true;
        }
      }
      return false;
    },
    addTaskWithStatus: function (status, name) {
      if (editingLocked) return null;
      var st = (status === 'in-progress' || status === 'done') ? status : 'not-started';
      var task = { id: uid('t'), name: String(name || '').trim(), owner: '', due: '', status: st };
      state.tasks.push(task);
      save();
      setFilter('all');
      renderOverview();
      return task;
    },
    setEventDate: function (isoDate) {
      CONFIG.eventDate = String(isoDate || '').trim();
      EVENT = eventDay(CONFIG.eventDate);
      EVENT_DATE = EVENT ? new Date(EVENT.day) : null;
      renderCountdown();
      renderOverview();
    },
    setBudgetSearch: function (q) {
      var el = document.getElementById('budgetSearch');
      if (!el) return;
      el.value = q || '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    openTab: function (tabName) {
      var btn = document.getElementById('tab-' + tabName);
      if (btn) selectTab(btn, false);
    },
    setTaskFilter: setFilter,
    onLanguage: function (fn) { languageHooks.push(fn); }
  };

  var pushAsked = false;

  /* The offer, and the one permission prompt this page ever spends.
   *
   * Never on load. A denied notification permission in Chrome is sticky — the
   * person has to go into the site settings to undo it — so there is exactly
   * one attempt per person, and it is worth spending at the moment the value
   * is obvious rather than the moment the page appears. Notification.permission
   * is also the memory of whether the question has been asked: it is already
   * persistent, already per-device, and not asking the browser to remember it
   * twice keeps this page's storage to the three keys it documents.
   */
  function offerPush() {
    if (pushAsked || editingLocked || !pushable() || sessionRole !== 'admin') return;
    if (Notification.permission !== 'default') return;
    var anchor = document.getElementById('addTaskRow');
    if (!anchor || !anchor.parentNode) return;
    pushAsked = true;

    var note = document.createElement('p');
    note.className = 'empty-note';
    note.setAttribute('role', 'status');
    // One plain sentence saying what will arrive, before anything is asked.
    note.appendChild(document.createTextNode(t('n.offer') + ' '));

    function button(label, fn) {
      var b = document.createElement('button');
      b.className = 'ghost-btn';
      b.type = 'button';
      b.textContent = label;
      b.style.marginLeft = '8px';
      b.addEventListener('click', fn);
      note.appendChild(b);
      return b;
    }

    button(t('n.on'), function () {
      note.remove();
      // Inside the click, so the browser still counts it as a gesture.
      // "Blocked" only when that is what happened. Everything else that is
      // not "on" — a worker still installing, one that failed, a browser with
      // push switched off — has its own sentence on the account screen, and
      // calling those "blocked" sends somebody to a setting that is fine.
      pushEnable().then(function (now) {
        flash(t(now === 'on' ? 'n.done' : now === 'blocked' ? 'n.no' : 'n.why'));
      });
    });
    button(t('n.later'), function () { note.remove(); });

    anchor.parentNode.insertBefore(note, anchor);
  }

  // ---------- Init ----------
  document.body.setAttribute('data-active-tab', 'overview');
  applyStrings();
  renderCountdown();
  initColGrips();
  renderAll();

  // Paint first, ask second. The cached copy is on screen before this request
  // is even sent, which is what keeps a 300 ms origin off the first render —
  // and if the answer is "no database", nothing further is ever sent.
  connect(0);

  // Offline shell. Registered last so it never delays first paint.
  //
  // Non-fatal, and no longer silent: the rejection is kept, because reminders
  // wait on this worker and "it did not register" is a different sentence from
  // "this browser cannot". A browser set to block cookies and site data for the
  // site refuses with a security error (so does a private window in some);
  // anything else — a worker that does not parse, a bad answer from the server
  // — is this site's fault and is said to be. The name is all that is read:
  // the message carries the address and goes nowhere.
  if ('serviceWorker' in navigator) {
    var registerWorker = function () {
      var attempt;
      try { attempt = navigator.serviceWorker.register('/sw.js'); }
      catch (e) { attempt = Promise.reject(e); }
      Promise.resolve(attempt).then(function (reg) {
        // Registered is not installed. A first worker whose install fails goes
        // "redundant" and that is the end of it: nothing rejects, `ready`
        // never settles, and it is the same silence by another door.
        var first = reg && !reg.active && (reg.installing || reg.waiting);
        if (!first) return;
        first.addEventListener('statechange', function () {
          if (first.state !== 'redundant' || reg.active) return;
          swProblem = 'failed';
          swGaveUp();
        });
      }, function (err) {
        var name = (err && err.name) || '';
        swProblem = /^(SecurityError|NotAllowedError|NotSupportedError)$/.test(name) ? 'storage' : 'failed';
        swGaveUp();
      });
    };
    // `load` has usually not fired yet. Where it has, waiting for it is
    // waiting for ever, and the page would never have a worker at all.
    if (document.readyState === 'complete') registerWorker();
    else window.addEventListener('load', registerWorker);
  }
})();
