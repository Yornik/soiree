/* Soiree — Organiser Guests & Public Invitation manager.
 *
 * Mounts into #panel-guests when the app is running against the live API
 * (document.body.classList.contains('has-api')). In static/offline mode the
 * tab stays hidden so standalone tests and offline users remain unaffected.
 *
 * Strict CSP compliant: zero inline styles, zero external URLs, zero unsafe
 * innerHTML interpolation. Trilingual EN / NL / ID.
 */
(function () {
  'use strict';

  var v2 = window.soiree && window.soiree.v2;
  var tabBtn = document.getElementById('tab-guests');
  var panel = document.getElementById('panel-guests');
  if (!tabBtn || !panel) return;

  var DIETARY_TAGS = [
    'vegetarian',
    'vegan',
    'halal',
    'gluten-free',
    'dairy-free',
    'nut-allergy',
    'alcohol-free'
  ];

  var STRINGS = {
    en: {
      subGuests: 'Guest list & RSVPs',
      subInvite: 'Public invitation',
      refresh: 'Refresh',
      exportCsv: 'Export CSV',
      addHousehold: '+ Add household',
      editHousehold: 'Edit household',
      cancel: 'Cancel',
      save: 'Save',
      saving: 'Saving...',
      deleteBtn: 'Delete',
      confirmDelete: 'Delete household "{label}" and its guest records?',
      copyCode: 'Copy code',
      copyToken: 'Copy invite link',
      copied: 'Copied',
      sendInvite: 'Send invite',
      resendInvite: 'Resend invite',
      sendingInvite: 'Sending...',
      inviteSent: 'Invited {date}',
      sendInviteNow: 'Send invitation email now (when an email address is entered)',
      savedAndInvited: 'Household added and invitation email sent.',
      savedInviteFailed: 'Household saved, but sending the invitation email failed. Click Send invite to try again.',
      inviteSentOk: 'Invitation email sent to {email}.',
      inviteSendErr: 'Could not send invitation email.',
      kpiHouseholds: 'Households',
      kpiResponded: 'Responded',
      kpiAttending: 'Attending',
      kpiDeclined: 'Declined',
      kpiPending: 'Pending',
      dietaryTitle: 'Dietary summary (attending)',
      dietaryNotesCount: 'Notes: {n}',
      searchPlaceholder: 'Search household, guest, email, code...',
      fAll: 'All',
      fResponded: 'Responded',
      fAwaiting: 'Awaiting',
      fAttending: 'Attending',
      fDeclined: 'Declined',
      emptyHouseholds: 'No guest households match this view.',
      responded: 'Responded',
      awaiting: 'Awaiting reply',
      maxSeats: 'Seats: {n}',
      colGuest: 'Guest',
      colStatus: 'Status',
      colDietary: 'Dietary',
      stPending: 'Pending',
      stAttending: 'Attending',
      stDeclined: 'Declined',
      songLabel: 'Song',
      noteLabel: 'Message',
      fLabel: 'Household label',
      fMaxGuests: 'Max guests (1–12)',
      fLang: 'Language',
      fEmail: 'Email (used for OTP edits)',
      fCode: 'Invite code (optional — leave blank to generate)',
      fGreeting: 'Personal greeting on invite',
      fGuests: 'Guests',
      addGuestRow: '+ Add guest',
      guestNamePh: 'Guest full name',
      dietNotesPh: 'Allergies or dietary notes',
      remove: 'Remove',
      up: 'Up',
      down: 'Down',
      // Public invitation section
      secSettings: 'Event copy & date',
      secSchedule: 'Public schedule',
      secFaq: 'Frequently asked questions',
      sTitle: 'Event title',
      sEdition: 'Edition / kicker label',
      sSubtitle: 'Subtitle',
      sStory: 'Story / welcome note',
      sEventDate: 'Event date (leave blank for no-date mode)',
      sEventEndDate: 'End date (optional)',
      sDateDisplay: 'Display date label (shown when date is unconfirmed)',
      sRsvpDeadline: 'RSVP deadline (YYYY-MM-DD)',
      sVenueName: 'Venue name',
      sVenueAddress: 'Venue address',
      sVenueCity: 'City',
      sVenueNotes: 'Arrival / travel notes',
      sDressCode: 'Dress code',
      sGiftNote: 'Gift note',
      sContactEmail: 'Contact email',
      sDefaultLang: 'Default invite language',
      saveSettings: 'Save invitation settings',
      addSchedule: '+ Add schedule item',
      saveSchedule: 'Save schedule',
      schTime: 'Time label (e.g. 14:00)',
      schTitle: 'Title',
      schLocation: 'Location',
      schDesc: 'Description',
      addFaq: '+ Add FAQ item',
      saveFaq: 'Save FAQ',
      faqQ: 'Question',
      faqA: 'Answer',
      savedOk: 'Saved.',
      conflictReload: 'Another organiser updated this record. Data reloaded.',
      loadErr: 'Could not load invitation data.',
      saveErr: 'Could not save changes.',
      duplicateErr: 'That invite code or email address already exists.',
      readOnlyNotice: 'Read-only access: viewers cannot edit guests or invitation settings.',
      'diet.vegetarian': 'Vegetarian',
      'diet.vegan': 'Vegan',
      'diet.halal': 'Halal',
      'diet.gluten-free': 'Gluten-free',
      'diet.dairy-free': 'Dairy-free',
      'diet.nut-allergy': 'Nut allergy',
      'diet.alcohol-free': 'Alcohol-free'
    },
    nl: {
      subGuests: 'Gastenlijst & RSVP',
      subInvite: 'Publieke uitnodiging',
      refresh: 'Vernieuwen',
      exportCsv: 'Exporteer CSV',
      addHousehold: '+ Huishouden toevoegen',
      editHousehold: 'Huishouden bewerken',
      cancel: 'Annuleren',
      save: 'Opslaan',
      saving: 'Opslaan...',
      deleteBtn: 'Verwijderen',
      confirmDelete: 'Huishouden "{label}" en alle gasten verwijderen?',
      copyCode: 'Kopieer code',
      copyToken: 'Kopieer uitnodigingslink',
      copied: 'Gekopieerd',
      sendInvite: 'Verstuur uitnodiging',
      resendInvite: 'Opnieuw versturen',
      sendingInvite: 'Versturen...',
      inviteSent: 'Uitgenodigd {date}',
      sendInviteNow: 'Uitnodigingsmail direct versturen (als e-mailadres is ingevuld)',
      savedAndInvited: 'Huishouden toegevoegd en uitnodigingsmail verstuurd.',
      savedInviteFailed: 'Huishouden opgeslagen, maar versturen van de uitnodigingsmail mislukte. Klik op Verstuur uitnodiging om het opnieuw te proberen.',
      inviteSentOk: 'Uitnodigingsmail verstuurd naar {email}.',
      inviteSendErr: 'Kon uitnodigingsmail niet versturen.',
      kpiHouseholds: 'Huishoudens',
      kpiResponded: 'Gereageerd',
      kpiAttending: 'Aanwezig',
      kpiDeclined: 'Afgemeld',
      kpiPending: 'Openstaand',
      dietaryTitle: 'Dieetoverzicht (aanwezig)',
      dietaryNotesCount: 'Notities: {n}',
      searchPlaceholder: 'Zoek huishouden, gast, e-mail, code...',
      fAll: 'Alle',
      fResponded: 'Gereageerd',
      fAwaiting: 'Geen reactie',
      fAttending: 'Aanwezig',
      fDeclined: 'Afgemeld',
      emptyHouseholds: 'Geen huishoudens gevonden voor dit filter.',
      responded: 'Gereageerd',
      awaiting: 'Wacht op reactie',
      maxSeats: 'Plaatsen: {n}',
      colGuest: 'Gast',
      colStatus: 'Status',
      colDietary: 'Dieet',
      stPending: 'Openstaand',
      stAttending: 'Aanwezig',
      stDeclined: 'Afgemeld',
      songLabel: 'Nummer',
      noteLabel: 'Bericht',
      fLabel: 'Naam huishouden',
      fMaxGuests: 'Max. gasten (1–12)',
      fLang: 'Taal',
      fEmail: 'E-mail (voor OTP-wijzigingen)',
      fCode: 'Uitnodigingscode (optioneel — leeg laten voor automatisch)',
      fGreeting: 'Persoonlijke begroeting op uitnodiging',
      fGuests: 'Gasten',
      addGuestRow: '+ Gast toevoegen',
      guestNamePh: 'Volledige naam gast',
      dietNotesPh: 'Allergieën of dieetwensen',
      remove: 'Verwijder',
      up: 'Omhoog',
      down: 'Omlaag',
      secSettings: 'Uitnodigingstekst & datum',
      secSchedule: 'Publiek programma',
      secFaq: 'Veelgestelde vragen',
      sTitle: 'Titel van het evenement',
      sEdition: 'Editie-label',
      sSubtitle: 'Ondertitel',
      sStory: 'Verhaal / welkomsttekst',
      sEventDate: 'Datum (leeg laten als datum nog niet vaststaat)',
      sEventEndDate: 'Einddatum (optioneel)',
      sDateDisplay: 'Datumweergave (bijv. Datum volgt)',
      sRsvpDeadline: 'RSVP-deadline (YYYY-MM-DD)',
      sVenueName: 'Locatienaam',
      sVenueAddress: 'Adres',
      sVenueCity: 'Stad',
      sVenueNotes: 'Aankomst- en reisinformatie',
      sDressCode: 'Dresscode',
      sGiftNote: 'Cadeautip',
      sContactEmail: 'Contact-e-mail',
      sDefaultLang: 'Standaardtaal uitnodiging',
      saveSettings: 'Instellingen opslaan',
      addSchedule: '+ Programma-onderdeel toevoegen',
      saveSchedule: 'Programma opslaan',
      schTime: 'Tijd (bijv. 14:00)',
      schTitle: 'Titel',
      schLocation: 'Locatie',
      schDesc: 'Omschrijving',
      addFaq: '+ Vraag toevoegen',
      saveFaq: 'FAQ opslaan',
      faqQ: 'Vraag',
      faqA: 'Antwoord',
      savedOk: 'Opgeslagen.',
      conflictReload: 'Iemand anders heeft dit gewijzigd. Gegevens opnieuw geladen.',
      loadErr: 'Kon uitnodigingsgegevens niet laden.',
      saveErr: 'Kon wijzigingen niet opslaan.',
      duplicateErr: 'Deze uitnodigingscode of dit e-mailadres bestaat al.',
      readOnlyNotice: 'Alleen-lezen: kijkers kunnen geen gasten of uitnodiging bewerken.',
      'diet.vegetarian': 'Vegetarisch',
      'diet.vegan': 'Veganistisch',
      'diet.halal': 'Halal',
      'diet.gluten-free': 'Glutenvrij',
      'diet.dairy-free': 'Zuivelvrij',
      'diet.nut-allergy': 'Notenallergie',
      'diet.alcohol-free': 'Alcoholvrij'
    },
    id: {
      subGuests: 'Daftar tamu & RSVP',
      subInvite: 'Undangan publik',
      refresh: 'Muat ulang',
      exportCsv: 'Ekspor CSV',
      addHousehold: '+ Tambah keluarga/grup',
      editHousehold: 'Ubah keluarga/grup',
      cancel: 'Batal',
      save: 'Simpan',
      saving: 'Menyimpan...',
      deleteBtn: 'Hapus',
      confirmDelete: 'Hapus grup "{label}" beserta semua data tamunya?',
      copyCode: 'Salin kode',
      copyToken: 'Salin tautan undangan',
      copied: 'Tersalin',
      sendInvite: 'Kirim undangan',
      resendInvite: 'Kirim ulang',
      sendingInvite: 'Mengirim...',
      inviteSent: 'Diundang {date}',
      sendInviteNow: 'Kirim email undangan sekarang (jika email diisi)',
      savedAndInvited: 'Rumah tangga ditambahkan dan email undangan terkirim.',
      savedInviteFailed: 'Rumah tangga tersimpan, tetapi pengiriman email undangan gagal. Klik Kirim undangan untuk mencoba lagi.',
      inviteSentOk: 'Email undangan terkirim ke {email}.',
      inviteSendErr: 'Gagal mengirim email undangan.',
      kpiHouseholds: 'Grup',
      kpiResponded: 'Sudah jawab',
      kpiAttending: 'Hadir',
      kpiDeclined: 'Tidak hadir',
      kpiPending: 'Menunggu',
      dietaryTitle: 'Ringkasan diet (hadir)',
      dietaryNotesCount: 'Catatan: {n}',
      searchPlaceholder: 'Cari grup, tamu, email, kode...',
      fAll: 'Semua',
      fResponded: 'Sudah jawab',
      fAwaiting: 'Belum jawab',
      fAttending: 'Hadir',
      fDeclined: 'Tidak hadir',
      emptyHouseholds: 'Tidak ada grup tamu yang cocok.',
      responded: 'Sudah jawab',
      awaiting: 'Menunggu konfirmasi',
      maxSeats: 'Kuota: {n}',
      colGuest: 'Tamu',
      colStatus: 'Status',
      colDietary: 'Diet',
      stPending: 'Menunggu',
      stAttending: 'Hadir',
      stDeclined: 'Tidak hadir',
      songLabel: 'Lagu',
      noteLabel: 'Pesan',
      fLabel: 'Nama grup / keluarga',
      fMaxGuests: 'Maks. tamu (1–12)',
      fLang: 'Bahasa',
      fEmail: 'Email (untuk ubah RSVP via OTP)',
      fCode: 'Kode undangan (opsional — kosongkan untuk otomatis)',
      fGreeting: 'Sapaan pribadi di undangan',
      fGuests: 'Daftar tamu',
      addGuestRow: '+ Tambah tamu',
      guestNamePh: 'Nama lengkap tamu',
      dietNotesPh: 'Alergi atau catatan makanan',
      remove: 'Hapus',
      up: 'Naik',
      down: 'Turun',
      secSettings: 'Teks undangan & tanggal',
      secSchedule: 'Susunan acara publik',
      secFaq: 'Pertanyaan umum (FAQ)',
      sTitle: 'Judul acara',
      sEdition: 'Label edisi',
      sSubtitle: 'Subjudul',
      sStory: 'Cerita / sambutan',
      sEventDate: 'Tanggal acara (kosongkan jika belum ditetapkan)',
      sEventEndDate: 'Tanggal selesai (opsional)',
      sDateDisplay: 'Teks tanggal (ditampilkan saat tanggal belum pasti)',
      sRsvpDeadline: 'Batas RSVP (YYYY-MM-DD)',
      sVenueName: 'Nama lokasi',
      sVenueAddress: 'Alamat lokasi',
      sVenueCity: 'Kota',
      sVenueNotes: 'Catatan perjalanan / akses',
      sDressCode: 'Aturan busana',
      sGiftNote: 'Catatan hadiah',
      sContactEmail: 'Email kontak',
      sDefaultLang: 'Bahasa bawaan undangan',
      saveSettings: 'Simpan pengaturan undangan',
      addSchedule: '+ Tambah jadwal',
      saveSchedule: 'Simpan jadwal',
      schTime: 'Waktu (mis. 14:00)',
      schTitle: 'Judul',
      schLocation: 'Lokasi',
      schDesc: 'Keterangan',
      addFaq: '+ Tambah FAQ',
      saveFaq: 'Simpan FAQ',
      faqQ: 'Pertanyaan',
      faqA: 'Jawaban',
      savedOk: 'Tersimpan.',
      conflictReload: 'Penyelenggara lain baru saja mengubah data. Data dimuat ulang.',
      loadErr: 'Gagal memuat data undangan.',
      saveErr: 'Gagal menyimpan perubahan.',
      duplicateErr: 'Kode undangan atau alamat email sudah terdaftar.',
      readOnlyNotice: 'Mode baca saja: peninjau tidak dapat mengubah tamu atau undangan.',
      'diet.vegetarian': 'Vegetarian',
      'diet.vegan': 'Vegan',
      'diet.halal': 'Halal',
      'diet.gluten-free': 'Bebas gluten',
      'diet.dairy-free': 'Bebas susu',
      'diet.nut-allergy': 'Alergi kacang',
      'diet.alcohol-free': 'Bebas alkohol'
    }
  };

  function tr(key, vars) {
    var lang = (v2 && v2.getLang) ? v2.getLang() : 'en';
    var dict = STRINGS[lang] || STRINGS.en;
    var s = dict[key] || STRINGS.en[key] || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.replace('{' + k + '}', String(vars[k]));
      });
    }
    return s;
  }

  function isLocked() {
    return (v2 && v2.isEditingLocked) ? v2.isEditingLocked() : false;
  }

  function readDeploymentLanguages() {
    var fallback = ['en', 'nl', 'id'];
    try {
      var elCfg = document.getElementById('soiree-config');
      if (!elCfg) return fallback;
      var parsed = JSON.parse(elCfg.textContent || '{}');
      if (Array.isArray(parsed.languages) && parsed.languages.length) {
        var valid = parsed.languages.filter(function (c) {
          return c === 'en' || c === 'nl' || c === 'id';
        });
        if (valid.length) return valid;
      }
    } catch (e) { /* use default */ }
    return fallback;
  }

  function languageChoices(current) {
    var list = readDeploymentLanguages().slice();
    if (current && list.indexOf(current) === -1) list.push(current);
    return list;
  }

  function buildInviteLink(token) {
    var base = String(state.inviteBaseUrl || '').replace(/\/+$/, '');
    return base + '/i/' + encodeURIComponent(token);
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso).slice(0, 10);
      return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return String(iso).slice(0, 10);
    }
  }

  function apiReq(method, path, body) {
    var init = {
      method: method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch('/api/v1' + path, init).then(function (res) {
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

  var state = {
    subtab: 'guests', // 'guests' | 'invite'
    loaded: false,
    loading: false,
    bannerText: '',
    bannerKind: '', // '' | 'ok' | 'error'
    search: '',
    filter: 'all', // 'all' | 'responded' | 'awaiting' | 'attending' | 'declined'
    households: [],
    inviteBaseUrl: '',
    inviteMailEnabled: false,
    sendingInviteId: '',
    summary: {
      householdsTotal: 0,
      householdsResponded: 0,
      guestsAttending: 0,
      guestsDeclined: 0,
      guestsPending: 0
    },
    editingHousehold: null, // null | { mode: 'create'|'edit', id, revision, ... }
    eventDoc: null, // { settings, schedule, faq }
    draftSettings: null,
    draftSchedule: [],
    draftFaq: []
  };

  function setBanner(text, kind) {
    state.bannerText = text || '';
    state.bannerKind = kind || '';
    render();
  }

  function syncTabVisibility() {
    var hasApi = document.body.classList.contains('has-api');
    tabBtn.hidden = !hasApi;
  }

  function loadAll() {
    if (!document.body.classList.contains('has-api') || state.loading) return Promise.resolve();
    state.loading = true;
    return Promise.all([
      apiReq('GET', '/households'),
      apiReq('GET', '/invite/event')
    ]).then(function (results) {
      state.loading = false;
      var hhRes = results[0];
      var evRes = results[1];
      if (hhRes.status === 200 && hhRes.body) {
        state.households = hhRes.body.households || [];
        state.summary = hhRes.body.summary || state.summary;
        state.inviteBaseUrl = hhRes.body.inviteBaseUrl || '';
        state.inviteMailEnabled = !!hhRes.body.inviteMailEnabled;
      } else if (hhRes.status !== 401) {
        state.bannerText = tr('loadErr');
        state.bannerKind = 'error';
      }
      if (evRes.status === 200 && evRes.body) {
        state.eventDoc = evRes.body;
        state.draftSettings = Object.assign({}, evRes.body.settings || {});
        state.draftSchedule = (evRes.body.schedule || []).map(function (it) {
          return {
            id: it.id || '',
            timeLabel: it.timeLabel || '',
            title: it.title || '',
            location: it.location || '',
            description: it.description || ''
          };
        });
        state.draftFaq = (evRes.body.faq || []).map(function (it) {
          return {
            id: it.id || '',
            question: it.question || '',
            answer: it.answer || ''
          };
        });
      }
      state.loaded = true;
      render();
    });
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function copyText(text, btn) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    navigator.clipboard.writeText(text).then(function () {
      var orig = btn.textContent;
      btn.textContent = tr('copied');
      setTimeout(function () { btn.textContent = orig; }, 1400);
    }, function () {});
  }

  function csvCell(val) {
    var s = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    var rows = [['Household', 'InviteCode', 'Language', 'Email', 'RespondedAt', 'GuestName', 'Status', 'DietaryTags', 'DietaryNotes', 'SongRequest', 'Message']];
    state.households.forEach(function (hh) {
      var guests = (hh.guests && hh.guests.length) ? hh.guests : [{ name: '', status: 'pending', dietaryTags: [], dietaryNotes: '' }];
      guests.forEach(function (g) {
        rows.push([
          hh.label,
          hh.inviteCode,
          hh.language,
          hh.email || '',
          hh.respondedAt || '',
          g.name,
          g.status,
          (g.dietaryTags || []).join('; '),
          g.dietaryNotes || '',
          hh.songRequest || '',
          hh.message || ''
        ]);
      });
    });
    var csv = rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'guests-rsvp.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function openNewHousehold() {
    var defaultLang = (state.draftSettings && state.draftSettings.defaultLanguage) || readDeploymentLanguages()[0] || 'en';
    state.editingHousehold = {
      mode: 'create',
      id: '',
      revision: 0,
      label: '',
      inviteCode: '',
      greeting: '',
      email: '',
      language: defaultLang,
      maxGuests: 2,
      sendInvite: !!state.inviteMailEnabled,
      guests: [{ name: '', status: 'pending', dietaryTags: [], dietaryNotes: '' }]
    };
    render();
  }

  function openEditHousehold(hh) {
    state.editingHousehold = {
      mode: 'edit',
      id: hh.id,
      revision: hh.revision,
      label: hh.label || '',
      inviteCode: hh.inviteCode || '',
      greeting: hh.greeting || '',
      email: hh.email || '',
      language: hh.language || 'en',
      maxGuests: hh.maxGuests || 2,
      guests: (hh.guests || []).map(function (g) {
        return {
          name: g.name || '',
          status: g.status || 'pending',
          dietaryTags: (g.dietaryTags || []).slice(),
          dietaryNotes: g.dietaryNotes || ''
        };
      })
    };
    render();
  }

  function saveHouseholdForm(ev) {
    ev.preventDefault();
    if (isLocked() || !state.editingHousehold) return;
    var draft = state.editingHousehold;
    var cleanGuests = draft.guests
      .filter(function (g) { return String(g.name || '').trim() !== ''; })
      .map(function (g) {
        return {
          name: String(g.name).trim(),
          status: g.status || 'pending',
          dietaryTags: (g.dietaryTags || []).slice(),
          dietaryNotes: String(g.dietaryNotes || '').trim()
        };
      });

    var maxG = parseInt(draft.maxGuests, 10);
    if (isNaN(maxG) || maxG < 1) maxG = 1;
    if (maxG > 12) maxG = 12;

    var req;
    if (draft.mode === 'create') {
      var trimmedEmail = String(draft.email || '').trim();
      req = apiReq('POST', '/households', {
        label: String(draft.label || '').trim(),
        inviteCode: String(draft.inviteCode || '').trim(),
        greeting: String(draft.greeting || '').trim(),
        email: trimmedEmail,
        language: draft.language || 'en',
        maxGuests: maxG,
        guests: cleanGuests,
        sendInvite: !!(draft.sendInvite && trimmedEmail)
      });
    } else {
      req = apiReq('PATCH', '/households/' + encodeURIComponent(draft.id), {
        revision: draft.revision,
        label: String(draft.label || '').trim(),
        greeting: String(draft.greeting || '').trim(),
        email: String(draft.email || '').trim(),
        language: draft.language || 'en',
        maxGuests: maxG,
        guests: cleanGuests
      });
    }

    req.then(function (res) {
      if (res.status === 200 || res.status === 201) {
        state.editingHousehold = null;
        if (res.status === 201 && res.body && res.body.inviteMailSent === true) {
          state.bannerText = tr('savedAndInvited');
          state.bannerKind = 'ok';
        } else if (res.status === 201 && res.body && res.body.inviteMailError) {
          state.bannerText = tr('savedInviteFailed');
          state.bannerKind = 'error';
        } else {
          state.bannerText = tr('savedOk');
          state.bannerKind = 'ok';
        }
        return loadAll();
      }
      if (res.status === 409) {
        var code = res.body && res.body.error;
        if (code === 'stale_revision') {
          state.editingHousehold = null;
          state.bannerText = tr('conflictReload');
          state.bannerKind = 'error';
          return loadAll();
        }
        setBanner(tr('duplicateErr'), 'error');
        return;
      }
      setBanner((res.body && res.body.error) || tr('saveErr'), 'error');
    });
  }

  function sendHouseholdInvite(hh) {
    if (isLocked() || !hh || !hh.id || state.sendingInviteId) return;
    state.sendingInviteId = hh.id;
    render();
    apiReq('POST', '/households/' + encodeURIComponent(hh.id) + '/invite')
      .then(function (res) {
        state.sendingInviteId = '';
        if (res.status === 200) {
          state.bannerText = tr('inviteSentOk', { email: hh.email || '' });
          state.bannerKind = 'ok';
          return loadAll();
        }
        setBanner((res.body && res.body.message) || tr('inviteSendErr'), 'error');
      });
  }

  function deleteHousehold(hh) {
    if (isLocked()) return;
    if (!window.confirm(tr('confirmDelete', { label: hh.label }))) return;
    apiReq('DELETE', '/households/' + encodeURIComponent(hh.id) + '?revision=' + encodeURIComponent(hh.revision))
      .then(function (res) {
        if (res.status === 204) {
          state.bannerText = tr('savedOk');
          state.bannerKind = 'ok';
          return loadAll();
        }
        if (res.status === 409) {
          state.bannerText = tr('conflictReload');
          state.bannerKind = 'error';
          return loadAll();
        }
        setBanner(tr('saveErr'), 'error');
      });
  }

  function saveInviteSettings(ev) {
    ev.preventDefault();
    if (isLocked() || !state.draftSettings) return;
    var s = state.draftSettings;
    apiReq('PATCH', '/invite/settings', {
      revision: s.revision,
      title: s.title,
      editionLabel: s.editionLabel,
      subtitle: s.subtitle,
      story: s.story,
      eventDate: s.eventDate,
      eventEndDate: s.eventEndDate,
      dateDisplay: s.dateDisplay,
      rsvpDeadline: s.rsvpDeadline,
      venueName: s.venueName,
      venueAddress: s.venueAddress,
      venueCity: s.venueCity,
      venueNotes: s.venueNotes,
      dressCode: s.dressCode,
      giftNote: s.giftNote,
      contactEmail: s.contactEmail,
      defaultLanguage: s.defaultLanguage
    }).then(function (res) {
      if (res.status === 200 && res.body) {
        state.draftSettings = Object.assign({}, res.body);
        if (state.eventDoc) state.eventDoc.settings = res.body;
        if (v2 && v2.setEventDate) {
          v2.setEventDate(res.body.eventDate || '');
        }
        setBanner(tr('savedOk'), 'ok');
        return;
      }
      if (res.status === 409) {
        state.bannerText = tr('conflictReload');
        state.bannerKind = 'error';
        return loadAll();
      }
      setBanner((res.body && res.body.error) || tr('saveErr'), 'error');
    });
  }

  function saveSchedule(ev) {
    ev.preventDefault();
    if (isLocked()) return;
    var items = state.draftSchedule
      .filter(function (it) { return String(it.title || '').trim() !== ''; })
      .map(function (it) {
        return {
          id: it.id || '',
          timeLabel: String(it.timeLabel || '').trim(),
          title: String(it.title || '').trim(),
          location: String(it.location || '').trim(),
          description: String(it.description || '').trim()
        };
      });
    apiReq('PUT', '/invite/schedule', { items: items }).then(function (res) {
      if (res.status === 200 && res.body) {
        state.draftSchedule = (res.body.schedule || []).slice();
        setBanner(tr('savedOk'), 'ok');
        return;
      }
      setBanner((res.body && res.body.error) || tr('saveErr'), 'error');
    });
  }

  function saveFaq(ev) {
    ev.preventDefault();
    if (isLocked()) return;
    var items = state.draftFaq
      .filter(function (it) { return String(it.question || '').trim() !== '' && String(it.answer || '').trim() !== ''; })
      .map(function (it) {
        return {
          id: it.id || '',
          question: String(it.question || '').trim(),
          answer: String(it.answer || '').trim()
        };
      });
    apiReq('PUT', '/invite/faq', { items: items }).then(function (res) {
      if (res.status === 200 && res.body) {
        state.draftFaq = (res.body.faq || []).slice();
        setBanner(tr('savedOk'), 'ok');
        return;
      }
      setBanner((res.body && res.body.error) || tr('saveErr'), 'error');
    });
  }

  function makeField(labelText, inputEl, fullWidth) {
    var wrap = el('div', 'g-field' + (fullWidth ? ' is-full' : ''));
    var lbl = el('label', '', labelText);
    wrap.appendChild(lbl);
    wrap.appendChild(inputEl);
    return wrap;
  }

  function renderHouseholdForm() {
    var draft = state.editingHousehold;
    var form = el('form', 'g-card');
    form.addEventListener('submit', saveHouseholdForm);

    var title = el('h3', 'g-card-title', draft.mode === 'create' ? tr('addHousehold') : tr('editHousehold'));
    form.appendChild(title);

    var grid = el('div', 'g-form-grid');

    var labelIn = document.createElement('input');
    labelIn.type = 'text';
    labelIn.required = true;
    labelIn.value = draft.label;
    labelIn.addEventListener('input', function () { draft.label = labelIn.value; });
    grid.appendChild(makeField(tr('fLabel'), labelIn, false));

    var maxIn = document.createElement('input');
    maxIn.type = 'number';
    maxIn.min = '1';
    maxIn.max = '12';
    maxIn.value = String(draft.maxGuests);
    maxIn.addEventListener('input', function () { draft.maxGuests = maxIn.value; });
    grid.appendChild(makeField(tr('fMaxGuests'), maxIn, false));

    var langSel = document.createElement('select');
    languageChoices(draft.language).forEach(function (code) {
      var opt = document.createElement('option');
      opt.value = code;
      opt.textContent = code.toUpperCase();
      if (draft.language === code) opt.selected = true;
      langSel.appendChild(opt);
    });
    langSel.addEventListener('change', function () { draft.language = langSel.value; });
    grid.appendChild(makeField(tr('fLang'), langSel, false));

    var emailIn = document.createElement('input');
    emailIn.type = 'email';
    emailIn.value = draft.email;
    emailIn.addEventListener('input', function () { draft.email = emailIn.value; });
    grid.appendChild(makeField(tr('fEmail'), emailIn, false));

    if (draft.mode === 'create') {
      var codeIn = document.createElement('input');
      codeIn.type = 'text';
      codeIn.value = draft.inviteCode;
      codeIn.addEventListener('input', function () { draft.inviteCode = codeIn.value; });
      grid.appendChild(makeField(tr('fCode'), codeIn, true));
    }

    var greetIn = document.createElement('input');
    greetIn.type = 'text';
    greetIn.value = draft.greeting;
    greetIn.addEventListener('input', function () { draft.greeting = greetIn.value; });
    grid.appendChild(makeField(tr('fGreeting'), greetIn, true));

    if (draft.mode === 'create' && state.inviteMailEnabled) {
      var sendWrap = el('div', 'g-field is-full');
      var sendLbl = el('label', 'g-diet-check');
      var sendCb = document.createElement('input');
      sendCb.type = 'checkbox';
      sendCb.checked = !!draft.sendInvite;
      sendCb.addEventListener('change', function () { draft.sendInvite = sendCb.checked; });
      sendLbl.appendChild(sendCb);
      sendLbl.appendChild(document.createTextNode(tr('sendInviteNow')));
      sendWrap.appendChild(sendLbl);
      grid.appendChild(sendWrap);
    }

    form.appendChild(grid);

    // Guests editor
    var guestLabel = el('strong', '', tr('fGuests'));
    form.appendChild(guestLabel);

    var guestEditor = el('div', 'g-guest-editor');
    draft.guests.forEach(function (g, idx) {
      var row = el('div', 'g-guest-row');
      var top = el('div', 'g-guest-row-top');

      var nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.placeholder = tr('guestNamePh');
      nameIn.value = g.name;
      nameIn.addEventListener('input', function () { g.name = nameIn.value; });

      var stSel = document.createElement('select');
      [
        { v: 'pending', k: 'stPending' },
        { v: 'attending', k: 'stAttending' },
        { v: 'declined', k: 'stDeclined' }
      ].forEach(function (item) {
        var opt = document.createElement('option');
        opt.value = item.v;
        opt.textContent = tr(item.k);
        if (g.status === item.v) opt.selected = true;
        stSel.appendChild(opt);
      });
      stSel.addEventListener('change', function () { g.status = stSel.value; });

      var rmBtn = el('button', 'g-btn g-btn-sm g-btn-danger', tr('remove'));
      rmBtn.type = 'button';
      rmBtn.addEventListener('click', function () {
        draft.guests.splice(idx, 1);
        render();
      });

      top.appendChild(nameIn);
      top.appendChild(stSel);
      top.appendChild(rmBtn);
      row.appendChild(top);

      var checks = el('div', 'g-diet-checks');
      DIETARY_TAGS.forEach(function (tag) {
        var lbl = el('label', 'g-diet-check');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = (g.dietaryTags || []).indexOf(tag) !== -1;
        cb.addEventListener('change', function () {
          var tags = g.dietaryTags || [];
          var pos = tags.indexOf(tag);
          if (cb.checked && pos === -1) tags.push(tag);
          if (!cb.checked && pos !== -1) tags.splice(pos, 1);
          g.dietaryTags = tags;
        });
        lbl.appendChild(cb);
        lbl.appendChild(document.createTextNode(tr('diet.' + tag)));
        checks.appendChild(lbl);
      });
      row.appendChild(checks);

      var notesIn = document.createElement('input');
      notesIn.type = 'text';
      notesIn.placeholder = tr('dietNotesPh');
      notesIn.value = g.dietaryNotes || '';
      notesIn.addEventListener('input', function () { g.dietaryNotes = notesIn.value; });
      row.appendChild(notesIn);

      guestEditor.appendChild(row);
    });
    form.appendChild(guestEditor);

    var addGuestBtn = el('button', 'g-btn g-btn-sm', tr('addGuestRow'));
    addGuestBtn.type = 'button';
    addGuestBtn.addEventListener('click', function () {
      draft.guests.push({ name: '', status: 'pending', dietaryTags: [], dietaryNotes: '' });
      render();
    });

    var actions = el('div', 'g-form-actions');
    var saveBtn = el('button', 'g-btn g-btn-primary', tr('save'));
    saveBtn.type = 'submit';
    var cancelBtn = el('button', 'g-btn', tr('cancel'));
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', function () {
      state.editingHousehold = null;
      render();
    });

    actions.appendChild(addGuestBtn);
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    return form;
  }

  function matchesHouseholdFilter(hh) {
    if (state.filter === 'responded' && !hh.respondedAt) return false;
    if (state.filter === 'awaiting' && hh.respondedAt) return false;
    if (state.filter === 'attending') {
      var hasAtt = (hh.guests || []).some(function (g) { return g.status === 'attending'; });
      if (!hasAtt) return false;
    }
    if (state.filter === 'declined') {
      var hasDec = (hh.guests || []).some(function (g) { return g.status === 'declined'; });
      if (!hasDec) return false;
    }
    var q = state.search.trim().toLowerCase();
    if (!q) return true;
    if ((hh.label || '').toLowerCase().indexOf(q) !== -1) return true;
    if ((hh.email || '').toLowerCase().indexOf(q) !== -1) return true;
    if ((hh.inviteCode || '').toLowerCase().indexOf(q) !== -1) return true;
    return (hh.guests || []).some(function (g) {
      return (g.name || '').toLowerCase().indexOf(q) !== -1 ||
        (g.dietaryNotes || '').toLowerCase().indexOf(q) !== -1;
    });
  }

  function renderGuestsSubtab(shell) {
    var locked = isLocked();

    // KPI strip
    var kpis = el('div', 'g-kpis');
    [
      { val: state.summary.householdsTotal, lbl: tr('kpiHouseholds') },
      { val: state.summary.householdsResponded, lbl: tr('kpiResponded') },
      { val: state.summary.guestsAttending, lbl: tr('kpiAttending') },
      { val: state.summary.guestsDeclined, lbl: tr('kpiDeclined') },
      { val: state.summary.guestsPending, lbl: tr('kpiPending') }
    ].forEach(function (k) {
      var box = el('div', 'g-kpi');
      box.appendChild(el('span', 'g-kpi-val', k.val));
      box.appendChild(el('span', 'g-kpi-lbl', k.lbl));
      kpis.appendChild(box);
    });
    shell.appendChild(kpis);

    // Dietary summary strip (attending guests)
    var dietCounts = {};
    var notesCount = 0;
    state.households.forEach(function (hh) {
      (hh.guests || []).forEach(function (g) {
        if (g.status !== 'attending') return;
        (g.dietaryTags || []).forEach(function (tag) {
          dietCounts[tag] = (dietCounts[tag] || 0) + 1;
        });
        if ((g.dietaryNotes || '').trim()) notesCount += 1;
      });
    });
    var activeDietKeys = Object.keys(dietCounts);
    var dietStrip = el('div', 'g-diet-strip');
    dietStrip.hidden = activeDietKeys.length === 0 && notesCount === 0;
    dietStrip.appendChild(el('span', 'g-diet-title', tr('dietaryTitle')));
    activeDietKeys.forEach(function (tag) {
      dietStrip.appendChild(el('span', 'g-diet-pill', tr('diet.' + tag) + ': ' + dietCounts[tag]));
    });
    if (notesCount > 0) {
      dietStrip.appendChild(el('span', 'g-diet-pill', tr('dietaryNotesCount', { n: notesCount })));
    }
    shell.appendChild(dietStrip);

    // Toolbar
    var toolbar = el('div', 'g-toolbar');
    var searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'g-search';
    searchIn.placeholder = tr('searchPlaceholder');
    searchIn.value = state.search;
    searchIn.addEventListener('input', function () {
      state.search = searchIn.value;
      renderHouseholdList(listEl);
    });
    toolbar.appendChild(searchIn);

    var filters = el('div', 'g-filters');
    [
      { v: 'all', k: 'fAll' },
      { v: 'responded', k: 'fResponded' },
      { v: 'awaiting', k: 'fAwaiting' },
      { v: 'attending', k: 'fAttending' },
      { v: 'declined', k: 'fDeclined' }
    ].forEach(function (f) {
      var btn = el('button', 'g-pill' + (state.filter === f.v ? ' active' : ''), tr(f.k));
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(state.filter === f.v));
      btn.addEventListener('click', function () {
        state.filter = f.v;
        render();
      });
      filters.appendChild(btn);
    });
    toolbar.appendChild(filters);

    if (!locked) {
      var addBtn = el('button', 'g-btn g-btn-primary', tr('addHousehold'));
      addBtn.type = 'button';
      addBtn.addEventListener('click', openNewHousehold);
      toolbar.appendChild(addBtn);
    }
    shell.appendChild(toolbar);

    if (state.editingHousehold && !locked) {
      shell.appendChild(renderHouseholdForm());
    }

    var listEl = el('div', 'g-list');
    renderHouseholdList(listEl);
    shell.appendChild(listEl);
  }

  function renderHouseholdList(listEl) {
    listEl.textContent = '';
    var locked = isLocked();
    var filtered = state.households.filter(matchesHouseholdFilter);
    if (!filtered.length) {
      listEl.appendChild(el('p', 'g-empty', tr('emptyHouseholds')));
      return;
    }

    filtered.forEach(function (hh) {
      var card = el('article', 'g-card');

      var head = el('div', 'g-card-head');
      var headLeft = el('div');
      headLeft.appendChild(el('h3', 'g-card-title', hh.label));

      var sub = el('div', 'g-card-sub');
      sub.appendChild(el('span', 'g-code', hh.inviteCode));
      sub.appendChild(el('span', '', String(hh.language || 'en').toUpperCase()));
      sub.appendChild(el('span', '', tr('maxSeats', { n: hh.maxGuests })));
      sub.appendChild(el('span', '', hh.respondedAt ? tr('responded') : tr('awaiting')));
      if (hh.inviteSentAt) {
        sub.appendChild(el('span', 'g-status g-status-attending', tr('inviteSent', { date: formatShortDate(hh.inviteSentAt) })));
      }
      if (hh.email) sub.appendChild(el('span', '', hh.email));
      headLeft.appendChild(sub);
      head.appendChild(headLeft);

      var headRight = el('div', 'g-subactions');
      var copyCodeBtn = el('button', 'g-btn g-btn-sm', tr('copyCode'));
      copyCodeBtn.type = 'button';
      copyCodeBtn.addEventListener('click', function () { copyText(hh.inviteCode, copyCodeBtn); });
      headRight.appendChild(copyCodeBtn);

      if (hh.inviteToken) {
        var copyTokBtn = el('button', 'g-btn g-btn-sm', tr('copyToken'));
        copyTokBtn.type = 'button';
        copyTokBtn.addEventListener('click', function () {
          copyText(buildInviteLink(hh.inviteToken), copyTokBtn);
        });
        headRight.appendChild(copyTokBtn);
      }

      if (!locked && state.inviteMailEnabled && hh.email) {
        var isSending = state.sendingInviteId === hh.id;
        var inviteLabel = isSending
          ? tr('sendingInvite')
          : (hh.inviteSentAt ? tr('resendInvite') : tr('sendInvite'));
        var sendBtn = el('button', 'g-btn g-btn-sm' + (hh.inviteSentAt ? '' : ' g-btn-primary'), inviteLabel);
        sendBtn.type = 'button';
        sendBtn.disabled = !!state.sendingInviteId;
        sendBtn.addEventListener('click', function () { sendHouseholdInvite(hh); });
        headRight.appendChild(sendBtn);
      }

      if (!locked) {
        var editBtn = el('button', 'g-btn g-btn-sm', tr('editHousehold'));
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () { openEditHousehold(hh); });
        headRight.appendChild(editBtn);

        var delBtn = el('button', 'g-btn g-btn-sm g-btn-danger', tr('deleteBtn'));
        delBtn.type = 'button';
        delBtn.addEventListener('click', function () { deleteHousehold(hh); });
        headRight.appendChild(delBtn);
      }
      head.appendChild(headRight);
      card.appendChild(head);

      var guests = hh.guests || [];
      if (guests.length) {
        var table = el('table', 'g-guests-table');
        var thead = document.createElement('thead');
        var hrow = document.createElement('tr');
        hrow.appendChild(el('th', '', tr('colGuest')));
        hrow.appendChild(el('th', '', tr('colStatus')));
        hrow.appendChild(el('th', '', tr('colDietary')));
        thead.appendChild(hrow);
        table.appendChild(thead);

        var tbody = document.createElement('tbody');
        guests.forEach(function (g) {
          var trRow = document.createElement('tr');
          trRow.appendChild(el('td', '', g.name));
          var tdSt = document.createElement('td');
          var stKey = g.status === 'attending' ? 'stAttending' : (g.status === 'declined' ? 'stDeclined' : 'stPending');
          tdSt.appendChild(el('span', 'g-status g-status-' + (g.status || 'pending'), tr(stKey)));
          trRow.appendChild(tdSt);

          var dietParts = (g.dietaryTags || []).map(function (tag) { return tr('diet.' + tag); });
          if ((g.dietaryNotes || '').trim()) dietParts.push(g.dietaryNotes.trim());
          trRow.appendChild(el('td', '', dietParts.join(' · ') || '–'));
          tbody.appendChild(trRow);
        });
        table.appendChild(tbody);
        var tableWrap = el('div', 'g-table-wrap');
        tableWrap.appendChild(table);
        card.appendChild(tableWrap);
      }

      if ((hh.songRequest || '').trim() || (hh.message || '').trim()) {
        var notes = el('div', 'g-meta-notes');
        if ((hh.songRequest || '').trim()) {
          notes.appendChild(el('span', '', tr('songLabel') + ': ' + hh.songRequest.trim()));
        }
        if ((hh.message || '').trim()) {
          notes.appendChild(el('span', '', tr('noteLabel') + ': ' + hh.message.trim()));
        }
        card.appendChild(notes);
      }

      listEl.appendChild(card);
    });
  }

  function renderInviteSubtab(shell) {
    var locked = isLocked();
    if (!state.draftSettings) {
      shell.appendChild(el('p', 'g-empty', tr('loadErr')));
      return;
    }

    // 1. Settings form
    var s = state.draftSettings;
    var sForm = el('form', 'g-card');
    sForm.addEventListener('submit', saveInviteSettings);
    sForm.appendChild(el('h3', 'g-card-title', tr('secSettings')));

    var grid = el('div', 'g-form-grid');
    function textInput(key, labelKey, opts) {
      opts = opts || {};
      var inp = document.createElement(opts.textarea ? 'textarea' : 'input');
      if (!opts.textarea) inp.type = opts.type || 'text';
      inp.value = s[key] || '';
      inp.disabled = locked;
      inp.addEventListener('input', function () { s[key] = inp.value; });
      grid.appendChild(makeField(tr(labelKey), inp, !!opts.full));
    }

    textInput('title', 'sTitle');
    textInput('editionLabel', 'sEdition');
    textInput('subtitle', 'sSubtitle', { full: true });
    textInput('story', 'sStory', { textarea: true, full: true });
    textInput('eventDate', 'sEventDate', { type: 'date' });
    textInput('eventEndDate', 'sEventEndDate', { type: 'date' });
    textInput('dateDisplay', 'sDateDisplay');
    textInput('rsvpDeadline', 'sRsvpDeadline', { type: 'date' });
    textInput('venueName', 'sVenueName');
    textInput('venueCity', 'sVenueCity');
    textInput('venueAddress', 'sVenueAddress', { full: true });
    textInput('venueNotes', 'sVenueNotes', { textarea: true, full: true });
    textInput('dressCode', 'sDressCode');
    textInput('contactEmail', 'sContactEmail', { type: 'email' });
    textInput('giftNote', 'sGiftNote', { textarea: true, full: true });

    var defLang = document.createElement('select');
    defLang.disabled = locked;
    languageChoices(s.defaultLanguage).forEach(function (code) {
      var opt = document.createElement('option');
      opt.value = code;
      opt.textContent = code.toUpperCase();
      if (s.defaultLanguage === code) opt.selected = true;
      defLang.appendChild(opt);
    });
    defLang.addEventListener('change', function () { s.defaultLanguage = defLang.value; });
    grid.appendChild(makeField(tr('sDefaultLang'), defLang, false));

    sForm.appendChild(grid);
    if (!locked) {
      var sActions = el('div', 'g-form-actions');
      var sBtn = el('button', 'g-btn g-btn-primary', tr('saveSettings'));
      sBtn.type = 'submit';
      sActions.appendChild(sBtn);
      sForm.appendChild(sActions);
    }
    shell.appendChild(sForm);

    // 2. Schedule form
    var schForm = el('form', 'g-card');
    schForm.addEventListener('submit', saveSchedule);
    schForm.appendChild(el('h3', 'g-card-title', tr('secSchedule')));

    var schList = el('div', 'g-item-list');
    state.draftSchedule.forEach(function (it, idx) {
      var row = el('div', 'g-item-row');
      var rGrid = el('div', 'g-form-grid');

      var tIn = document.createElement('input');
      tIn.type = 'text';
      tIn.disabled = locked;
      tIn.value = it.timeLabel || '';
      tIn.addEventListener('input', function () { it.timeLabel = tIn.value; });
      rGrid.appendChild(makeField(tr('schTime'), tIn, false));

      var titleIn = document.createElement('input');
      titleIn.type = 'text';
      titleIn.required = true;
      titleIn.disabled = locked;
      titleIn.value = it.title || '';
      titleIn.addEventListener('input', function () { it.title = titleIn.value; });
      rGrid.appendChild(makeField(tr('schTitle'), titleIn, false));

      var locIn = document.createElement('input');
      locIn.type = 'text';
      locIn.disabled = locked;
      locIn.value = it.location || '';
      locIn.addEventListener('input', function () { it.location = locIn.value; });
      rGrid.appendChild(makeField(tr('schLocation'), locIn, false));

      var descIn = document.createElement('input');
      descIn.type = 'text';
      descIn.disabled = locked;
      descIn.value = it.description || '';
      descIn.addEventListener('input', function () { it.description = descIn.value; });
      rGrid.appendChild(makeField(tr('schDesc'), descIn, false));

      row.appendChild(rGrid);
      if (!locked) {
        var ctrls = el('div', 'g-item-controls');
        if (idx > 0) {
          var upBtn = el('button', 'g-btn g-btn-sm', tr('up'));
          upBtn.type = 'button';
          upBtn.addEventListener('click', function () {
            var tmp = state.draftSchedule[idx - 1];
            state.draftSchedule[idx - 1] = state.draftSchedule[idx];
            state.draftSchedule[idx] = tmp;
            render();
          });
          ctrls.appendChild(upBtn);
        }
        if (idx < state.draftSchedule.length - 1) {
          var dnBtn = el('button', 'g-btn g-btn-sm', tr('down'));
          dnBtn.type = 'button';
          dnBtn.addEventListener('click', function () {
            var tmp = state.draftSchedule[idx + 1];
            state.draftSchedule[idx + 1] = state.draftSchedule[idx];
            state.draftSchedule[idx] = tmp;
            render();
          });
          ctrls.appendChild(dnBtn);
        }
        var rmBtn = el('button', 'g-btn g-btn-sm g-btn-danger', tr('remove'));
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', function () {
          state.draftSchedule.splice(idx, 1);
          render();
        });
        ctrls.appendChild(rmBtn);
        row.appendChild(ctrls);
      }
      schList.appendChild(row);
    });
    schForm.appendChild(schList);

    if (!locked) {
      var schActions = el('div', 'g-form-actions');
      var addSchBtn = el('button', 'g-btn', tr('addSchedule'));
      addSchBtn.type = 'button';
      addSchBtn.addEventListener('click', function () {
        state.draftSchedule.push({ id: '', timeLabel: '', title: '', location: '', description: '' });
        render();
      });
      var saveSchBtn = el('button', 'g-btn g-btn-primary', tr('saveSchedule'));
      saveSchBtn.type = 'submit';
      schActions.appendChild(addSchBtn);
      schActions.appendChild(saveSchBtn);
      schForm.appendChild(schActions);
    }
    shell.appendChild(schForm);

    // 3. FAQ form
    var faqForm = el('form', 'g-card');
    faqForm.addEventListener('submit', saveFaq);
    faqForm.appendChild(el('h3', 'g-card-title', tr('secFaq')));

    var faqList = el('div', 'g-item-list');
    state.draftFaq.forEach(function (it, idx) {
      var row = el('div', 'g-item-row');
      var qIn = document.createElement('input');
      qIn.type = 'text';
      qIn.required = true;
      qIn.disabled = locked;
      qIn.value = it.question || '';
      qIn.addEventListener('input', function () { it.question = qIn.value; });
      row.appendChild(makeField(tr('faqQ'), qIn, true));

      var aIn = document.createElement('textarea');
      aIn.required = true;
      aIn.disabled = locked;
      aIn.value = it.answer || '';
      aIn.addEventListener('input', function () { it.answer = aIn.value; });
      row.appendChild(makeField(tr('faqA'), aIn, true));

      if (!locked) {
        var ctrls = el('div', 'g-item-controls');
        if (idx > 0) {
          var upBtn = el('button', 'g-btn g-btn-sm', tr('up'));
          upBtn.type = 'button';
          upBtn.addEventListener('click', function () {
            var tmp = state.draftFaq[idx - 1];
            state.draftFaq[idx - 1] = state.draftFaq[idx];
            state.draftFaq[idx] = tmp;
            render();
          });
          ctrls.appendChild(upBtn);
        }
        if (idx < state.draftFaq.length - 1) {
          var dnBtn = el('button', 'g-btn g-btn-sm', tr('down'));
          dnBtn.type = 'button';
          dnBtn.addEventListener('click', function () {
            var tmp = state.draftFaq[idx + 1];
            state.draftFaq[idx + 1] = state.draftFaq[idx];
            state.draftFaq[idx] = tmp;
            render();
          });
          ctrls.appendChild(dnBtn);
        }
        var rmBtn = el('button', 'g-btn g-btn-sm g-btn-danger', tr('remove'));
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', function () {
          state.draftFaq.splice(idx, 1);
          render();
        });
        ctrls.appendChild(rmBtn);
        row.appendChild(ctrls);
      }
      faqList.appendChild(row);
    });
    faqForm.appendChild(faqList);

    if (!locked) {
      var faqActions = el('div', 'g-form-actions');
      var addFaqBtn = el('button', 'g-btn', tr('addFaq'));
      addFaqBtn.type = 'button';
      addFaqBtn.addEventListener('click', function () {
        state.draftFaq.push({ id: '', question: '', answer: '' });
        render();
      });
      var saveFaqBtn = el('button', 'g-btn g-btn-primary', tr('saveFaq'));
      saveFaqBtn.type = 'submit';
      faqActions.appendChild(addFaqBtn);
      faqActions.appendChild(saveFaqBtn);
      faqForm.appendChild(faqActions);
    }
    shell.appendChild(faqForm);
  }

  function render() {
    panel.textContent = '';
    if (!document.body.classList.contains('has-api')) return;

    var shell = el('div', 'g-shell');

    // Sub-navigation
    var subnav = el('div', 'g-subnav');
    var subtabs = el('div', 'g-subtabs');
    [
      { id: 'guests', key: 'subGuests' },
      { id: 'invite', key: 'subInvite' }
    ].forEach(function (t) {
      var b = el('button', 'g-subtab' + (state.subtab === t.id ? ' active' : ''), tr(t.key));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.subtab === t.id));
      b.addEventListener('click', function () {
        state.subtab = t.id;
        state.bannerText = '';
        render();
      });
      subtabs.appendChild(b);
    });
    subnav.appendChild(subtabs);

    var subactions = el('div', 'g-subactions');
    var refreshBtn = el('button', 'g-btn g-btn-sm', tr('refresh'));
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', function () {
      state.bannerText = '';
      loadAll();
    });
    subactions.appendChild(refreshBtn);

    if (state.subtab === 'guests' && state.households.length) {
      var csvBtn = el('button', 'g-btn g-btn-sm', tr('exportCsv'));
      csvBtn.type = 'button';
      csvBtn.addEventListener('click', exportCsv);
      subactions.appendChild(csvBtn);
    }
    subnav.appendChild(subactions);
    shell.appendChild(subnav);

    if (isLocked()) {
      shell.appendChild(el('div', 'g-banner', tr('readOnlyNotice')));
    }

    if (state.bannerText) {
      var banner = el('div', 'g-banner' + (state.bannerKind === 'error' ? ' is-error' : (state.bannerKind === 'ok' ? ' is-ok' : '')), state.bannerText);
      banner.setAttribute('role', state.bannerKind === 'error' ? 'alert' : 'status');
      shell.appendChild(banner);
    }

    if (state.subtab === 'guests') {
      renderGuestsSubtab(shell);
    } else {
      renderInviteSubtab(shell);
    }

    panel.appendChild(shell);
  }

  // Watch body.has-api class changes (set when live API boot succeeds).
  var bodyObserver = new MutationObserver(function () {
    syncTabVisibility();
    if (document.body.classList.contains('has-api') && panel.classList.contains('active') && !state.loaded) {
      loadAll();
    }
  });
  bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('soiree:tab', function (ev) {
    if (ev && ev.detail && ev.detail.tab === 'guests') {
      syncTabVisibility();
      loadAll();
    }
  });

  if (v2 && v2.onLanguage) {
    v2.onLanguage(function () {
      if (state.loaded) render();
    });
  }

  syncTabVisibility();
})();
